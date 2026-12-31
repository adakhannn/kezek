import { randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';
import type { BookingLimitErrorCode } from '@core-domain/booking';
import { salonToday } from '@shared-client/salonToday';
import type { NextResponse } from 'next/server';

import { BOOKING_CHAT_LIMITS, type BookingQuery, type ChatButton, type ChatChannel, type ChatReply, type ChatTextKey } from './channel';
import { GUIDED_ACTIONS, guidedStep, menuRows, slotRows, type Guided } from './guided';
import type { BookingChatStore, Contact, InboundLease, SalonRef, StoredTurn } from './store';
import { detectLocale, isBookingAskText, isCancelText, isConfirmText, isMyBookingsText, isStaffText, isStartText, isStopText, isSwitchSalonText, salonCodeOf } from './text';

import type { DraftSummary } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_DEADLINE_MS, AssistantLoopError, questionCounts, type LoopOutcome, type runAssistantLoop } from '@/lib/assistant/assistantChatService';
import { normalizeClientName } from '@/lib/assistant/assistantDraftService';
import { isProviderCreditExhausted } from '@/lib/assistant/assistantHttpService';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import { quickHoldInputOf } from '@/lib/assistant/clientAssistantDraftService';
import { boundedClientConversation } from '@/lib/assistant/clientAssistantHttpService';
import { clientAssistantText } from '@/lib/assistant/clientAssistantMessages';
import { CLIENT_ASSISTANT_BOUND_MESSAGE, CLIENT_ASSISTANT_SYSTEM_PROMPT, clientAssistantContextMessage } from '@/lib/assistant/clientAssistantPrompt';
import type { ClientSettleParams } from '@/lib/assistant/clientAssistantQuotaService';
import { CLIENT_ASSISTANT_TOOLS, MY_BOOKINGS_COLUMNS, executeClientTool, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';
import { tidyAnswer } from '@/lib/assistant/mixedWords';
import type { BookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { isFinalBookingFailure } from '@/lib/bookingRequestService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import { logError, logWarn } from '@/lib/log';
import type { BranchWeekHours } from '@/lib/publicBranchHours';
import type { PublicBusinessPageData } from '@/lib/publicBusinessPageData';
import type { QuickBookGuestInput } from '@/lib/quickBookGuestService';
import type { QuickHoldRequestBody } from '@/lib/quickHoldHttpService';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { ClosuresByBranch } from '@/lib/scheduling/branchClosuresPublic';
import { translateServerMessage } from '@/lib/serverMessages';

/**
 * One inbound message of a booking chat in a messenger → the replies to send: the conversation, the model turn, the booking
 * drafts and the choice of another business, the same for every channel (docs/assistant/WHATSAPP_ASSISTANT.md,
 * docs/assistant/TELEGRAM_ASSISTANT.md). What differs (texts, limits, buttons, who the sender is) is in ChatChannel; the
 * answers leave here as neutral replies and the channel turns them into provider payloads.
 *
 * Identity: the sender, proven by the messenger. When one Kelchi account owns the sender by verified data (findOwner), the
 * booking is that account's (the salon page's signed-in command, a manage link in the confirmation). Otherwise it is a
 * phone-identified guest booking (the guest command, a per-draft guest secret as the idempotency identity). No account is
 * ever created here: a sign-in creates one only after the person signs in on purpose.
 *
 * The model sees what the salon page chat sees (same frozen prompt, tools, bounds and quota); the channel's differences
 * travel in the per-message system note, after the cache breakpoint.
 */

export type ChatResult = {
    replies: ChatReply[];
    status: 'done' | 'ignored' | 'retry';
    outcome: string;
    retryAfter?: number;
};

/** staffId: the master who got the client; with nobody chosen it may be another than the card named. */
type BookResult = NextResponse | { bookingId: string; staffId?: string };

export type ChatDeps = {
    store: BookingChatStore;
    /** Service client: the sender's own bookings (scoped by account, or by the channel's guest rule and the salon). */
    admin: { from(table: 'bookings'): unknown };
    /** Anonymous client: the public catalogue and the public slot RPC, as the salon page. */
    anon: ClientToolContext['anon'];
    origin: string;
    readSalonPage: (slug: string) => Promise<PublicBusinessPageData | null>;
    readHours: (bizId: string, branchIds: string[]) => Promise<Record<string, BranchWeekHours>>;
    /** The dates the branches are closed for from `from` on. */
    readClosures?: (branchIds: string[], from: string) => Promise<ClosuresByBranch>;
    /** The one account that owns the sender by verified data, or null. */
    findOwner: (sender: string) => Promise<string | null>;
    /** Saves the language of the conversation for an account that has none, so that its notifications come in it. */
    rememberLocale?: (accountId: string, locale: ReportsLocale) => Promise<void>;
    modelEnabled: () => boolean;
    model: string;
    createClient: () => Parameters<typeof runAssistantLoop>[0]['client'];
    runLoop: typeof runAssistantLoop;
    settle: (params: ClientSettleParams) => Promise<boolean>;
    bookSignedIn: (req: Request, deps: { actorId: string; identity: BookingRequestIdentity }, input: QuickHoldRequestBody) => Promise<BookResult>;
    bookGuest: (identity: BookingRequestIdentity, input: QuickBookGuestInput) => Promise<BookResult>;
    /** The sender's next bookings (of one business, or of all) with the buttons that cancel and move them; absent = no such buttons here. */
    changeable?: (owner: BookingOwner, bizId: string | null, locale: ReportsLocale) => Promise<{ body: string; rows: ChatButton[][] } | null>;
    /** A person of the business answers in this chat (docs/assistant/ASSISTANT.md §v7); absent = not from this messenger. */
    staff?: {
        enabled: (bizId: string) => Promise<boolean>;
        isOpen: (bizId: string, accountId: string) => Promise<boolean>;
        start: (bizId: string, accountId: string, text: string, history: StoredTurn[]) => Promise<StaffOutcome>;
        send: (bizId: string, accountId: string, text: string) => Promise<StaffOutcome>;
        close: (bizId: string, accountId: string) => Promise<void>;
    };
    now?: () => number;
};
/** Whose bookings: an account's, or those a sender without one made in this very chat. */
export type BookingOwner = { accountId: string } | { guestHash: string };
export type StaffOutcome = 'ok' | 'closed' | 'disabled' | 'limit' | 'unavailable';

const DONE = (replies: ChatReply[], outcome: string): ChatResult => ({ replies, status: 'done', outcome });
const say = (body: string): ChatReply => ({ type: 'text', body });


const time = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** «27 дек. • 10:00–11:00» in the salon's time zone. */
export function visitWhen(startAt: string, endAt: string, tz: string, locale: ReportsLocale): string {
    const day = formatLocalizedDate(new Date(startAt), locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz }, 'en-GB');
    return `${day} • ${time(startAt, tz)}–${time(endAt, tz)}`;
}

/** The booking proposal: the summary in the body, the channel adds its «Записаться» / «Отмена» buttons. */
function draftReply(channel: ChatChannel, draftId: string, summary: DraftSummary, salonName: string, locale: ReportsLocale): ChatReply {
    const tr = (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(locale, key, values);
    const lines = [
        tr('draft.title', { salon: salonName }),
        ...summary.services.map((service) => `• ${service.name}`),
        summary.visitor_name ? tr('draft.visitor', { name: summary.visitor_name }) : null,
        visitWhen(summary.start_at, summary.end_at, summary.tz, locale),
        summary.staff_name ? tr('draft.staff', { name: summary.staff_name }) : null,
        summary.multi_branch && summary.branch_name ? tr('draft.branch', { name: summary.branch_name }) : null,
        summary.price_from > 0
            ? summary.price_to > summary.price_from
                ? tr('draft.priceRange', { from: summary.price_from, to: summary.price_to })
                : tr('draft.price', { price: summary.price_from })
            : null,
        '',
        tr('draft.hint'),
    ].filter((line): line is string => line !== null);
    return { type: 'draft', draftId, body: lines.join('\n'), locale, forOther: !!summary.visitor_name };
}

type ClientPayload = Parameters<typeof quickHoldInputOf>[1];
function isClientPayload(value: unknown): value is ClientPayload & { end_at?: string } {
    const p = value as Partial<ClientPayload> | null;
    return !!p && p.v === 1 && p.kind === 'client' && typeof p.branch_id === 'string' && typeof p.staff_id === 'string'
        && typeof p.start_at === 'string' && Array.isArray(p.services) && p.services.length > 0;
}

/** The limit of the staff conversation (client_chat_client_send). */
const STAFF_MESSAGE_CHARS = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleChatMessage(deps: ChatDeps, channel: ChatChannel, lease: InboundLease): Promise<ChatResult> {
    const now = deps.now ?? Date.now;
    const sender = lease.sender;
    if (!sender) return { replies: [], status: 'ignored', outcome: 'no_sender' };
    const hash = lease.phone_hash;
    const stored = await deps.store.contact(hash);
    const contact: Contact = stored ?? { phone_hash: hash, biz_id: null, locale: 'ru', opted_out_at: null, last_inbound_at: lease.provider_timestamp };
    const text = lease.kind === 'text' ? (lease.message_text ?? '').trim() : '';
    // Choosing another salon: this text was sent while the choice was open. A salon name says nothing about the language.
    const choosing = !!contact.choosing_until && Date.parse(lease.provider_timestamp) < Date.parse(contact.choosing_until);
    const { direct } = channel;
    const command = (text && direct?.command(text)) || null;
    // A question to the present salon («сколько стоит стрижка?») ends the choice and goes to its chat.
    const question = choosing && !!contact.biz_id && text.includes('?') && !bareWord(text);
    const nameTyped = choosing && !question && !!text && !isSwitchSalonText(text) && !salonCodeOf(text);
    const locale: ReportsLocale = command
        // A link carries the page's language; a bare command only the app's, which counts until the client has written.
        ? (command.kind === 'code' || !stored ? command.locale : null) ?? contact.locale
        : (text && !nameTyped && detectLocale(text, contact.locale)) || contact.locale;
    contact.locale = locale;
    const lastInbound = !stored || Date.parse(lease.provider_timestamp) > Date.parse(stored.last_inbound_at)
        ? lease.provider_timestamp : stored.last_inbound_at;
    const persist = () => deps.store.saveContact({ ...contact, last_inbound_at: lastInbound });
    const tr = (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(locale, key, values);
    const salonLink = (slug: string) => `${deps.origin}/b/${slug}`;
    const stopChoosing = () => { if (contact.choosing_until) contact.choosing_until = null; };

    // STOP: no answers until START (or a salon link); drafts and history of the number go now.
    if (command?.kind === 'stop' || (text && isStopText(text))) {
        await deps.store.cancelOpenDrafts(hash, null);
        await deps.store.dropHistory(hash);
        Object.assign(contact, { opted_out_at: new Date(now()).toISOString(), biz_id: null });
        stopChoosing();
        await persist();
        return DONE([say(tr('stopped'))], 'stop');
    }
    // The help says how to come back: it answers a client who wrote STOP and changes nothing.
    if (direct && command?.kind === 'help') return DONE([say(direct.text(locale, 'help'))], 'help');
    if (contact.opted_out_at) {
        if (!text || !(command || isStartText(text) || salonCodeOf(text))) {
            await persist();
            return { replies: [], status: 'ignored', outcome: 'opted_out' };
        }
        contact.opted_out_at = null;
    }

    const bind = async (salon: SalonRef): Promise<ChatResult> => {
        if (contact.biz_id && contact.biz_id !== salon.biz_id) {
            await deps.store.cancelOpenDrafts(hash, contact.biz_id);
            await closeStaff(choice, contact.biz_id);
        }
        contact.biz_id = salon.biz_id;
        stopChoosing();
        await persist();
        return DONE([await withMenu(choice, salon, tr('welcome', { salon: salon.name }))], 'salon_bound');
    };
    const bindCode = async (code: string): Promise<ChatResult> => {
        const salon = await deps.store.salonByCode(code);
        if (!salon) {
            stopChoosing();
            await persist();
            return DONE([say(tr('codeUnknown'))], 'code_unknown');
        }
        return bind(salon);
    };

    const choice: Choice = {
        deps, channel, contact, hash, sender, locale, persist, stopChoosing,
        until: new Date(now() + BOOKING_CHAT_LIMITS.choosingMs).toISOString(),
    };
    if (direct && lease.kind === 'contact') {
        await persist();
        return sharedContact(deps, channel, direct, { phone: lease.message_text, messageId: lease.id, profileName: lease.profile_name, hash, sender, locale });
    }
    if (direct && lease.kind === 'other') {
        await persist();
        return DONE([say(direct.text(locale, 'textOnly'))], 'text_only');
    }
    // The webhook hands the assistant only texts and its own buttons (media stays with the inbox).
    if (lease.kind !== 'text' && lease.kind !== 'button') return { replies: [], status: 'ignored', outcome: 'not_text' };

    if (lease.kind === 'button') {
        const match = channel.buttonPattern.exec(lease.button_id ?? '');
        if (match?.[1] === 's' && UUID.test(match[2])) {
            // Delivered late, after a newer message was answered: the conversation has moved on. Messages of a number are
            // leased strictly in order and a retry carries the same time, so it is never taken for a late one.
            // (Telegram gives a tap no time of its own and delivers in order: the rule is not for it.)
            if (!direct && stored && Date.parse(lease.provider_timestamp) < Date.parse(stored.last_inbound_at)) {
                return { replies: [], status: 'ignored', outcome: 'stale_tap' };
            }
            // A list may be tapped days later: the salon must still take WhatsApp bookings. If not, nothing changes.
            const salon = await deps.store.salonAvailable(match[2]) ? await deps.store.salon(match[2]) : null;
            if (salon) return bind(salon);
            await persist();
            return DONE([say(tr('choose.unavailable'))], 'choice_unavailable');
        }
        if (match?.[1] === 'l') return (await openChoice(choice)) ?? DONE([say(tr('staleButton'))], 'stale_button');
        stopChoosing();
        await persist();
        if (match && direct && GUIDED_ACTIONS.includes(match[1])) {
            const salon = contact.biz_id ? await deps.store.salon(contact.biz_id) : null;
            if (!salon) return (await openChoice(choice)) ?? DONE([say(tr('staleButton'))], 'stale_button');
            return guidedTurn(choice, salon, { action: match[1], arg: match[2], profileName: lease.profile_name });
        }
        if (match && direct && 'opb'.includes(match[1])) {
            const salon = contact.biz_id ? await deps.store.salon(contact.biz_id) : null;
            if (!salon) return (await openChoice(choice)) ?? DONE([say(tr('staleButton'))], 'stale_button');
            if (match[1] === 'o') return askVisitor(choice, salon, match[2]);
            return match[1] === 'p' ? callStaff(choice, salon, direct.text(locale, 'staff.asked')) : leaveStaff(choice, salon);
        }
        if (match && 'cx'.includes(match[1]) && UUID.test(match[2])) {
            return match[1] === 'c' ? confirmDraft(deps, channel, { draftId: match[2], hash, sender, locale }) : cancelDraft(deps, channel, { draftId: match[2], hash, sender, locale });
        }
        return DONE([say(tr('staleButton'))], 'stale_button');
    }

    if (!text) {
        await persist();
        return { replies: [], status: 'ignored', outcome: 'empty' };
    }
    const code = command?.kind === 'code' ? command.code : salonCodeOf(text);
    if (code) return bindCode(code);
    if (command?.kind === 'start' || isStartText(text)) {
        const salon = contact.biz_id ? await deps.store.salon(contact.biz_id) : null;
        if (salon) {
            await closeStaff(choice, salon.biz_id);
            return (direct && await openStart(choice, salon)) || bind(salon);
        }
        contact.biz_id = null;
        const listed = direct ? await openChoice(choice, direct.text(locale, 'intro')) : null;
        if (listed) return listed;
        stopChoosing();
        await persist();
        return DONE([say(tr('started'))], 'start');
    }
    if (command?.kind === 'list' || isSwitchSalonText(text)) {
        const listed = await openChoice(choice);
        if (listed) return listed;
        // A database without 20261231140000: the answer before the list.
        if (contact.biz_id) await deps.store.cancelOpenDrafts(hash, contact.biz_id);
        contact.biz_id = null;
        await persist();
        return DONE([say(tr('otherSalon'))], 'switch_salon');
    }

    if (question) stopChoosing();
    else if (choosing) return chooseByText(choice, text);

    if (direct && deps.staff && contact.biz_id) {
        const handed = await staffTurn(choice, contact.biz_id, text);
        if (handed) return handed;
    }

    // «Отмена» in answer to a reminder: the bookings themselves, not a conversation. An open proposal is cancelled first (below).
    if (isMyBookingsText(text) && !(contact.biz_id && isCancelText(text) && await deps.store.hasOpenDraft(hash, contact.biz_id))) {
        const listed = await changeableBookings(deps, channel, { sender, hash }, null, locale);
        if (listed) {
            // As with «спасибо»: after a day of silence this does not reopen the conversation.
            const silent = !!stored && Date.parse(lease.provider_timestamp) - Date.parse(stored.last_inbound_at) > BOOKING_CHAT_LIMITS.conversationMs;
            await deps.store.saveContact({ ...contact, last_inbound_at: silent ? stored.last_inbound_at : lastInbound });
            return DONE([{ type: 'buttons', ...listed, locale }], 'my_bookings');
        }
    }

    if (direct) {
        const salon = contact.biz_id ? await deps.store.salon(contact.biz_id) : null;
        if (!salon) {
            const listed = await openChoice(choice, stored ? undefined : direct.text(locale, 'intro'));
            if (listed) return listed;
        } else if (!stored || Date.parse(lease.provider_timestamp) - Date.parse(stored.last_inbound_at) > BOOKING_CHAT_LIMITS.conversationMs) {
            // «Спасибо» to a reminder a week later must not spend the business's messages: one question, no model, and the
            // conversation stays closed (the last message time is not moved) until the client presses a button.
            await deps.store.saveContact({ ...contact, last_inbound_at: stored?.last_inbound_at ?? contact.last_inbound_at });
            return DONE([{ type: 'resume', body: direct.text(locale, 'resume', { salon: salon.name }), salon, locale }], 'resume');
        }
    }

    // WhatsApp without a business code: a wish to book gets the list, with or without a business of an old conversation.
    const silent = !stored || Date.parse(lease.provider_timestamp) - Date.parse(stored.last_inbound_at) > BOOKING_CHAT_LIMITS.conversationMs;
    if (!direct && isBookingAskText(text) && (!contact.biz_id || silent)) {
        const listed = await openChoice(choice, tr('askIntro'));
        if (listed) return listed;
    }
    // Any other free text comes only from a live conversation, so this is a race with STOP: nothing is answered.
    if (!contact.biz_id) {
        await persist();
        return { replies: [], status: 'ignored', outcome: 'not_bound' };
    }

    const salon = await deps.store.salon(contact.biz_id);
    if (!salon) {
        contact.biz_id = null;
        await persist();
        return DONE([say(tr('codeUnknown'))], 'salon_off');
    }
    await persist();
    if (isCancelText(text) && await deps.store.hasOpenDraft(hash, salon.biz_id)) {
        await deps.store.cancelOpenDrafts(hash, salon.biz_id);
        return DONE([say(tr('draftCancelled'))], 'drafts_cancelled');
    }
    if (direct) {
        const named = await visitorTurn(choice, salon, text, lease.profile_name);
        if (named) return named;
    }
    return modelTurn(deps, channel, { salon, hash, sender, text, locale, profileName: lease.profile_name, salonLink: salonLink(salon.slug) });
}

// ------------------------------------------------------------------------------------------------ for another person

/** What the model reads for that button. */
const FOR_OTHER_NOTE = '[the proposed booking is for another person]';

/** «Для другого человека» under a proposal: the next text is the name, the proposal is made again with it. */
async function askVisitor({ deps, channel, hash, locale }: Choice, salon: SalonRef, draftId: string): Promise<ChatResult> {
    const draft = UUID.test(draftId) ? await deps.store.openDraft(hash, salon.biz_id, draftId) : null;
    if (!draft || !channel.direct) return DONE([say(channel.text(locale, 'draftExpired'))], 'draft_expired');
    const ask = channel.direct.text(locale, 'other.ask');
    await deps.store.saveHistory(hash, salon.biz_id, recentTurns([...await deps.store.history(hash, salon.biz_id),
        { role: 'user', content: FOR_OTHER_NOTE }, { role: 'assistant', content: ask }]));
    return DONE([say(ask)], 'visitor_asked');
}

/** The answer to that question. Null = another message, or too much for a name: the conversation goes on with the model. */
async function visitorTurn({ deps, channel, hash, sender, locale }: Choice, salon: SalonRef, text: string, profileName: string | null): Promise<ChatResult | null> {
    if (isConfirmText(text) || text.split(/\s+/).length > 3) return null;
    const visitor = normalizeClientName(text);
    if (!visitor) return null;
    const history = await deps.store.history(hash, salon.biz_id);
    const last = history[history.length - 1];
    const asked = last?.role === 'assistant' && (['ru', 'ky', 'en'] as const).some((one) => channel.direct?.text(one, 'other.ask') === last.content);
    const draft = asked ? await deps.store.openDraft(hash, salon.biz_id, null) : null;
    if (!draft || !isClientPayload(draft.payload)) return null;
    const account = await deps.findOwner(sender);
    const guest = channel.guest(sender, profileName);
    const summary = { ...draft.summary as DraftSummary, visitor_name: visitor };
    await deps.store.cancelOpenDrafts(hash, salon.biz_id);
    const created = await deps.store.createDraft({
        bizId: salon.biz_id, phoneHash: hash, clientId: account, payload: { ...draft.payload, visitor_name: visitor },
        summary: { ...summary, client: { name: account ? null : guest.name, new: !account } },
        contact: account || !guest.phone ? null : { phone: guest.phone, name: guest.name, secret: randomBytes(32).toString('hex') },
    });
    await deps.store.saveHistory(hash, salon.biz_id, recentTurns([...history, { role: 'user', content: text }, { role: 'assistant', content: channel.text(locale, 'draft.hint') }]));
    return DONE([draftReply(channel, created.id, summary, salon.name, locale)], 'visitor_draft');
}

// ------------------------------------------------------------------------------------------------ a person of the business

const STAFF_PROBLEM = { closed: 'staff.failed', disabled: 'staff.off', limit: 'staff.limit', unavailable: 'staff.failed' } as const;

/** The phone to call instead, when there is one. */
async function withPhone({ deps, channel, locale }: Choice, salon: SalonRef, body: string): Promise<string> {
    const page = await deps.readSalonPage(salon.slug).catch(() => null);
    const phone = (page?.branches.find((branch) => branch.contact_phone)?.contact_phone || page?.biz.contact_phone || page?.biz.phones?.[0] || '').trim();
    return phone ? `${body}\n\n${channel.text(locale, 'manageCall', { phone })}` : body;
}

const backRow = ({ channel, locale }: Choice): ChatButton[] => [{ title: channel.direct?.text(locale, 'button.bot') ?? '', data: 'b:bot' }];

/** The conversation as a person reads it: a pressed button by its name, the chosen time without the brackets. */
const forStaff = (turns: StoredTurn[], forOther: string): StoredTurn[] => turns.map((turn) => (turn.role !== 'user' ? turn
    : { ...turn, content: turn.content === FOR_OTHER_NOTE ? forOther : turn.content.replace(/^\[([^]*)\]$/, '$1') }));

/** «Позвать сотрудника»: the same conversation as on the page of the business, with its rules; the answers come here. */
async function callStaff(choice: Choice, salon: SalonRef, text: string): Promise<ChatResult> {
    const { deps, channel, hash, sender, locale } = choice;
    const { direct } = channel;
    if (!direct || !deps.staff || !await deps.staff.enabled(salon.biz_id)) return DONE([say(await withPhone(choice, salon, direct?.text(locale, 'staff.off') ?? ''))], 'staff_off');
    const account = await deps.findOwner(sender);
    if (!account) return DONE([say(await withPhone(choice, salon, direct.text(locale, 'staff.guest')))], 'staff_guest');
    if (await deps.staff.isOpen(salon.biz_id, account)) return DONE([{ type: 'buttons', body: direct.text(locale, 'staff.already'), rows: [backRow(choice)], locale }], 'staff_already');
    const outcome = await deps.staff.start(salon.biz_id, account, text,
        forStaff(await deps.store.history(hash, salon.biz_id), direct.text(locale, 'button.forOther')));
    if (outcome !== 'ok') return DONE([say(await withPhone(choice, salon, direct.text(locale, STAFF_PROBLEM[outcome])))], `staff_${outcome}`);
    return DONE([{ type: 'buttons', body: direct.text(locale, 'staff.called', { salon: salon.name }), rows: [backRow(choice)], locale }], 'staff_called');
}

/** While a person answers every text goes to them, without an answer of the bot. Null = the bot goes on. */
async function staffTurn(choice: Choice, bizId: string, text: string): Promise<ChatResult | null> {
    const { deps, channel, sender, locale } = choice;
    const { direct } = channel;
    if (!direct || !deps.staff) return null;
    const account = await deps.findOwner(sender);
    if (account && await deps.staff.isOpen(bizId, account)) {
        await choice.persist();
        const outcome = await deps.staff.send(bizId, account, text.slice(0, STAFF_MESSAGE_CHARS));
        if (outcome === 'ok') return { replies: [], status: 'done', outcome: 'staff_sent' };
        if (outcome !== 'closed') return DONE([{ type: 'buttons', body: direct.text(locale, STAFF_PROBLEM[outcome]), rows: [backRow(choice)], locale }], `staff_${outcome}`);
    }
    if (!isStaffText(text)) return null;
    const salon = await deps.store.salon(bizId);
    if (!salon) return null;
    await choice.persist();
    return callStaff(choice, salon, text);
}

/** Back to the bot: the conversation with the person ends, if there is one. */
async function closeStaff({ deps, sender }: Choice, bizId: string): Promise<void> {
    if (!deps.staff) return;
    const account = await deps.findOwner(sender);
    if (account && await deps.staff.isOpen(bizId, account)) await deps.staff.close(bizId, account);
}

async function leaveStaff(choice: Choice, salon: SalonRef): Promise<ChatResult> {
    await closeStaff(choice, salon.biz_id);
    return DONE([await withMenu(choice, salon, choice.channel.direct?.text(choice.locale, 'staff.back') ?? '')], 'staff_left');
}

/** Null = nothing booked, or not read: the conversation goes on without the buttons. */
async function changeableBookings(deps: ChatDeps, channel: ChatChannel, { sender, hash }: { sender: string; hash: string }, bizId: string | null, locale: ReportsLocale) {
    if (!deps.changeable || !channel.direct) return null;
    try {
        const account = await deps.findOwner(sender);
        return await deps.changeable(account ? { accountId: account } : { guestHash: hash }, bizId, locale);
    } catch (error) {
        logWarn(channel.logScope, 'The client\'s bookings were not read', { name: error instanceof Error ? error.name : typeof error });
        return null;
    }
}

// ------------------------------------------------------------------------------------------------ another salon

/**
 * «другой салон» (docs/assistant/WHATSAPP_ASSISTANT.md, «Смена салона»). The present salon and its open proposals stay until
 * another one is tapped, so a client who changes their mind goes on where they were. No model call and no salon's quota:
 * the database limits lists and searches per number. A salon is never bound from a typed text, one match included.
 */
type Choice = {
    deps: ChatDeps; channel: ChatChannel; contact: Contact; hash: string; sender: string; locale: ReportsLocale; until: string;
    persist: () => Promise<void>; stopChoosing: () => void;
};

const choiceText = ({ channel, locale }: Choice) => (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(locale, key, values);

const presentSalon = ({ deps, contact }: Choice) => (contact.biz_id ? deps.store.salon(contact.biz_id) : Promise.resolve(null));

/**
 * How to leave the choice. The word must never be one the inbox takes as a command («отмена», «cancel»): the list stays in
 * the chat, and typed after the conversation ended such a word would cancel a real booking.
 */
const stayHint = (choice: Choice, present: SalonRef | null) =>
    (present ? `\n\n${choiceText(choice)('choose.stayHint', { salon: present.name })}` : '');

async function findChoices({ deps, channel, contact, hash, sender }: Choice, query: string | null, withPresent = false) {
    // The client's own past salons: only through the one account proven to own the number; any doubt = the general list.
    let clientId: string | null = null;
    try {
        clientId = await deps.findOwner(sender);
    } catch {
        logWarn(channel.logScope, 'Account lookup for the salon list failed', channel.logSender(sender));
    }
    return deps.store.chooseSalons({ phoneHash: hash, clientId, excludeBizId: query === null && !withPresent ? contact.biz_id : null, query });
}

/** Too many lists and searches: the choice ends, the client goes on with the present salon. */
async function choiceLimited(choice: Choice, present: SalonRef | null): Promise<ChatResult> {
    const tr = choiceText(choice);
    choice.stopChoosing();
    await choice.persist();
    const stay = present ? `\n\n${tr('choose.stay', { salon: present.name })}` : '';
    return DONE([say(tr('choose.limited') + stay)], 'choice_limited');
}

/** The list of other salons; null when the database cannot give one yet. intro = said before it (a channel with `direct`). */
async function openChoice(choice: Choice, intro?: string): Promise<ChatResult | null> {
    const { contact, locale, channel } = choice;
    const tr = choiceText(choice);
    const found = await findChoices(choice, null);
    if (!found) return null;
    const present = await presentSalon(choice);
    if (found.limited) return choiceLimited(choice, present);
    if (found.salons.length === 0) {
        choice.stopChoosing();
        await choice.persist();
        if (!present && channel.direct) return DONE([say(channel.direct.text(locale, 'noBusinesses'))], 'choice_none');
        if (!present) return DONE([say(tr('choose.none'))], 'choice_none');
        return DONE([await withMenu(choice, present, `${tr('choose.none')}\n\n${tr('choose.stay', { salon: present.name })}`, false)], 'choice_none');
    }
    contact.choosing_until = choice.until;
    await choice.persist();
    const body = (intro ? `${intro}\n\n` : '') + tr('choose.body') + stayHint(choice, present);
    return DONE([{ type: 'choices', body, salons: found.salons, locale }], 'choice_list');
}

/**
 * /start of a client who has been here: where to book is asked again, the last salon first. Null = there is nothing to choose
 * from (the only salon, the list is limited or not read). Unlike the list of /book, a text typed under it is no salon name:
 * it goes on with the last salon, as before the tap.
 */
async function openStart(choice: Choice, present: SalonRef): Promise<ChatResult | null> {
    const { channel, locale } = choice;
    const found = channel.direct ? await findChoices(choice, null, true) : null;
    if (!channel.direct || !found || found.limited || !found.salons.some((salon) => salon.biz_id !== present.biz_id)) return null;
    choice.stopChoosing();
    await choice.persist();
    const last = found.salons.find((salon) => salon.biz_id === present.biz_id) ?? { biz_id: present.biz_id, name: present.name, address: null, past: false };
    const salons = [last, ...found.salons.filter((salon) => salon.biz_id !== present.biz_id)];
    return DONE([{ type: 'choices', body: channel.direct.text(locale, 'startChoice'), salons, last: present.biz_id, locale }], 'choice_start');
}

/** A bare yes or no, with whatever punctuation follows it («да!», «отмена)»): never a salon name. */
function bareWord(text: string): 'yes' | 'no' | null {
    const word = text.replace(/[\s.!?,;:…)]+$/, '');
    if (isCancelText(word)) return 'no';
    return isConfirmText(word) ? 'yes' : null;
}

/** A text while choosing: «нет» / «отмена» leaves the choice, «да» is no salon name, anything else is searched. */
async function chooseByText(choice: Choice, text: string): Promise<ChatResult> {
    const tr = choiceText(choice);
    const word = bareWord(text);
    const present = await presentSalon(choice);
    if (word === 'no') {
        choice.stopChoosing();
        await choice.persist();
        return DONE([present ? await withMenu(choice, present, tr('choose.stay', { salon: present.name })) : say(tr('choose.left'))], 'choice_left');
    }
    await choice.persist();
    const hint = stayHint(choice, present);
    if (word === 'yes') return DONE([say(tr('choose.body') + hint)], 'choice_prompt');
    const found = await findChoices(choice, text);
    if (found?.limited) return choiceLimited(choice, present);
    if (!found || found.salons.length === 0) return DONE([say(tr('choose.notFound') + hint)], 'choice_not_found');
    return DONE([{ type: 'choices', body: tr('choose.found') + hint, salons: found.salons, locale: choice.locale }], 'choice_found');
}

// ------------------------------------------------------------------------------------------------ booking by buttons

/** The steps of guided.ts for the sender and this salon; null when its page takes no bookings now. */
async function guidedFor({ deps, channel, hash, sender, locale }: Choice, salon: SalonRef, profileName: string | null, saved: SavedDraft[]): Promise<Guided | null> {
    if (!channel.direct) return null;
    const page = await deps.readSalonPage(salon.slug);
    if (!page || !page.bookable || page.branches.length === 0) return null;
    const account = await deps.findOwner(sender);
    return { ctx: await salonToolContext(deps, channel, { salon, page, hash, sender, locale, account, profileName, saved }), direct: channel.direct };
}

/** The text with the first buttons of the booking under it. They are a help: a failed read leaves the text alone. */
async function withMenu(choice: Choice, salon: SalonRef, body: string, others = true): Promise<ChatReply> {
    const { deps, channel, locale } = choice;
    if (!channel.direct) return say(body);
    try {
        const another = [
            ...(await deps.staff?.enabled(salon.biz_id) ? [{ title: channel.direct.text(locale, 'button.staff'), data: 'p:call' }] : []),
            { title: channel.direct.text(locale, 'button.other'), data: 'l:list' },
        ];
        const guided = await guidedFor(choice, salon, null, []);
        const rows = guided ? await menuRows(guided) : [];
        // Switched on before the business has a service with a master: «choose a service» would be a dead end.
        if (rows?.length === 0) return { type: 'buttons', body: channel.direct.text(locale, 'menu.empty', { salon: salon.name }), rows: others ? [another] : [], locale };
        if (!rows) return say(body);
        return { type: 'buttons', body, rows: [...rows, ...(others ? [another] : [])], locale };
    } catch (error) {
        logWarn(channel.logScope, 'The booking menu was not built', { bizId: salon.biz_id, name: error instanceof Error ? error.name : typeof error });
        return say(body);
    }
}

async function guidedTurn(choice: Choice, salon: SalonRef, press: { action: string; arg: string; profileName: string | null }): Promise<ChatResult> {
    const { deps, channel, hash, locale } = choice;
    const saved: SavedDraft[] = [];
    const guided = await guidedFor(choice, salon, press.profileName, saved);
    if (!guided) return DONE([say(channel.text(locale, 'unavailable', { link: `${deps.origin}/b/${salon.slug}` }))], 'salon_not_bookable');
    // One proposal at a time: the card of a time chosen before must not book a second visit.
    if (press.action === 't') await deps.store.cancelOpenDrafts(hash, salon.biz_id);
    const step = await guidedStep(guided, press.action, press.arg);
    if (!step) return DONE([await withMenu(choice, salon, channel.text(locale, 'staleButton'))], 'stale_button');
    if ('reply' in step) return DONE([step.reply], step.outcome);
    const [draft] = saved;
    if (!draft) return DONE([say(guided.direct.text(locale, 'menu.failed'))], 'guided_failed');
    // What was chosen, for a message typed after it («а можно на час позже?»).
    try {
        const turns: StoredTurn[] = [...await deps.store.history(hash, salon.biz_id),
            { role: 'user', content: `[${step.draft}]` }, { role: 'assistant', content: channel.text(locale, 'draft.hint') }];
        await deps.store.saveHistory(hash, salon.biz_id, recentTurns(turns));
    } catch {
        logWarn(channel.logScope, 'History was not saved', { bizId: salon.biz_id });
    }
    return DONE([draftReply(channel, draft.id, draft.summary, salon.name, locale)], step.outcome);
}

/** The last turns, beginning with the client's. */
function recentTurns(turns: StoredTurn[]): StoredTurn[] {
    const kept = turns.slice(-BOOKING_CHAT_LIMITS.maxHistoryMessages);
    while (kept.length > 0 && kept[0].role !== 'user') kept.shift();
    return kept;
}

// ------------------------------------------------------------------------------------------------ the model

const emptyOutcome = (model: string): LoopOutcome => ({
    stop: 'other', cutOff: false, maxTokens: false, textSent: false, toolRounds: 0, completedCalls: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, model,
});

type SavedDraft = { id: string; summary: DraftSummary };

/** What the tools may read and write for this sender in this salon; the drafts they save are added to `saved`. */
async function salonToolContext(deps: ChatDeps, channel: ChatChannel, params: {
    salon: SalonRef; page: PublicBusinessPageData; hash: string; sender: string; locale: ReportsLocale; account: string | null;
    profileName: string | null; saved: SavedDraft[];
}): Promise<ClientToolContext> {
    const { salon, page, hash, sender, locale, account, saved } = params;
    const tz = page.biz.tz || 'Asia/Bishkek';
    const now = (deps.now ?? Date.now)();
    const guest = channel.guest(sender, params.profileName);
    const admin = deps.admin as { from(table: 'bookings'): { select(columns: string): BookingQuery } };
    return {
        salon: page,
        branchHours: await deps.readHours(salon.biz_id, page.branches.map((branch) => branch.id)),
        closures: await deps.readClosures?.(page.branches.map((branch) => branch.id), salonToday(tz, now)),
        anon: deps.anon,
        // Free slots through the public slot RPC (anon may call it, as the booking page does before sign-in).
        db: deps.anon,
        admin: { rpc: async () => ({ data: null, error: { message: 'not used' } }) },
        userId: account ?? `${channel.id}-guest`,
        locale,
        today: salonToday(tz, now),
        tz,
        drafts: { count: 0 },
        onDraft: () => undefined,
        now: deps.now,
        messenger: {
            readBookings: async () => {
                const query = admin.from('bookings').select(MY_BOOKINGS_COLUMNS).eq('biz_id', salon.biz_id);
                let scoped = account ? query.eq('client_id', account) : channel.guestBookings(query, sender);
                if (!scoped) {
                    const ids = await deps.store.bookedIds(hash, salon.biz_id);
                    if (ids.length === 0) return { data: [], error: null };
                    scoped = query.in('id', ids).is('client_id', null);
                }
                return scoped.in('status', ['hold', 'confirmed']).gte('start_at', new Date(now).toISOString())
                    .order('start_at', { ascending: true }).limit(CLIENT_ASSISTANT_LIMITS.maxMyBookings);
            },
            bookingLink: (id) => (account ? `${deps.origin}/booking/${id}` : null),
            saveDraft: async (payload, summary) => {
                try {
                    const created = await deps.store.createDraft({
                        bizId: salon.biz_id, phoneHash: hash, clientId: account, payload,
                        summary: { ...summary, client: { name: account ? null : guest.name, new: !account } },
                        contact: account || !guest.phone ? null : { phone: guest.phone, name: guest.name, secret: randomBytes(32).toString('hex') },
                    });
                    saved.push({ id: created.id, summary });
                    return created;
                } catch (error) {
                    logError(channel.logScope, 'Draft was not saved', { code: error instanceof Error ? error.message : 'unknown' });
                    return null;
                }
            },
        },
    };
}

type Turn = { salon: SalonRef; hash: string; sender: string; text: string; locale: ReportsLocale; profileName: string | null; salonLink: string };

async function modelTurn(deps: ChatDeps, channel: ChatChannel, turn: Turn): Promise<ChatResult> {
    const { salon, hash, sender, locale } = turn;
    const tr = (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(locale, key, values);
    const unavailable = (outcome: string) => DONE([say(tr('unavailable', { link: turn.salonLink }))], outcome);
    if (!deps.modelEnabled()) return unavailable('model_disabled');

    const page = await deps.readSalonPage(salon.slug);
    if (!page || !page.bookable || page.branches.length === 0) return unavailable('salon_not_bookable');

    const reserve = await deps.store.reserve(salon.biz_id, hash);
    if (reserve.kind === 'unavailable') return { replies: [], status: 'retry', outcome: 'reserve_unavailable', retryAfter: 60 };
    if (reserve.kind === 'refused') {
        switch (reserve.reason) {
            case 'client_busy': return { replies: [], status: 'retry', outcome: 'client_busy', retryAfter: 30 };
            case 'salon_busy': return DONE([say(tr('salonBusy'))], 'salon_busy');
            case 'client_month': return DONE([say(tr('monthLimit', { link: turn.salonLink }))], 'client_month');
            case 'client_day': return DONE([say(tr('dayLimit', { link: turn.salonLink }))], 'client_day');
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
    const drafts: SavedDraft[] = [];
    let offered: ChatButton[][] = [];
    let bookingsRead = false;
    const tz = page.biz.tz || 'Asia/Bishkek';
    const message = turn.text.slice(0, BOOKING_CHAT_LIMITS.maxMessageChars);
    try {
        const account = await deps.findOwner(sender);
        history = (await deps.store.history(hash, salon.biz_id)).slice(-BOOKING_CHAT_LIMITS.maxHistoryMessages);
        const bounded = boundedClientConversation([...history, { role: 'user', content: message }]);
        if (!bounded.ok) throw new Error('conversation_invalid');
        conversation = bounded.messages;
        toolContext = await salonToolContext(deps, channel, { salon, page, hash, sender, locale, account, profileName: turn.profileName, saved: drafts });
    } catch (error) {
        await settle('failed', 'setup_failed', emptyOutcome(deps.model));
        logError(channel.logScope, 'Model turn setup failed', { bizId: salon.biz_id, name: error instanceof Error ? error.name : typeof error });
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
            context: `${clientAssistantContextMessage({ today: toolContext.today, tz, salonName: page.biz.name ?? null, locale, conversation })}\n${channel.note}`,
            executeTool: async (name, input) => {
                const result = await executeClientTool(toolContext, name, input);
                if (channel.direct && name === 'find_free_slots' && !result.isError) offered = slotRows({ ctx: toolContext, direct: channel.direct }, input, result.content);
                if (name === 'my_bookings' && !result.isError) bookingsRead = true;
                return result;
            },
            tools: CLIENT_ASSISTANT_TOOLS,
            system: CLIENT_ASSISTANT_SYSTEM_PROMPT,
            boundMessage: CLIENT_ASSISTANT_BOUND_MESSAGE,
            finishText: tidyAnswer,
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
            logError(channel.logScope, 'Anthropic credits exhausted', { bizId: salon.biz_id });
            await settle('failed', 'provider_credit_exhausted', spent);
            return unavailable('provider_credit_exhausted');
        }
        counted = questionCounts(spent, false);
        logWarn(channel.logScope, 'Model turn failed', { bizId: salon.biz_id, counted, ...channel.logSender(sender) });
        await settle(counted ? 'answered' : 'failed', counted ? 'bounded' : 'model_failed', spent);
        if (counted) note('server.clientAssistant.stream.tooBroad');
        else if (drafts.length === 0) return DONE([say(clientAssistantText(locale, 'server.clientAssistant.stream.failed'))], 'model_failed');
    }

    const answer = channel.answerText(chunks.join(''));
    if (counted && answer) {
        const saved = recentTurns([
            ...history,
            { role: 'user' as const, content: message },
            { role: 'assistant' as const, content: answer.slice(0, BOOKING_CHAT_LIMITS.maxHistoryChars) },
        ]);
        try {
            await deps.store.saveHistory(hash, salon.biz_id, saved);
        } catch {
            logWarn(channel.logScope, 'History was not saved', { bizId: salon.biz_id });
        }
    }
    const replies: ChatReply[] = [];
    if (answer && bookingsRead && offered.length === 0 && drafts.length === 0) offered = (await changeableBookings(deps, channel, { sender, hash }, salon.biz_id, locale))?.rows ?? [];
    if (answer) replies.push(offered.length > 0 && drafts.length === 0 ? { type: 'buttons', body: answer, rows: offered, locale } : say(answer));
    for (const draft of drafts.slice(0, 3)) replies.push(draftReply(channel, draft.id, draft.summary, salon.name, locale));
    return DONE(replies, drafts.length ? 'answered_with_draft' : 'answered');
}

// ------------------------------------------------------------------------------------------------ the buttons

type DraftScope = { draftId: string; hash: string; sender: string; locale: ReportsLocale };

/**
 * The number a guest, or an account without one, shared with the messenger's own button: it completes the booking whose
 * «Записаться» asked for it. The webhook passes only the sender's own number; it goes to the business with the booking (and to
 * the empty profile of the account) and never looks for an account.
 */
async function sharedContact(deps: ChatDeps, channel: ChatChannel, direct: NonNullable<ChatChannel['direct']>,
    scope: { phone: string | null; messageId: string; profileName: string | null; hash: string; sender: string; locale: ReportsLocale }): Promise<ChatResult> {
    const { locale, hash, sender } = scope;
    if (!scope.phone) return DONE([{ type: 'ask_contact', body: direct.text(locale, 'contact.foreign'), locale }], 'contact_foreign');
    const shared = await deps.store.shareContact(hash, {
        phone: scope.phone, name: channel.guest(sender, scope.profileName).name, secret: randomBytes(32).toString('hex'),
    }, scope.messageId);
    switch (shared.outcome) {
        case 'attached': return confirmDraft(deps, channel, { draftId: shared.draftId, hash, sender, locale });
        case 'expired': return DONE([say(channel.text(locale, 'draftExpired'))], 'draft_expired');
        case 'none': return DONE([say(direct.text(locale, 'contact.notNeeded'))], 'contact_not_needed');
    }
}

/** Limits the salon's page keeps too: a link to it would not help, their own words say why and what to do. */
const SAME_ON_THE_PAGE: ReadonlySet<unknown> = new Set<BookingLimitErrorCode>([
    'client_business_limit', 'client_daily_limit', 'guest_phone_business_limit', 'guest_phone_daily_limit', 'guest_business_daily_limit', 'booking_too_far_ahead',
]);

async function confirmDraft(deps: ChatDeps, channel: ChatChannel, scope: DraftScope): Promise<ChatResult> {
    const { sender, locale } = scope;
    const tr = (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(locale, key, values);
    const claim = await deps.store.claimDraft(scope.draftId, scope.hash);
    switch (claim.outcome) {
        case 'not_found': case 'cancelled': return DONE([say(tr('staleButton'))], `draft_${claim.outcome}`);
        case 'expired': return DONE([say(tr('draftExpired'))], 'draft_expired');
        case 'busy': return DONE([say(clientAssistantText(locale, 'server.clientAssistant.draft.busy'))], 'draft_busy');
        case 'confirmed': return DONE([say(tr('alreadyBooked'))], 'draft_already_confirmed');
        case 'disabled': return DONE([say(tr('codeUnknown'))], 'disabled');
        case 'contact_required': return askContact(deps, channel, scope, claim);
        case 'claimed': break;
    }
    const release = () => deps.store.finishDraft(scope.draftId, scope.hash, null);
    const salon = await deps.store.salon(claim.bizId);
    if (!salon) {
        await release();
        return DONE([say(tr('codeUnknown'))], 'salon_off');
    }
    const link = `${deps.origin}/b/${salon.slug}`;
    const input = isClientPayload(claim.payload) ? quickHoldInputOf(claim.bizId, claim.payload) : null;
    if (!input) {
        await release();
        return DONE([say(tr('bookingFailed', { link }))], 'draft_invalid');
    }

    let result: BookResult;
    if (claim.clientId) {
        // The number must still belong to the account the draft was proposed for.
        const owner = await deps.findOwner(sender);
        if (owner !== claim.clientId) {
            await release();
            return DONE([say(tr('bookingFailed', { link }))], 'owner_changed');
        }
        await deps.rememberLocale?.(claim.clientId, locale);
        // A server-built request: no funnel session header, so booking_success is not recorded twice.
        result = await deps.bookSignedIn(new Request(`${deps.origin}/api/quick-hold`, { method: 'POST' }),
            { actorId: claim.clientId, identity: { requestId: scope.draftId } }, claim.contact ? { ...input, client_phone: claim.contact.phone } : input);
    } else {
        if (!claim.contact) {
            await release();
            return DONE([say(tr('bookingFailed', { link }))], 'contact_missing');
        }
        // Linked to an account since the proposal, whichever way the guest got here (the shared number, or the button again after
        // a failed try): propose again for the account. Not on a repeat of an attempt that may have booked already.
        if (channel.direct && !claim.retry) {
            let linked: boolean;
            try {
                linked = !!await deps.findOwner(sender);
            } catch (error) {
                await release();
                throw error;
            }
            if (linked) {
                await release();
                await deps.store.cancelDraft(scope.draftId, scope.hash);
                return DONE([say(channel.direct.text(locale, 'contact.linked'))], 'account_linked');
            }
        }
        const serviceId = input.service_id ?? input.services?.[0]?.service_id;
        if (!serviceId) {
            await release();
            return DONE([say(tr('bookingFailed', { link }))], 'draft_invalid');
        }
        result = await deps.bookGuest({ requestId: scope.draftId, guestSecret: claim.contact.secret }, {
            biz_id: input.biz_id, branch_id: input.branch_id ?? '', staff_id: input.staff_id, start_at: input.start_at,
            ...(input.any_staff ? { any_staff: true } : {}), service_id: serviceId, ...(input.services ? { services: input.services } : {}),
            client_name: input.visitor_name ?? claim.contact.name, client_phone: claim.contact.phone, client_locale: locale,
        });
    }

    if (result instanceof Response) {
        if (result.status === 503) {
            // A command that certainly rolled back releases the draft; an unknown outcome keeps it claimed, and the next
            // «Записаться» repeats the same request (the draft id is the idempotency key).
            if (isFinalBookingFailure(result)) await release();
            return DONE([say(tr('bookingRetry'))], 'booking_unavailable');
        }
        await release();
        const body = await result.clone().json().catch(() => null) as { error?: string; message?: string } | null;
        if (result.status === 409 && body?.error === 'booking_slot_unavailable') return DONE([say(tr('slotTaken'))], 'slot_taken');
        if (body?.message && SAME_ON_THE_PAGE.has(body.error)) return DONE([say(translateServerMessage(body.message, locale))], 'booking_limit');
        return DONE([say(tr('bookingFailed', { link }))], `booking_${result.status}`);
    }

    await deps.store.finishDraft(scope.draftId, scope.hash, result.bookingId);
    return DONE([say(await bookedText(deps, channel, {
        salon, payload: claim.payload as ClientPayload & { end_at?: string }, bookingId: result.bookingId, staffId: result.staffId, signedIn: !!claim.clientId, locale,
    }))], 'booked');
}

/**
 * «Записаться» with nobody to call: a guest, or an account whose profile has no number (its own draft waits for it). A guest's
 * account linked since the proposal books as itself: propose again.
 */
async function askContact(deps: ChatDeps, channel: ChatChannel, scope: DraftScope, waiting: { bizId: string; clientId: string | null }): Promise<ChatResult> {
    const { direct } = channel;
    const { locale } = scope;
    if (!direct) return DONE([say(channel.text(locale, 'staleButton'))], 'contact_required');
    const salon = await deps.store.salon(waiting.bizId);
    if (!salon) return DONE([say(channel.text(locale, 'codeUnknown'))], 'salon_off');
    const owner = await deps.findOwner(scope.sender);
    if (waiting.clientId) {
        return owner === waiting.clientId
            ? DONE([{ type: 'ask_contact', body: direct.text(locale, 'contact.askAccount'), locale }], 'contact_required')
            : DONE([say(channel.text(locale, 'bookingFailed', { link: `${deps.origin}/b/${salon.slug}` }))], 'owner_changed');
    }
    if (owner) {
        await deps.store.cancelDraft(scope.draftId, scope.hash);
        return DONE([say(direct.text(locale, 'contact.linked'))], 'account_linked');
    }
    return DONE([{ type: 'ask_contact', body: direct.text(locale, 'contact.ask'), locale }], 'contact_required');
}

async function bookedText(deps: ChatDeps, channel: ChatChannel, params: { salon: SalonRef; payload: ClientPayload & { end_at?: string }; bookingId: string; staffId?: string; signedIn: boolean; locale: ReportsLocale }): Promise<string> {
    const tr = (key: ChatTextKey, values?: Record<string, string | number>) => channel.text(params.locale, key, values);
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
    // Nobody was chosen: who takes the client is settled only now.
    const master = params.payload.any_staff ? page?.staff.find((person) => person.id === params.staffId)?.full_name?.trim() : null;
    return [
        tr('booked', { salon: params.salon.name, when: visitWhen(params.payload.start_at, endAt, tz, params.locale) }),
        master ? tr('draft.staff', { name: master }) : null,
        address ? tr('address', { address }) : null,
        params.signedIn
            ? tr('manageLink', { link: `${deps.origin}/booking/${params.bookingId}` })
            : phone ? tr('manageCall', { phone }) : tr('manageSalon'),
    ].filter(Boolean).join('\n');
}

async function cancelDraft(deps: ChatDeps, channel: ChatChannel, scope: DraftScope): Promise<ChatResult> {
    const tr = (key: ChatTextKey) => channel.text(scope.locale, key);
    const outcome = await deps.store.cancelDraft(scope.draftId, scope.hash);
    switch (outcome) {
        case 'cancelled': case 'expired': return DONE([say(tr('draftCancelled'))], `draft_${outcome}`);
        case 'confirmed': return DONE([say(tr('alreadyBooked'))], 'draft_already_confirmed');
        case 'busy': return DONE([say(clientAssistantText(scope.locale, 'server.clientAssistant.draft.busy'))], 'draft_busy');
        default: return DONE([say(tr('staleButton'))], 'draft_not_found');
    }
}
