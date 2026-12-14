import { randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';
import type { NextResponse } from 'next/server';

import { WHATSAPP_ASSISTANT_LIMITS, maskWhatsAppPhone } from './config';
import { whatsAppAssistantText, type WhatsAppAssistantKey } from './messages';
import type { Contact, InboundLease, SalonRef, StoredTurn, WhatsAppAssistantStore, WhatsAppPayload } from './store';
import {
    clip, detectLocale, guestNameOf, isCancelText, isStartText, isStopText, isSwitchSalonText, pickedIndex, salonCodeOf,
    textWithoutCode, toWhatsAppText,
} from './text';

import type { DraftSummary } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_DEADLINE_MS, AssistantLoopError, questionCounts, type LoopOutcome, type runAssistantLoop } from '@/lib/assistant/assistantChatService';
import { isProviderCreditExhausted } from '@/lib/assistant/assistantHttpService';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import { quickHoldInputOf } from '@/lib/assistant/clientAssistantDraftService';
import { boundedClientConversation } from '@/lib/assistant/clientAssistantHttpService';
import { clientAssistantText } from '@/lib/assistant/clientAssistantMessages';
import { CLIENT_ASSISTANT_BOUND_MESSAGE, CLIENT_ASSISTANT_SYSTEM_PROMPT, clientAssistantContextMessage } from '@/lib/assistant/clientAssistantPrompt';
import type { ClientSettleParams } from '@/lib/assistant/clientAssistantQuotaService';
import { CLIENT_ASSISTANT_TOOLS, MY_BOOKINGS_COLUMNS, executeClientTool, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import type { BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { isFinalBookingFailure } from '@/lib/bookingRequestService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { logError, logWarn } from '@/lib/log';
import type { BranchWeekHours } from '@/lib/publicBranchHours';
import type { PublicBusinessPageData } from '@/lib/publicBusinessPageData';
import type { QuickBookGuestInput } from '@/lib/quickBookGuestService';
import type { QuickHoldRequestBody } from '@/lib/quickHoldHttpService';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * One inbound WhatsApp message of «Запись через WhatsApp» → the replies to send (docs/assistant/WHATSAPP_ASSISTANT.md).
 *
 * Identity: the sender's number, proven by Meta. When a Kezek account owns the number by verified data
 * (findWhatsAppOwnerByPhone: a WhatsApp-verified profile or a confirmed auth phone, the WhatsApp sign-in's own rule), the
 * booking is that account's (the salon page's signed-in command, a manage link in the confirmation). Otherwise it is a
 * phone-identified guest booking (the guest command, name from the WhatsApp profile, a per-draft guest secret as the
 * idempotency identity). No account is ever created here: the WhatsApp sign-in creates one only after the person
 * signs in on purpose.
 *
 * The model sees what the salon page chat sees (same frozen prompt, tools, bounds and quota); the WhatsApp differences
 * travel in the per-message system note, after the cache breakpoint.
 */

/** Per-message note after the cache breakpoint (English, like the tool hints; the answer language is set above it). */
export const WHATSAPP_CHANNEL_NOTE = [
    'Channel: WhatsApp. The client writes to the Kezek WhatsApp number, not on the salon page, and does not need to sign in:',
    'the booking goes to their WhatsApp number. After propose_booking the client gets a separate message with the booking',
    'and two buttons, «Book» and «Cancel» (in the answer language); tell them to check it and press «Book».',
    'Keep answers short (under 600 characters), plain text, no tables; **bold** only for times.',
    'If the client wants another salon, tell them to write «another salon» in their language (Russian or Kyrgyz words work too).',
].join(' ');

export type HandleResult = {
    replies: WhatsAppPayload[];
    status: 'done' | 'ignored' | 'retry';
    outcome: string;
    retryAfter?: number;
};

type BookResult = NextResponse | { bookingId: string };

export type HandlerDeps = {
    store: WhatsAppAssistantStore;
    /** Service client: the number's own bookings (scoped by account or by number and salon). */
    admin: { from(table: 'bookings'): unknown };
    /** Anonymous client: the public catalogue and the public slot RPC, as the salon page. */
    anon: ClientToolContext['anon'];
    origin: string;
    readSalonPage: (slug: string) => Promise<PublicBusinessPageData | null>;
    readHours: (bizId: string, branchIds: string[]) => Promise<Record<string, BranchWeekHours>>;
    findOwner: (phone: string) => Promise<string | null>;
    modelEnabled: () => boolean;
    model: string;
    createClient: () => Parameters<typeof runAssistantLoop>[0]['client'];
    runLoop: typeof runAssistantLoop;
    settle: (params: ClientSettleParams) => Promise<boolean>;
    bookSignedIn: (req: Request, deps: { actorId: string; identity: BookingRequestIdentity }, input: QuickHoldRequestBody) => Promise<BookResult>;
    bookGuest: (identity: BookingRequestIdentity, input: QuickBookGuestInput) => Promise<BookResult | { bookingId: string; confirmed?: boolean }>;
    now?: () => number;
};

const DONE = (replies: WhatsAppPayload[], outcome: string): HandleResult => ({ replies, status: 'done', outcome });

function textPayload(to: string, body: string): WhatsAppPayload {
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'text',
        text: { preview_url: false, body: clip(body, WHATSAPP_ASSISTANT_LIMITS.maxTextChars) },
    };
}

function buttonsPayload(to: string, body: string, buttons: Array<{ id: string; title: string }>): WhatsAppPayload {
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'interactive',
        interactive: {
            type: 'button',
            body: { text: clip(body, WHATSAPP_ASSISTANT_LIMITS.maxInteractiveBodyChars) },
            action: {
                buttons: buttons.slice(0, 3).map((button) => ({
                    type: 'reply', reply: { id: button.id, title: clip(button.title, WHATSAPP_ASSISTANT_LIMITS.maxButtonTitleChars) },
                })),
            },
        },
    };
}

