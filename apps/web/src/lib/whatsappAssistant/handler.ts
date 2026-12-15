import { randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';
import type { NextResponse } from 'next/server';

import { WHATSAPP_ASSISTANT_LIMITS, maskWhatsAppPhone } from './config';
import { whatsAppAssistantText, type WhatsAppAssistantKey } from './messages';
import type { Contact, InboundLease, SalonChoice, SalonRef, StoredTurn, WhatsAppAssistantStore, WhatsAppPayload } from './store';
import {
    clip, detectLocale, guestNameOf, isCancelText, isConfirmText, isStartText, isStopText, isSwitchSalonText, salonCodeOf,
    toWhatsAppText,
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
 * (findUniqueWhatsAppOwnerByPhone: exactly one account by a WhatsApp-verified profile or a confirmed auth phone, the WhatsApp sign-in's own rule), the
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
    'Channel: WhatsApp. The client writes to the Kezek WhatsApp number, not on the page of the business, and does not need to sign in:',
    'the booking goes to their WhatsApp number. After propose_booking the client gets a separate message with the booking',
    'and two buttons, «Book» and «Cancel» (in the answer language); tell them to check it and press «Book».',
    'Keep answers short (under 600 characters), plain text, no tables; **bold** only for times.',
    'If the client wants to book somewhere else, tell them to write «другое заведение» (in Russian), «башка жер» (in Kyrgyz) or «another business» (in English).',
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

/**
 * The «другой салон» list: the salons the client has booked at, then the others. Within Meta's limits (10 rows in all, titles
 * of 24 characters, descriptions of 72); a name longer than its title is repeated in the description, before the address, which always keeps its room.
 */
export function salonListPayload(to: string, body: string, salons: SalonChoice[], locale: ReportsLocale): WhatsAppPayload {
    const tr = (key: WhatsAppAssistantKey) => whatsAppAssistantText(locale, key);
    const { maxListRows, maxListTitleChars, maxListDescriptionChars, maxListAddressChars, maxInteractiveBodyChars, maxButtonTitleChars } = WHATSAPP_ASSISTANT_LIMITS;
    const line = (value: string | null) => (value ?? '').replace(/\s+/g, ' ').trim();
    const rows = salons.slice(0, maxListRows).map((salon) => {
        const name = line(salon.name);
        const long = name.length > maxListTitleChars;
        const address = clip(line(salon.address), long ? maxListAddressChars : maxListDescriptionChars);
        const room = maxListDescriptionChars - (address ? address.length + 3 : 0);
        const description = [long ? clip(name, room) : '', address].filter(Boolean).join(' • ');
        return { past: salon.past, row: { id: `wa1:s:${salon.biz_id}`, title: clip(name, maxListTitleChars), ...(description ? { description } : {}) } };
    });
    const sections = [
        { title: clip(tr('server.whatsAppAssistant.choose.past'), maxListTitleChars), rows: rows.filter((item) => item.past).map((item) => item.row) },
        { title: clip(tr('server.whatsAppAssistant.choose.others'), maxListTitleChars), rows: rows.filter((item) => !item.past).map((item) => item.row) },
    ].filter((section) => section.rows.length > 0);
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'interactive',
        interactive: {
            type: 'list',
            body: { text: clip(body, maxInteractiveBodyChars) },
            action: { button: clip(tr('server.whatsAppAssistant.choose.button'), maxButtonTitleChars), sections },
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
    const contact: Contact = stored ?? { phone_hash: hash, biz_id: null, locale: 'ru', opted_out_at: null, last_inbound_at: lease.provider_timestamp };
    const text = lease.kind === 'text' ? (lease.message_text ?? '').trim() : '';
    // Choosing another salon: this text was sent while the choice was open. A salon name says nothing about the language.
    const choosing = !!contact.choosing_until && Date.parse(lease.provider_timestamp) < Date.parse(contact.choosing_until);
    // A question to the present salon («сколько стоит стрижка?») ends the choice and goes to its chat.
    const question = choosing && !!contact.biz_id && text.includes('?') && !bareWord(text);
    const nameTyped = choosing && !question && !!text && !isSwitchSalonText(text) && !salonCodeOf(text);
    const locale: ReportsLocale = (text && !nameTyped && detectLocale(text, contact.locale)) || contact.locale;
    contact.locale = locale;
    const lastInbound = !stored || Date.parse(lease.provider_timestamp) > Date.parse(stored.last_inbound_at)
        ? lease.provider_timestamp : stored.last_inbound_at;
    const persist = () => deps.store.saveContact({ ...contact, last_inbound_at: lastInbound });
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    const say = (body: string) => textPayload(sender, body);
    const salonLink = (slug: string) => `${deps.origin}/b/${slug}`;
    const stopChoosing = () => { if (contact.choosing_until) contact.choosing_until = null; };

    // STOP: no answers until START (or a salon link); drafts and history of the number go now.
    if (text && isStopText(text)) {
        await deps.store.cancelOpenDrafts(hash, null);
        await deps.store.dropHistory(hash);
        Object.assign(contact, { opted_out_at: new Date(now()).toISOString(), biz_id: null });
        stopChoosing();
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
        contact.biz_id = salon.biz_id;
        stopChoosing();
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.welcome', { salon: salon.name }))], 'salon_bound');
    };
    const bindCode = async (code: string): Promise<HandleResult> => {
        const salon = await deps.store.salonByCode(code);
        if (!salon) {
            stopChoosing();
            await persist();
            return DONE([say(tr('server.whatsAppAssistant.codeUnknown'))], 'code_unknown');
        }
        return bind(salon);
    };

    // The webhook hands the assistant only texts and its own buttons (media stays with the inbox).
    if (lease.kind !== 'text' && lease.kind !== 'button') return { replies: [], status: 'ignored', outcome: 'not_text' };

    if (lease.kind === 'button') {
        const match = /^wa1:([cxs]):([0-9a-z-]{1,40})$/.exec(lease.button_id ?? '');
        if (match?.[1] === 's' && UUID.test(match[2])) {
            // Delivered late, after a newer message was answered: the conversation has moved on. Messages of a number are
            // leased strictly in order and a retry carries the same time, so it is never taken for a late one.
            if (stored && Date.parse(lease.provider_timestamp) < Date.parse(stored.last_inbound_at)) {
                return { replies: [], status: 'ignored', outcome: 'stale_tap' };
            }
            // A list may be tapped days later: the salon must still take WhatsApp bookings. If not, nothing changes.
            const salon = await deps.store.salonAvailable(match[2]) ? await deps.store.salon(match[2]) : null;
            if (salon) return bind(salon);
            await persist();
            return DONE([say(tr('server.whatsAppAssistant.choose.unavailable'))], 'choice_unavailable');
        }
        stopChoosing();
        await persist();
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
        stopChoosing();
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.started'))], 'start');
    }
    const choice: Choice = {
        deps, contact, hash, sender, locale, persist, stopChoosing,
        until: new Date(now() + WHATSAPP_ASSISTANT_LIMITS.choosingMs).toISOString(),
    };
    if (isSwitchSalonText(text)) {
        const listed = await openChoice(choice);
        if (listed) return listed;
        // A database without 20261231140000: the answer before the list.
        if (contact.biz_id) await deps.store.cancelOpenDrafts(hash, contact.biz_id);
        contact.biz_id = null;
        await persist();
        return DONE([say(tr('server.whatsAppAssistant.otherSalon'))], 'switch_salon');
    }

    if (question) stopChoosing();
    else if (choosing) return chooseByText(choice, text);

    // No salon: the assistant never asks «which salon?» nor searches by name outside the choice above. The database only
    // hands it free text from a live conversation, so this is a race with STOP: nothing is answered.
    if (!contact.biz_id) {
        await persist();
        return { replies: [], status: 'ignored', outcome: 'not_bound' };
    }

    const salon = await deps.store.salon(contact.biz_id);
    if (!salon) {
        contact.biz_id = null;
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

// ------------------------------------------------------------------------------------------------ another salon

/**
 * «другой салон» (docs/assistant/WHATSAPP_ASSISTANT.md, «Смена салона»). The present salon and its open proposals stay until
 * another one is tapped, so a client who changes their mind goes on where they were. No model call and no salon's quota:
 * the database limits lists and searches per number. A salon is never bound from a typed text, one match included.
 */
type Choice = {
    deps: HandlerDeps; contact: Contact; hash: string; sender: string; locale: ReportsLocale; until: string;
    persist: () => Promise<void>; stopChoosing: () => void;
};

const choiceTexts = ({ sender, locale }: Choice) => {
    const tr = (key: WhatsAppAssistantKey, values?: Record<string, string | number>) => whatsAppAssistantText(locale, key, values);
    return { tr, say: (body: string) => textPayload(sender, body) };
};

const presentSalon = ({ deps, contact }: Choice) => (contact.biz_id ? deps.store.salon(contact.biz_id) : Promise.resolve(null));

/**
 * How to leave the choice. The word must never be one the inbox takes as a command («отмена», «cancel»): the list stays in
 * the chat, and typed after the conversation ended such a word would cancel a real booking.
 */
const stayHint = (choice: Choice, present: SalonRef | null) =>
    (present ? `\n\n${choiceTexts(choice).tr('server.whatsAppAssistant.choose.stayHint', { salon: present.name })}` : '');

async function findChoices({ deps, contact, hash, sender }: Choice, query: string | null) {
    // The client's own past salons: only through the one account proven to own the number; any doubt = the general list.
    let clientId: string | null = null;
    try {
        clientId = await deps.findOwner(sender);
    } catch {
        logWarn('WhatsAppAssistant', 'Account lookup for the salon list failed', { phone: maskWhatsAppPhone(sender) });
    }
    return deps.store.chooseSalons({ phoneHash: hash, clientId, excludeBizId: query === null ? contact.biz_id : null, query });
}

/** Too many lists and searches: the choice ends, the client goes on with the present salon. */
async function choiceLimited(choice: Choice, present: SalonRef | null): Promise<HandleResult> {
    const { tr, say } = choiceTexts(choice);
    choice.stopChoosing();
    await choice.persist();
    const stay = present ? `\n\n${tr('server.whatsAppAssistant.choose.stay', { salon: present.name })}` : '';
    return DONE([say(tr('server.whatsAppAssistant.choose.limited') + stay)], 'choice_limited');
}

/** The list of other salons; null when the database cannot give one yet. */
async function openChoice(choice: Choice): Promise<HandleResult | null> {
    const { contact, sender, locale } = choice;
    const { tr, say } = choiceTexts(choice);
    const found = await findChoices(choice, null);
    if (!found) return null;
    const present = await presentSalon(choice);
    if (found.limited) return choiceLimited(choice, present);
    if (found.salons.length === 0) {
        choice.stopChoosing();
        await choice.persist();
        const stay = present ? `\n\n${tr('server.whatsAppAssistant.choose.stay', { salon: present.name })}` : '';
        return DONE([say(tr('server.whatsAppAssistant.choose.none') + stay)], 'choice_none');
    }
    contact.choosing_until = choice.until;
    await choice.persist();
    return DONE([salonListPayload(sender, tr('server.whatsAppAssistant.choose.body') + stayHint(choice, present), found.salons, locale)], 'choice_list');
}

/** A bare yes or no, with whatever punctuation follows it («да!», «отмена)»): never a salon name. */
function bareWord(text: string): 'yes' | 'no' | null {
    const word = text.replace(/[\s.!?,;:…)]+$/, '');
    if (isCancelText(word)) return 'no';
    return isConfirmText(word) ? 'yes' : null;
}

/** A text while choosing: «нет» / «отмена» leaves the choice, «да» is no salon name, anything else is searched. */
async function chooseByText(choice: Choice, text: string): Promise<HandleResult> {
    const { tr, say } = choiceTexts(choice);
    const word = bareWord(text);
    const present = await presentSalon(choice);
    if (word === 'no') {
        choice.stopChoosing();
        await choice.persist();
        return DONE([say(present ? tr('server.whatsAppAssistant.choose.stay', { salon: present.name }) : tr('server.whatsAppAssistant.choose.left'))], 'choice_left');
    }
    await choice.persist();
    const hint = stayHint(choice, present);
    if (word === 'yes') return DONE([say(tr('server.whatsAppAssistant.choose.body') + hint)], 'choice_prompt');
    const found = await findChoices(choice, text);
    if (found?.limited) return choiceLimited(choice, present);
    if (!found || found.salons.length === 0) return DONE([say(tr('server.whatsAppAssistant.choose.notFound') + hint)], 'choice_not_found');
    return DONE([salonListPayload(choice.sender, tr('server.whatsAppAssistant.choose.found') + hint, found.salons, choice.locale)], 'choice_found');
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
        case 'disabled': return DONE([say(tr('server.whatsAppAssistant.codeUnknown'))], 'disabled');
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