const salonToday = (tz: string, now: number) => {
    try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    } catch {
        return new Date(now).toISOString().slice(0, 10);
    }
};

const time = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** «27 дек. • 10:00–11:00» in the salon's time zone. */
export function visitWhen(startAt: string, endAt: string, tz: string, locale: ReportsLocale): string {
    const day = formatLocalizedDate(new Date(startAt), locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }, 'en-GB');
    return `${day} • ${time(startAt, tz)}–${time(endAt, tz)}`;
}

/** The booking proposal as WhatsApp shows it: the summary in the body, «Записаться» / «Отмена» buttons. */
export function draftMessage(to: string, draftId: string, summary: DraftSummary, salonName: string, locale: ReportsLocale): WhatsAppPayload {
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    const lines = [
        tr('server.whatsAppAssistant.draft.title', { salon: salonName }),
        ...summary.services.map((service) => `• ${service.name}`),
        visitWhen(summary.start_at, summary.end_at, summary.tz, locale),
        summary.staff_name ? tr('server.whatsAppAssistant.draft.staff', { name: summary.staff_name }) : null,
        summary.multi_branch && summary.branch_name ? tr('server.whatsAppAssistant.draft.branch', { name: summary.branch_name }) : null,
        summary.price_from > 0
            ? summary.price_to > summary.price_from
                ? tr('server.whatsAppAssistant.draft.priceRange', { from: summary.price_from, to: summary.price_to })
                : tr('server.whatsAppAssistant.draft.price', { price: summary.price_from })
            : null,
        '',
        tr('server.whatsAppAssistant.draft.hint'),
    ].filter((line): line is string => line !== null);
    return buttonsPayload(to, lines.join('\n'), [
        { id: `wa1:c:${draftId}`, title: tr('server.whatsAppAssistant.button.book') },
        { id: `wa1:x:${draftId}`, title: tr('server.whatsAppAssistant.button.cancel') },
    ]);
}

type ClientPayload = Parameters<typeof quickHoldInputOf>[1];
function isClientPayload(value: unknown): value is ClientPayload & { end_at?: string } {
    const p = value as Partial<ClientPayload> | null;
    return !!p && p.v === 1 && p.kind === 'client' && typeof p.branch_id === 'string' && typeof p.staff_id === 'string'
        && typeof p.start_at === 'string' && Array.isArray(p.services) && p.services.length > 0;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleInbound(deps: HandlerDeps, lease: InboundLease): Promise<HandleResult> {
    const now = deps.now ?? Date.now;
    const sender = lease.sender;
    if (!sender) return { replies: [], status: 'ignored', outcome: 'no_sender' };
    const hash = lease.phone_hash;
    const stored = await deps.store.contact(hash);
    const contact: Contact = stored ?? { phone_hash: hash, biz_id: null, locale: 'ru', offered: null, opted_out_at: null, last_inbound_at: lease.provider_timestamp };
    const text = lease.kind === 'text' ? (lease.message_text ?? '').trim() : '';
    const locale: ReportsLocale = (text && detectLocale(text)) || contact.locale;
    contact.locale = locale;
    const lastInbound = !stored || Date.parse(lease.provider_timestamp) > Date.parse(stored.last_inbound_at)
        ? lease.provider_timestamp : stored.last_inbound_at;
    const persist = () => deps.store.saveContact({ ...contact, last_inbound_at: lastInbound });
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    const say = (body: string) => textPayload(sender, body);
    const salonLink = (slug: string) => `${deps.origin}/b/${slug}`;

    // STOP: no answers until START (or a salon link); drafts and history of the number go now.
    if (text && isStopText(text)) {
        await deps.store.cancelOpenDrafts(hash, null);
        await deps.store.dropHistory(hash);
        Object.assign(contact, { opted_out_at: new Date(now()).toISOString(), biz_id: null, offered: null });
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.stopped'))], 'stop');
    }
    if (contact.opted_out_at) {
        if (!text || !(isStartText(text) || salonCodeOf(text))) {
            await persist();
            return { replies: [], status: 'ignored', outcome: 'opted_out' };
        }
        contact.opted_out_at = null;
    }

    const bind = async (salon: SalonRef): Promise<HandleResult> => {
        if (contact.biz_id && contact.biz_id !== salon.biz_id) await deps.store.cancelOpenDrafts(hash, contact.biz_id);
        Object.assign(contact, { biz_id: salon.biz_id, offered: null });
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.welcome', { salon: salon.name }))], 'salon_bound');
    };
    const bindCode = async (code: string): Promise<HandleResult> => {
        const salon = await deps.store.salonByCode(code);
        if (!salon) {
            await persist();
            return DONE([say(tr('server.whatsAppAssistant.codeUnknown'))], 'code_unknown');
        }
        return bind(salon);
    };

    if (lease.kind === 'other') {
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.nonText'))], 'non_text');
    }

    if (lease.kind === 'button') {
        const match = /^wa1:([csx]):([0-9a-z-]{1,40})$/.exec(lease.button_id ?? '');
        await persist();
        if (match?.[1] === 's') return bindCode(match[2]);
        if (match && UUID.test(match[2])) {
            return match[1] === 'c' ? confirmDraft(deps, { draftId: match[2], hash, sender, locale }) : cancelDraft(deps, { draftId: match[2], hash, sender, locale });
        }
        return DONE([say(tr('server.whatsAppAssistant.staleButton'))], 'stale_button');
    }

    if (!text) {
        await persist();
        return { replies: [], status: 'ignored', outcome: 'empty' };
    }
    const code = salonCodeOf(text);
    if (code) return bindCode(code);
    if (isStartText(text)) {
        const salon = contact.biz_id ? await deps.store.salon(contact.biz_id) : null;
        if (salon) return bind(salon);
        contact.biz_id = null;
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.started'))], 'start');
    }
    if (isSwitchSalonText(text)) {
        if (contact.biz_id) await deps.store.cancelOpenDrafts(hash, contact.biz_id);
        Object.assign(contact, { biz_id: null, offered: null });
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.askSalon'))], 'switch_salon');
    }

    // No salon yet: a number from the list just offered, or a search by name among salons with WhatsApp booking.
    if (!contact.biz_id) {
        const index = pickedIndex(text);
        if (index !== null && contact.offered?.[index]) return bindCode(contact.offered[index].code);
        const found = await deps.store.searchSalons(textWithoutCode(text));
        if (found.length === 1) return bindCode(found[0].code);
        if (found.length > 1) {
            contact.offered = found;
            await persist();
            return DONE([buttonsPayload(sender, tr('server.whatsAppAssistant.pickSalon'),
                found.map((salon) => ({ id: `wa1:s:${salon.code}`, title: salon.name })))], 'pick_salon');
        }
        const first = !stored;
        await persist();
        return DONE([say(tr(first ? 'server.whatsAppAssistant.askSalon' : 'server.whatsAppAssistant.salonNotFound'))], first ? 'ask_salon' : 'salon_not_found');
    }

    const salon = await deps.store.salon(contact.biz_id);
    if (!salon) {
        Object.assign(contact, { biz_id: null, offered: null });
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.codeUnknown'))], 'salon_off');
    }
    await persist();
    if (isCancelText(text) && await deps.store.hasOpenDraft(hash, salon.biz_id)) {
        await deps.store.cancelOpenDrafts(hash, salon.biz_id);
        return DONE([say(tr('server.whatsAppAssistant.draftCancelled'))], 'drafts_cancelled');
    }
    return modelTurn(deps, { salon, hash, sender, text, locale, profileName: lease.profile_name, salonLink: salonLink(salon.slug) });
}

// ------------------------------------------------------------------------------------------------ the model

const emptyOutcome = (model: string): LoopOutcome => ({
    stop: 'other', cutOff: false, maxTokens: false, textSent: false, toolRounds: 0, completedCalls: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, model,
});

type Turn = { salon: SalonRef; hash: string; sender: string; text: string; locale: ReportsLocale; profileName: string | null; salonLink: string };

async function modelTurn(deps: HandlerDeps, turn: Turn): Promise<HandleResult> {
    const { salon, hash, sender, locale } = turn;
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    const say = (body: string) => textPayload(sender, body);
    const unavailable = (outcome: string) => DONE([say(tr('server.whatsAppAssistant.unavailable', { link: turn.salonLink }))], outcome);
    if (!deps.modelEnabled()) return unavailable('model_disabled');

    const page = await deps.readSalonPage(salon.slug);
    if (!page || !page.bookable || page.branches.length === 0) return unavailable('salon_not_bookable');

    const reserve = await deps.store.reserve(salon.biz_id, hash);
    if (reserve.kind === 'unavailable') return { replies: [], status: 'retry', outcome: 'reserve_unavailable', retryAfter: 60 };
    if (reserve.kind === 'refused') {
        switch (reserve.reason) {
            case 'client_busy': return { replies: [], status: 'retry', outcome: 'client_busy', retryAfter: 30 };
            case 'salon_busy': return DONE([say(tr('server.whatsAppAssistant.salonBusy'))], 'salon_busy');
            case 'client_month': return DONE([say(tr('server.whatsAppAssistant.monthLimit', { link: turn.salonLink }))], 'client_month');
            case 'client_day': return DONE([say(tr('server.whatsAppAssistant.dayLimit', { link: turn.salonLink }))], 'client_day');
            default: return unavailable(`refused_${reserve.reason}`);
        }
    }
    const usageId = reserve.usageId;
    const settle = (status: 'answered' | 'failed', errorCode: string | null, spent: LoopOutcome) => deps.settle({
        usageId, bizId: salon.biz_id, status, model: spent.model,
        inputTokens: spent.usage.inputTokens + spent.usage.cacheWriteTokens,
        outputTokens: spent.usage.outputTokens,
        cacheReadTokens: spent.usage.cacheReadTokens,
        costMicroUsd: spent.costMicroUsd,
        toolRounds: spent.toolRounds,
        errorCode,
    });

    let toolContext: ClientToolContext;
    let history: StoredTurn[];
    let conversation: Anthropic.Beta.Messages.BetaMessageParam[];
    const drafts: Array<{ id: string; summary: DraftSummary }> = [];
    const tz = page.biz.tz || 'Asia/Bishkek';
    const now = (deps.now ?? Date.now)();
    const message = turn.text.slice(0, WHATSAPP_ASSISTANT_LIMITS.maxMessageChars);
    try {
        const account = await deps.findOwner(sender);
        history = (await deps.store.history(hash, salon.biz_id)).slice(-WHATSAPP_ASSISTANT_LIMITS.maxHistoryMessages);
        const bounded = boundedClientConversation([...history, { role: 'user', content: message }]);
        if (!bounded.ok) throw new Error('conversation_invalid');
        conversation = bounded.messages;
        const guestName = guestNameOf(turn.profileName) ?? `WhatsApp ${sender.slice(-4)}`;
        const admin = deps.admin as { from(table: 'bookings'): { select(columns: string): BookingQuery } };
        toolContext = {
            salon: page,
            branchHours: await deps.readHours(salon.biz_id, page.branches.map((branch) => branch.id)),
            anon: deps.anon,
            // Free slots through the public slot RPC (anon may call it, as the booking page does before sign-in).
            db: deps.anon,
            admin: { rpc: async () => ({ data: null, error: { message: 'not used' } }) },
            userId: account ?? 'whatsapp-guest',
            locale,
            today: salonToday(tz, now),
            tz,
            drafts: { count: 0 },
            onDraft: () => undefined,
            now: deps.now,
            whatsapp: {
                readBookings: () => {
                    const query = admin.from('bookings').select(MY_BOOKINGS_COLUMNS).eq('biz_id', salon.biz_id);
                    const scoped = account ? query.eq('client_id', account) : query.eq('client_phone', sender).is('client_id', null);
                    return scoped.in('status', ['hold', 'confirmed']).gte('start_at', new Date(now).toISOString())
                        .order('start_at', { ascending: true }).limit(CLIENT_ASSISTANT_LIMITS.maxMyBookings);
                },
                bookingLink: (id) => (account ? `${deps.origin}/booking/${id}` : null),
                saveDraft: async (payload, summary) => {
                    try {
                        const created = await deps.store.createDraft({
                            bizId: salon.biz_id, phoneHash: hash, clientId: account, payload,
                            summary: { ...summary, client: { name: account ? null : guestName, new: !account } },
                            contact: account ? null : { phone: sender, name: guestName, secret: randomBytes(32).toString('hex') },
                        });
                        drafts.push({ id: created.id, summary });
                        return created;
                    } catch (error) {
                        logError('WhatsAppAssistant', 'Draft was not saved', { code: error instanceof Error ? error.message : 'unknown' });
                        return null;
                    }
                },
            },
        };
    } catch (error) {
        await settle('failed', 'setup_failed', emptyOutcome(deps.model));
        logError('WhatsAppAssistant', 'Model turn setup failed', { bizId: salon.biz_id, name: error instanceof Error ? error.name : typeof error });
        return { replies: [], status: 'retry', outcome: 'setup_failed', retryAfter: 60 };
    }

    const chunks: string[] = [];
    let outcome: LoopOutcome | null = null;
    let failure: AssistantLoopError | null = null;
    try {
        outcome = await deps.runLoop({
            client: deps.createClient(),
            model: deps.model,
            messages: conversation,
            context: `${clientAssistantContextMessage({ today: toolContext.today, tz, salonName: page.biz.name ?? null, locale })}\n${WHATSAPP_CHANNEL_NOTE}`,
            executeTool: (name, input) => executeClientTool(toolContext, name, input),
            tools: CLIENT_ASSISTANT_TOOLS,
            system: CLIENT_ASSISTANT_SYSTEM_PROMPT,
            boundMessage: CLIENT_ASSISTANT_BOUND_MESSAGE,
            bounds: { maxToolRounds: CLIENT_ASSISTANT_LIMITS.maxToolRounds, maxTokens: CLIENT_ASSISTANT_LIMITS.maxTokens, effort: CLIENT_ASSISTANT_LIMITS.effort },
            emit: (frame) => { if (frame.event === 'delta') chunks.push(frame.data.text); },
            signal: AbortSignal.timeout(ASSISTANT_DEADLINE_MS),
        });
    } catch (error) {
        failure = error instanceof AssistantLoopError ? error : new AssistantLoopError(error, emptyOutcome(deps.model));
    }

    const note = (key: 'server.clientAssistant.stream.refused' | 'server.clientAssistant.stream.tooBroad') => {
        chunks.push((chunks.length ? '\n\n' : '') + clientAssistantText(locale, key));
    };
    let counted: boolean;
    if (outcome) {
        if (!questionCounts(outcome, true)) {
            await settle('failed', 'empty_answer', outcome);
            return DONE([say(clientAssistantText(locale, 'server.clientAssistant.stream.failed'))], 'empty_answer');
        }
        if (outcome.stop === 'refusal') note('server.clientAssistant.stream.refused');
        else if (outcome.cutOff || !outcome.textSent) note('server.clientAssistant.stream.tooBroad');
        await settle('answered', outcome.stop === 'refusal' ? 'refusal' : outcome.cutOff ? 'bounded' : null, outcome);
        counted = true;
    } else {
        const spent = failure!.partial;
        if (isProviderCreditExhausted(failure!.cause)) {
            logError('WhatsAppAssistant', 'Anthropic credits exhausted', { bizId: salon.biz_id });
            await settle('failed', 'provider_credit_exhausted', spent);
            return unavailable('provider_credit_exhausted');
        }
        counted = questionCounts(spent, false);
        logWarn('WhatsAppAssistant', 'Model turn failed', { bizId: salon.biz_id, counted, phone: maskWhatsAppPhone(sender) });
        await settle(counted ? 'answered' : 'failed', counted ? 'bounded' : 'model_failed', spent);
        if (counted) note('server.clientAssistant.stream.tooBroad');
        else if (drafts.length === 0) return DONE([say(clientAssistantText(locale, 'server.clientAssistant.stream.failed'))], 'model_failed');
    }

    const answer = toWhatsAppText(chunks.join(''), WHATSAPP_ASSISTANT_LIMITS.maxTextChars);
    if (counted && answer) {
        const saved: StoredTurn[] = [
            ...history,
            { role: 'user' as const, content: message },
            { role: 'assistant' as const, content: answer.slice(0, WHATSAPP_ASSISTANT_LIMITS.maxHistoryChars) },
        ].slice(-WHATSAPP_ASSISTANT_LIMITS.maxHistoryMessages);
        while (saved.length > 0 && saved[0].role !== 'user') saved.shift();
        try {
            await deps.store.saveHistory(hash, salon.biz_id, saved);
        } catch {
            logWarn('WhatsAppAssistant', 'History was not saved', { bizId: salon.biz_id });
        }
    }
    const replies: WhatsAppPayload[] = [];
    if (answer) replies.push(say(answer));
    for (const draft of drafts.slice(0, 3)) replies.push(draftMessage(sender, draft.id, draft.summary, salon.name, locale));
    return DONE(replies, drafts.length ? 'answered_with_draft' : 'answered');
}

type BookingQuery = PromiseLike<{ data: unknown; error: { code?: string } | null }> & {
    eq(column: string, value: unknown): BookingQuery;
    is(column: string, value: null): BookingQuery;
    in(column: string, values: unknown[]): BookingQuery;
    gte(column: string, value: unknown): BookingQuery;
    order(column: string, options?: { ascending?: boolean }): BookingQuery;
    limit(count: number): BookingQuery;
};

// ------------------------------------------------------------------------------------------------ the buttons

type DraftScope = { draftId: string; hash: string; sender: string; locale: ReportsLocale };

async function confirmDraft(deps: HandlerDeps, scope: DraftScope): Promise<HandleResult> {
    const { sender, locale } = scope;
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    const say = (body: string) => textPayload(sender, body);
    const claim = await deps.store.claimDraft(scope.draftId, scope.hash);
    switch (claim.outcome) {
        case 'not_found': case 'cancelled': return DONE([say(tr('server.whatsAppAssistant.staleButton'))], `draft_${claim.outcome}`);
        case 'expired': return DONE([say(tr('server.whatsAppAssistant.draftExpired'))], 'draft_expired');
        case 'busy': return DONE([say(clientAssistantText(locale, 'server.clientAssistant.draft.busy'))], 'draft_busy');
        case 'confirmed': return DONE([say(tr('server.whatsAppAssistant.alreadyBooked'))], 'draft_already_confirmed');
        case 'claimed': break;
    }
    const release = () => deps.store.finishDraft(scope.draftId, scope.hash, null);
    const salon = await deps.store.salon(claim.bizId);
    if (!salon) {
        await release();
        return DONE([say(tr('server.whatsAppAssistant.codeUnknown'))], 'salon_off');
    }
    const link = `${deps.origin}/b/${salon.slug}`;
    const input = isClientPayload(claim.payload) ? quickHoldInputOf(claim.bizId, claim.payload) : null;
    if (!input) {
        await release();
        return DONE([say(tr('server.whatsAppAssistant.bookingFailed', { link }))], 'draft_invalid');
    }

    let result: BookResult | { bookingId: string; confirmed?: boolean };
    if (claim.clientId) {
        // The number must still belong to the account the draft was proposed for.
        const owner = await deps.findOwner(sender);
        if (owner !== claim.clientId) {
            await release();
            return DONE([say(tr('server.whatsAppAssistant.bookingFailed', { link }))], 'owner_changed');
        }
        // A server-built request: no funnel session header, so booking_success is not recorded twice.
        result = await deps.bookSignedIn(new Request(`${deps.origin}/api/quick-hold`, { method: 'POST' }),
            { actorId: claim.clientId, identity: { requestId: scope.draftId } }, input);
    } else {
        if (!claim.contact) {
            await release();
            return DONE([say(tr('server.whatsAppAssistant.bookingFailed', { link }))], 'contact_missing');
        }
        const serviceId = input.service_id ?? input.services?.[0]?.service_id;
        if (!serviceId) {
            await release();
            return DONE([say(tr('server.whatsAppAssistant.bookingFailed', { link }))], 'draft_invalid');
        }
        result = await deps.bookGuest({ requestId: scope.draftId, guestSecret: claim.contact.secret }, {
            biz_id: input.biz_id, branch_id: input.branch_id ?? '', staff_id: input.staff_id, start_at: input.start_at,
            service_id: serviceId, ...(input.services ? { services: input.services } : {}),
            client_name: claim.contact.name, client_phone: claim.contact.phone,
        });
    }

    if (result instanceof Response) {
        if (result.status === 503) {
            // A command that certainly rolled back releases the draft; an unknown outcome keeps it claimed, and the next
            // «Записаться» repeats the same request (the draft id is the idempotency key).
            if (isFinalBookingFailure(result)) await release();
            return DONE([say(tr('server.whatsAppAssistant.bookingRetry'))], 'booking_unavailable');
        }
        await release();
        const body = await result.clone().json().catch(() => null) as { error?: string } | null;
        if (result.status === 409 && body?.error === 'booking_slot_unavailable') return DONE([say(tr('server.whatsAppAssistant.slotTaken'))], 'slot_taken');
        return DONE([say(tr('server.whatsAppAssistant.bookingFailed', { link }))], `booking_${result.status}`);
    }

    await deps.store.finishDraft(scope.draftId, scope.hash, result.bookingId);
    return DONE([say(await bookedText(deps, { salon, payload: claim.payload as ClientPayload & { end_at?: string }, bookingId: result.bookingId, signedIn: !!claim.clientId, locale }))], 'booked');
}

async function bookedText(deps: HandlerDeps, params: { salon: SalonRef; payload: ClientPayload & { end_at?: string }; bookingId: string; signedIn: boolean; locale: ReportsLocale }): Promise<string> {
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(params.locale, key, values);
    let page: PublicBusinessPageData | null = null;
    try {
        page = await deps.readSalonPage(params.salon.slug);
    } catch {
        page = null;
    }
    const tz = page?.biz.tz || 'Asia/Bishkek';
    const minutes = params.payload.services.reduce((sum, service) => sum + service.duration_min, 0);
    const endAt = params.payload.end_at ?? new Date(Date.parse(params.payload.start_at) + minutes * 60_000).toISOString();
    const branch = page?.branches.find((item) => item.id === params.payload.branch_id);
    const address = (branch?.address || page?.biz.address || '').trim();
    const phone = (branch?.contact_phone || page?.biz.contact_phone || page?.biz.phones?.[0] || '').trim();
    return [
        tr('server.whatsAppAssistant.booked', { salon: params.salon.name, when: visitWhen(params.payload.start_at, endAt, tz, params.locale) }),
        address ? tr('server.whatsAppAssistant.address', { address }) : null,
        params.signedIn
            ? tr('server.whatsAppAssistant.manageLink', { link: `${deps.origin}/booking/${params.bookingId}` })
            : phone ? tr('server.whatsAppAssistant.manageCall', { phone }) : tr('server.whatsAppAssistant.manageSalon'),
    ].filter(Boolean).join('\n');
}

async function cancelDraft(deps: HandlerDeps, scope: DraftScope): Promise<HandleResult> {
    const tr = (key: WhatsAppAssistantKey) => whatsAppAssistantText(scope.locale, key);
    const outcome = await deps.store.cancelDraft(scope.draftId, scope.hash);
    const say = (body: string) => textPayload(scope.sender, body);
    switch (outcome) {
        case 'cancelled': case 'expired': return DONE([say(tr('server.whatsAppAssistant.draftCancelled'))], `draft_${outcome}`);
        case 'confirmed': return DONE([say(tr('server.whatsAppAssistant.alreadyBooked'))], 'draft_already_confirmed');
        case 'busy': return DONE([say(clientAssistantText(scope.locale, 'server.clientAssistant.draft.busy'))], 'draft_busy');
        default: return DONE([say(tr('server.whatsAppAssistant.staleButton'))], 'draft_not_found');
    }
}
