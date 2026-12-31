'use client';

import { STAFF_CHAT_LIMITS } from '@shared-client/clientChat';
import { normalizePhoneE164 } from '@shared-client/validation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { staffTalkForBot, useStaffChat } from './useStaffChat';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { ChatText } from '@/components/ChatText';
import { VoiceButton, withVoice } from '@/components/VoiceButton';
import { StaffChatMessages } from '@/components/clientChat/StaffChatMessages';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import Link from '@/components/ui/IntentLink';
import { PhoneField } from '@/components/ui/PhoneField';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { DraftSummary } from '@/lib/assistant/assistantBookingEngine';
import { parseSseFrames, spreadSlots, type BookingsEvent, type SlotsEvent } from '@/lib/assistant/assistantSse';
import { CLIENT_ASSISTANT_LIMITS } from '@/lib/assistant/clientAssistantConfig';
import {
    CHAT_GUEST_HEADER, GUEST_VIEWER, keepGuestToken, readGuestToken, saveGuestResume, takeGuestResume,
} from '@/lib/assistant/guestChat';
import { clearHomeChatHandoff, peekHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';
import type { PlaceChatEntry } from '@/lib/assistant/placeChatEntry';
import { FUNNEL_SESSION_HEADER, getSessionId } from '@/lib/funnelEvents';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/**
 * «Записаться в чате» on the salon page (docs/assistant/ASSISTANT.md §v3). Shown only when the salon turned it on and has
 * messages left. The page knows that with its other data, so the block is there from the beginning and nothing below it
 * moves (B-128); GET /api/public/salons/[slug]/assistant then says who is looking and corrects what has changed since.
 * With neither of them it renders nothing, so the page is exactly what it was without the chat. The chat only prepares a
 * booking: the client's «Записаться» on a card books it, through the salon page's own booking command on the server.
 */

type Translate = (key: string, fallback?: string) => string;
type DraftStatus = 'proposed' | 'confirming' | 'confirmed' | 'slot_taken' | 'expired' | 'cancelled' | 'error';

/** A draft another request is booking (409 client_assistant_draft_busy): asked again this many times, this far apart. */
const DRAFT_BUSY_RETRIES = 3;
const DRAFT_BUSY_RETRY_MS = 1500;
export type ClientDraftCard = { id: string; expires_at: string; summary: DraftSummary; status: DraftStatus; bookingId?: string | null; error?: string | null;
    /** The account has no number for the business to call: the card asks for it (400 client_phone_required). */
    askPhone?: boolean };
type ChatMessage = { role: 'user' | 'assistant'; content: string; drafts?: ClientDraftCard[]; slots?: SlotsEvent; bookings?: BookingsEvent };
/** Time buttons under the last answer. */
const MAX_SLOT_BUTTONS = 6;
type Failure = { message: string; question: string; unavailable: boolean; signIn?: boolean };

const CHIPS = ['clientChat.chip.evening', 'clientChat.chip.price', 'clientChat.chip.mine', 'clientChat.chip.tomorrow'] as const;
const TOOL_KEYS: Record<string, string> = {
    get_salon_info: 'clientChat.tool.info',
    list_services: 'clientChat.tool.services',
    list_masters: 'clientChat.tool.masters',
    find_free_slots: 'clientChat.tool.slots',
    my_bookings: 'clientChat.tool.mine',
    propose_booking: 'clientChat.tool.propose',
};

const fill = (text: string, values: Record<string, string | number>) =>
    text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));

/** «Стрижка · Азамат · чт, 18 дек., 14:00–15:00 · 800 сом» in the salon's time zone. */
export function formatClientDraft(summary: DraftSummary, locale: string, t: Translate): string {
    const tz = summary.tz || 'Asia/Bishkek';
    let when = '';
    try {
        const day = formatLocalizedDate(new Date(summary.start_at), locale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
        const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
        when = `${day}, ${time(summary.start_at)}–${time(summary.end_at)}`;
    } catch {
        when = summary.start_at.slice(0, 16).replace('T', ' ');
    }
    const som = t('clientChat.draft.som');
    const price = summary.price_to > summary.price_from
        ? `${summary.price_from}–${summary.price_to} ${som}`
        : summary.price_from > 0 ? `${summary.price_from} ${som}` : '';
    return [summary.visitor_name ? fill(t('clientChat.draft.for'), { name: summary.visitor_name }) : '', summary.services.map((service) => service.name).join(' + '), summary.staff_name ?? '', summary.multi_branch ? summary.branch_name ?? '' : '', when, price]
        .filter(Boolean).join(' · ');
}

/** «пн, 21 дек., 10:00» in the business's time zone: the label of a time button and the words it sends. */
function formatSlot(start: string, tz: string, locale: string): string {
    try {
        const date = new Date(start);
        const day = formatLocalizedDate(date, locale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
        return `${day}, ${new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)}`;
    } catch {
        return start.slice(0, 16).replace('T', ' ');
    }
}

/** Only a wa.me link with the prefilled text is followed (never an arbitrary URL from the response). */
export function isWhatsAppUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https:\/\/wa\.me\/[1-9]\d{7,14}\?text=[^\s"'<>]{1,600}$/.test(value);
}

/** Only the bot link with a business code and a language (docs/assistant/TELEGRAM_ASSISTANT.md). */
export function isTelegramUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}\?start=kb1_[a-z2-9]{6}_(?:ru|ky|en)$/.test(value);
}

const STORAGE_PREFIX = 'kezek.clientChat.';

/** One person's history of one salon: the viewer key (a hash of the user id from the status GET) and the slug. */
function storageKey(viewer: string, slug: string) {
    return `${STORAGE_PREFIX}${viewer}.${slug}`;
}

/** Removes the chat history of everyone but this viewer (all of it when nobody is signed in): a shared browser. */
export function purgeOtherChatHistory(viewer: string | null) {
    try {
        const own = viewer ? `${STORAGE_PREFIX}${viewer}.` : null;
        const stale: string[] = [];
        for (let i = 0; i < window.sessionStorage.length; i++) {
            const key = window.sessionStorage.key(i);
            if (key?.startsWith(STORAGE_PREFIX) && (!own || !key.startsWith(own))) stale.push(key);
        }
        stale.forEach((key) => window.sessionStorage.removeItem(key));
    } catch {
        // Storage blocked: nothing was stored either.
    }
}

function readHistory(viewer: string, slug: string): ChatMessage[] {
    try {
        const raw = window.sessionStorage.getItem(storageKey(viewer, slug));
        const parsed = raw ? (JSON.parse(raw) as unknown) : null;
        return Array.isArray(parsed) ? (parsed as ChatMessage[]).slice(-40) : [];
    } catch {
        return [];
    }
}

/** Only text goes back to the server: draft cards stay on the page. */
const textOnly = (list: ChatMessage[]) => list.filter((message) => message.content.trim())
    .map(({ role, content }) => ({ role, content: content.trim().slice(0, CLIENT_ASSISTANT_LIMITS.maxHistoryChars) }));

function DraftCard({ draft, locale, t, signIn, onConfirm, onChange }: {
    draft: ClientDraftCard; locale: string; t: Translate;
    /** A visitor without an account: the button signs in, and the card is there again afterwards. */
    signIn: { href: string; onClick: () => void } | null; onConfirm: (phone?: string) => void; onChange: () => void;
}) {
    const [now, setNow] = useState(() => Date.now());
    const [phone, setPhone] = useState('');
    const [phoneError, setPhoneError] = useState<string | null>(null);
    const phoneInput = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (draft.status !== 'proposed') return undefined;
        const timer = window.setInterval(() => setNow(Date.now()), 15_000);
        return () => window.clearInterval(timer);
    }, [draft.status]);
    const expired = draft.status === 'expired' || (draft.status === 'proposed' && Date.parse(draft.expires_at) <= now);
    const note = expired ? t('clientChat.draft.expired')
        : draft.status === 'slot_taken' ? t('clientChat.draft.slotTaken')
            : draft.status === 'cancelled' ? t('clientChat.draft.cancelled')
                : draft.status === 'error' ? (draft.error || t('clientChat.draft.error')) : null;
    const confirm = () => {
        if (!draft.askPhone) return onConfirm();
        const typed = normalizePhoneE164(phone);
        if (typed) return onConfirm(typed);
        setPhoneError(t(phone.trim() ? 'booking.guest.phoneInvalid' : 'booking.error.clientPhoneRequired'));
        phoneInput.current?.focus();
    };
    return (
        <div className="mt-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-3" data-testid="client-chat-draft">
            <p className="kz-type-caption text-[var(--text-muted)]">{t('clientChat.draft.title')}</p>
            <p className="type-label mt-1 text-[var(--text-primary)]" data-testid="client-chat-draft-summary">{formatClientDraft(draft.summary, locale, t)}</p>
            {draft.status === 'confirmed' ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="type-label text-[var(--status-success-text,var(--text-primary))]" data-testid="client-chat-draft-booked">{t('clientChat.draft.booked')}</span>
                    {draft.bookingId ? (
                        <Link href={`/booking/${draft.bookingId}`} className={buttonStyles({ variant: 'outline', size: 'sm' })} data-testid="client-chat-draft-link">
                            {t('clientChat.draft.open')}
                        </Link>
                    ) : null}
                </div>
            ) : note ? (
                <p className="kz-type-caption mt-2 text-[var(--text-secondary)]" role="status">{note}</p>
            ) : null}
            {draft.askPhone && !signIn && ((draft.status === 'proposed' && !expired) || draft.status === 'confirming' || draft.status === 'error') ? (
                <div className="mt-3">
                    <PhoneField
                        ref={phoneInput}
                        label={t('booking.review.phone')}
                        value={phone}
                        onChange={(value) => { setPhone(value); setPhoneError(null); }}
                        error={phoneError ?? undefined}
                        helperText={t('booking.review.phoneHint')}
                        disabled={draft.status === 'confirming'}
                        autoFocus
                        data-testid="client-chat-draft-phone"
                    />
                </div>
            ) : null}
            {(draft.status === 'proposed' && !expired) || draft.status === 'confirming' || draft.status === 'error' ? (
                <div className="mt-3 flex flex-wrap gap-2">
                    {signIn ? (
                        <Link href={signIn.href} onClick={signIn.onClick} className={buttonStyles({ size: 'sm' })} data-testid="client-chat-draft-sign-in">
                            {t('clientChat.draft.signInBook')}
                        </Link>
                    ) : <Button size="sm" onClick={confirm} isLoading={draft.status === 'confirming'} disabled={draft.status === 'confirming'} data-testid="client-chat-draft-book">
                        {draft.status === 'confirming' ? t('clientChat.draft.booking') : t('clientChat.draft.book')}
                    </Button>}
                    <Button size="sm" variant="ghost" onClick={onChange} disabled={draft.status === 'confirming'} data-testid="client-chat-draft-change">
                        {t('clientChat.draft.change')}
                    </Button>
                </div>
            ) : null}
        </div>
    );
}

export function ClientBookingChat({ slug, signedIn, known = null }: {
    slug: string; signedIn: boolean;
    /** What the page knew about the block when it was drawn. */
    known?: PlaceChatEntry | null;
}) {
    const { t, locale } = useLanguage();
    /** The server's word of now; until it comes, and when it does not, the page goes by what it knew. */
    const [answer, setAnswer] = useState<{ chat: boolean; whatsapp: unknown; telegram: unknown } | null>(null);
    /** The question has ended, with an answer or without: who is looking is as clear as it will be. */
    const [asked, setAsked] = useState(false);
    const guestsWrite = known?.guests === true;
    const told = answer ?? (known && { chat: known.chat, whatsapp: known.whatsapp?.[locale], telegram: known.telegram?.[locale] });
    const enabled = told?.chat === true;
    /** «Записаться через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md): the salon's wa.me link, or null. */
    const whatsappUrl = isWhatsAppUrl(told?.whatsapp) ? told.whatsapp : null;
    /** «Записаться через Telegram» (docs/assistant/TELEGRAM_ASSISTANT.md): the bot link of this business, or null. */
    const telegramUrl = isTelegramUrl(told?.telegram) ? told.telegram : null;
    const [viewer, setViewer] = useState<string | null>(null);
    /** The key of a visitor without an account; null when guests sign in first. */
    const [guestToken, setGuestToken] = useState<string | null>(null);
    const visitor = !signedIn && !viewer;
    const guest = visitor && guestToken !== null;
    /** Whose history this is: the signed-in client's, the guest's, or nobody's (no chat before signing in). */
    const chatViewer = viewer ?? (guest ? GUEST_VIEWER : null);
    /** A message may go: before that the history of this person is not there yet, and a guest has no key. */
    const ready = chatViewer !== null || (asked && signedIn);
    /** Back from signing in with a card waiting. */
    const [resumed, setResumed] = useState(false);
    const [open, setOpen] = useState(false);
    /** «Позвать сотрудника» (§v7): may a person be called here, and is one already talking to this client. */
    const [staffChat, setStaffChat] = useState<{ enabled: boolean; open: boolean }>({ enabled: false, open: false });
    const [calling, setCalling] = useState(false);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState('');
    const [voiceNote, setVoiceNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [failure, setFailure] = useState<Failure | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const endRef = useRef<HTMLDivElement | null>(null);
    const entryRef = useRef<HTMLDivElement | null>(null);
    /** What the visitor wrote on the home page before choosing this business (§v6); a guest signs in first. */
    const [handoff, setHandoff] = useState<string | null>(null);
    const base = `/api/public/salons/${encodeURIComponent(slug)}/assistant`;

    useEffect(() => {
        let cancelled = false;
        // Nobody said who is looking (no answer, or the server could not read it): nothing is forgotten, and a guest goes on with the key of this tab.
        const goOn = () => { if (guestsWrite) setGuestToken((kept) => kept ?? readGuestToken()); };
        void (async () => {
            try {
                // The page language goes in a header: the cookie is written after this effect on the first visit.
                const response = await fetch(base, { cache: 'no-store', headers: { 'x-kezek-locale': locale } });
                const json = (response.ok ? await response.json().catch(() => null) : null) as { enabled?: boolean | null; viewer?: string | null; guest_token?: string | null; whatsapp_url?: string | null; telegram_url?: string | null; staff_chat?: { enabled?: boolean; open?: boolean } | null } | null;
                if (cancelled) return;
                const current = typeof json?.viewer === 'string' && /^[0-9a-f]{8,64}$/.test(json.viewer) ? json.viewer : null;
                // Not a word about the chat (null): the server could not read it, and the page stays with what it knew.
                const read = typeof json?.enabled === 'boolean';
                // A signed-in person whom the answer does not name was not recognised just now; that is not somebody else.
                if (current || (read && !signedIn)) {
                    const token = current ? null : keepGuestToken(json?.guest_token);
                    purgeOtherChatHistory(current ?? (token ? GUEST_VIEWER : null));
                    setViewer(current);
                    setGuestToken((kept) => token && (kept ?? token));
                } else goOn();
                if (read) setAnswer({ chat: json?.enabled === true, whatsapp: json?.whatsapp_url, telegram: json?.telegram_url });
                // Not a word about a talk with a person, or one about nobody: an open talk goes on. Only a chat that is switched off ends it.
                if (json?.staff_chat ? current || !signedIn : json?.enabled === false) {
                    const people = { enabled: json?.staff_chat?.enabled === true, open: Boolean(current) && json?.staff_chat?.open === true };
                    setStaffChat(people);
                    // «Вам ответили в чате»: the link of the notice opens the conversation.
                    if (current && people.enabled && new URLSearchParams(window.location.search).get('chat') === 'staff') setOpen(true);
                }
            } catch {
                // No connection: the page is unchanged.
                if (!cancelled) goOn();
            } finally {
                if (!cancelled) setAsked(true);
            }
        })();
        return () => { cancelled = true; };
        // locale: the messenger links carry the page language, so a switch needs new links.
    }, [base, guestsWrite, locale, signedIn]);

    useEffect(() => {
        if (open) setMessages(chatViewer ? readHistory(chatViewer, slug) : []);
    }, [chatViewer, open, slug]);

    useEffect(() => {
        if (!open) return;
        if (chatViewer) {
            try {
                window.sessionStorage.setItem(storageKey(chatViewer, slug), JSON.stringify(messages.slice(-40)));
            } catch {
                // Storage full or blocked: the chat works without it.
            }
        }
        endRef.current?.scrollIntoView?.({ block: 'end' });
        // busy: the time buttons appear under the answer when it is complete.
    }, [busy, chatViewer, messages, open, slug]);

    /** The draft_busy pauses still waiting: cleared when the chat goes away, so no timer outlives the page. */
    const waitsRef = useRef(new Set<ReturnType<typeof setTimeout>>());
    useEffect(() => {
        const waits = waitsRef.current;
        return () => {
            abortRef.current?.abort();
            waits.forEach(clearTimeout);
            waits.clear();
        };
    }, []);

    const staff = useStaffChat({ base, active: open && Boolean(viewer) && (staffChat.enabled || staffChat.open), locale, failedText: t('clientChat.staff.failed') });
    const staffThread = staff.thread;
    const staffCount = staffThread?.messages.length ?? 0;
    // The question about the call and its refusal open below the last answer.
    useEffect(() => { if (calling) endRef.current?.scrollIntoView?.({ block: 'end' }); }, [calling, staff.error]);
    useEffect(() => { if (staffCount) endRef.current?.scrollIntoView?.({ block: 'end' }); }, [staffCount]);

    const send = useCallback(async (raw: string) => {
        const text = raw.trim().slice(0, CLIENT_ASSISTANT_LIMITS.maxMessageChars);
        if (!text || busy || !ready) return;
        const history = messages;
        setFailure(null);
        setBusy(true);
        setStatus(t('clientChat.thinking'));
        const sent: ChatMessage[] = [...history, { role: 'user', content: text }];
        setMessages([...sent, { role: 'assistant', content: '' }]);
        setInput('');
        const controller = new AbortController();
        abortRef.current = controller;
        let answer = '';
        let drafts: ClientDraftCard[] = [];
        let slots = null as SlotsEvent | null;
        let bookings = null as BookingsEvent | null;
        const current = (): ChatMessage => ({
            role: 'assistant', content: answer, ...(drafts.length ? { drafts } : {}),
            // A prepared booking answers the question of time: no buttons next to its card.
            ...(slots?.starts.length && !drafts.length ? { slots } : {}),
            // Their own bookings matter when the answer is about them, not about a new time.
            ...(bookings && !slots?.starts.length && !drafts.length ? { bookings } : {}),
        });
        let failed: { message: string; unavailable: boolean; signIn?: boolean } | null = null;
        try {
            const response = await fetch(`${base}/chat`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(guest && guestToken ? { [CHAT_GUEST_HEADER]: guestToken } : {}) },
                body: JSON.stringify({ messages: textOnly(sent).slice(-(CLIENT_ASSISTANT_LIMITS.maxHistoryMessages + 1)), locale, ...(staffChat.enabled ? { staff_button: true } : {}) }),
                signal: controller.signal,
            });
            if (!response.ok || !response.body) {
                const json = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
                const monthLimit = response.status === 429 && json?.error === 'client_assistant_month_limit';
                const unavailable = monthLimit || (response.status === 503 && json?.error === 'client_assistant_unavailable');
                failed = {
                    message: monthLimit ? t('clientChat.error.monthLimit')
                        : unavailable ? t('clientChat.error.unavailable') : json?.message || t('clientChat.error.generic'),
                    unavailable,
                    // 401: the session is over, or guests may not write here any more. The same words go on after signing in.
                    signIn: json?.error === 'client_assistant_guest_limit' || response.status === 401,
                };
            } else {
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                let finished = false;
                for (;;) {
                    const { value, done } = await reader.read();
                    buffer += done ? decoder.decode() + '\n\n' : decoder.decode(value, { stream: true });
                    const parsed = parseSseFrames(buffer);
                    buffer = parsed.rest;
                    for (const frame of parsed.frames) {
                        if (frame.event === 'delta') {
                            answer += frame.data.text;
                            setStatus(null);
                            setMessages([...sent, current()]);
                        } else if (frame.event === 'draft') {
                            drafts = [...drafts, { id: frame.data.draft_id, expires_at: frame.data.expires_at, summary: frame.data.summary, status: 'proposed' }];
                            setMessages([...sent, current()]);
                        } else if (frame.event === 'bookings') {
                            bookings = frame.data;
                        } else if (frame.event === 'slots') {
                            slots = { tz: frame.data.tz, starts: [...(slots?.starts ?? []), ...frame.data.starts] };
                        } else if (frame.event === 'tool') {
                            setStatus(t(TOOL_KEYS[frame.data.name] ?? 'clientChat.thinking'));
                        } else if (frame.event === 'done') {
                            finished = true;
                        } else if (frame.event === 'error') {
                            finished = true;
                            const unavailable = frame.data.code === 'client_assistant_unavailable';
                            failed = { message: frame.data.message || t('clientChat.error.generic'), unavailable };
                        }
                    }
                    if (done) break;
                }
                if (!finished) failed = { message: t('clientChat.error.interrupted'), unavailable: false };
            }
        } catch {
            if (controller.signal.aborted) {
                setMessages(answer || drafts.length ? [...sent, current()] : history);
                return;
            }
            failed = { message: t('clientChat.error.generic'), unavailable: false };
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setBusy(false);
            setStatus(null);
        }
        if (failed) {
            const kept = answer || drafts.length > 0;
            setMessages(kept ? [...sent, current()] : history);
            setFailure({ ...failed, question: kept ? '' : text });
        }
    }, [base, busy, guest, guestToken, locale, messages, ready, staffChat.enabled, t]);

    // Signed in from the chat: the same conversation goes on, with its card, under the client's own key.
    useEffect(() => {
        if (!signedIn || !viewer) return;
        const resume = takeGuestResume(slug, viewer);
        if (!resume) return;
        try {
            window.sessionStorage.setItem(storageKey(viewer, slug), JSON.stringify(resume.messages));
        } catch {
            return;
        }
        setInput(resume.question);
        setResumed(true);
        setOpen(true);
    }, [signedIn, slug, viewer]);

    useEffect(() => {
        if (!asked || !enabled) return;
        const text = peekHomeChatHandoff(slug);
        if (!text) return;
        setHandoff(text);
        if (ready) setOpen(true);
        else entryRef.current?.scrollIntoView?.({ block: 'center' });
    }, [asked, enabled, ready, slug]);

    // The chat of a request from the home page starts anew, with that request as the first message.
    useEffect(() => {
        if (!open || !handoff || !ready) return;
        clearHomeChatHandoff();
        setHandoff(null);
        // A person is answering this client: the request waits in the field, it is theirs to send.
        if (staffChat.open) setInput(handoff);
        else void send(handoff);
    }, [handoff, open, ready, send, staffChat.open]);

    const updateDraft = useCallback((id: string, change: Partial<ClientDraftCard>) => {
        setMessages((list) => list.map((message) => (message.drafts?.some((d) => d.id === id)
            ? { ...message, drafts: message.drafts.map((d) => (d.id === id ? { ...d, ...change } : d)) }
            : message)));
    }, []);

    /** Drafts with a «Записаться» request in flight: a second tap (or a fast double click) sends nothing. */
    const confirmingRef = useRef(new Set<string>());

    const confirmDraft = useCallback(async (draft: ClientDraftCard, phone?: string) => {
        if (confirmingRef.current.has(draft.id)) return;
        confirmingRef.current.add(draft.id);
        updateDraft(draft.id, { status: 'confirming', error: null });
        try {
            let session = '';
            try { session = getSessionId(); } catch { /* no funnel session */ }
            // Prepared before signing in: the token of this tab proves the card is theirs.
            const token = readGuestToken();
            for (let attempt = 0; ; attempt += 1) {
                const response = await fetch(`${base}/drafts/${draft.id}/confirm`, {
                    method: 'POST',
                    headers: {
                        ...(phone ? { 'Content-Type': 'application/json' } : {}),
                        ...(session ? { [FUNNEL_SESSION_HEADER]: session } : {}), ...(token ? { [CHAT_GUEST_HEADER]: token } : {}),
                    },
                    ...(phone ? { body: JSON.stringify({ client_phone: phone }) } : {}),
                });
                const json = (await response.json().catch(() => null)) as { booking_id?: string; staff_name?: string; error?: string; message?: string } | null;
                if (response.ok && json?.booking_id) {
                    // Nobody was chosen: the client may be with another master than the card named.
                    updateDraft(draft.id, { status: 'confirmed', bookingId: json.booking_id, ...(json.staff_name ? { summary: { ...draft.summary, staff_name: json.staff_name } } : {}) });
                    return;
                }
                const code = json?.error;
                // Another request (an earlier tap, another tab) is booking this draft right now: still confirming. A
                // repeated confirm answers the same booking, so ask again shortly instead of showing an error.
                if (code === 'client_assistant_draft_busy' && attempt < DRAFT_BUSY_RETRIES) {
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(() => {
                            waitsRef.current.delete(timer);
                            resolve();
                        }, DRAFT_BUSY_RETRY_MS);
                        waitsRef.current.add(timer);
                    });
                    continue;
                }
                if (code === 'client_phone_required') updateDraft(draft.id, { status: 'proposed', askPhone: true });
                else if (code === 'client_assistant_slot_taken') updateDraft(draft.id, { status: 'slot_taken' });
                else if (code === 'client_assistant_draft_expired' || code === 'client_assistant_draft_not_found') updateDraft(draft.id, { status: 'expired' });
                else if (code === 'client_assistant_draft_cancelled') updateDraft(draft.id, { status: 'cancelled' });
                else updateDraft(draft.id, { status: 'error', error: json?.message || (code ? null : t('booking.error.noAnswer')) });
                return;
            }
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('booking.error.noAnswer') });
        } finally {
            confirmingRef.current.delete(draft.id);
        }
    }, [base, t, updateDraft]);

    const changeDraft = useCallback(async (draft: ClientDraftCard) => {
        updateDraft(draft.id, { status: 'cancelled' });
        setInput(fill(t('clientChat.draft.askOther'), { summary: formatClientDraft(draft.summary, locale, t) }).slice(0, CLIENT_ASSISTANT_LIMITS.maxMessageChars));
        try {
            const token = guestToken ?? readGuestToken();
            const response = await fetch(`${base}/drafts/${draft.id}/cancel`, { method: 'POST', ...(token ? { headers: { [CHAT_GUEST_HEADER]: token } } : {}) });
            const json = (await response.json().catch(() => null)) as { error?: string; details?: { booking_id?: string | null } } | null;
            // Booked in another tab meanwhile: show it as booked.
            if (json?.error === 'client_assistant_draft_confirmed') updateDraft(draft.id, { status: 'confirmed', bookingId: json.details?.booking_id ?? null });
        } catch {
            // The draft expires on its own in a few minutes.
        }
    }, [base, guestToken, locale, t, updateDraft]);

    const messengers = [
        ...(whatsappUrl ? [{ id: 'whatsapp', name: 'WhatsApp', url: whatsappUrl, label: t('clientChat.entry.whatsapp'), text: t('clientChat.entry.whatsappText') }] : []),
        ...(telegramUrl ? [{ id: 'telegram', name: 'Telegram', url: telegramUrl, label: t('clientChat.entry.telegram'), text: t('clientChat.entry.telegramText') }] : []),
    ];
    // A conversation with a person stays reachable when the bot's messages of the month ran out.
    const chatShown = enabled || staffChat.open;
    const entry = chatShown || messengers.length > 0;
    // An open conversation stays (a card waiting for «Записаться»), even when the salon's messages ran out meanwhile.
    if (!entry && !open) return null;
    // One messenger: its own full button. Two: short buttons on one line, so the chat stays the main action.
    const compact = messengers.length > 1;
    const heading = staffChat.open ? { title: t('clientChat.entry.title'), text: t('clientChat.staff.entryOpen') }
        : enabled ? { title: t('clientChat.entry.title'), text: t('clientChat.entry.text') }
        : compact ? { title: t('clientChat.entry.messengersTitle'), text: t('clientChat.entry.messengersText') }
            : { title: messengers[0]?.label, text: messengers[0]?.text };
    const messengerLinks = messengers.map((messenger) => (
        <a
            key={messenger.id}
            href={messenger.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={compact ? messenger.label : undefined}
            className={buttonStyles({ variant: 'outline', size: 'sm' })}
            data-testid={`client-chat-${messenger.id}`}
        >
            {compact ? messenger.name : messenger.label}
        </a>
    ));

    const signInHref = `/auth/sign-in?redirect=${encodeURIComponent(`/b/${slug}`)}`;
    /** Opened before the answer, and the chat has been switched off since: signing in would not help. */
    const gone = asked && !ready && !enabled;
    const trouble: Failure | null = failure ?? (gone ? { message: t('clientChat.error.unavailable'), question: '', unavailable: true } : null);
    const slotButtons = messages.at(-1)?.slots;
    const bookingButtons = messages.at(-1)?.bookings;
    // A signed-in client whom no answer has named: there is nobody to keep the conversation for, only the words go along.
    const signInFromChat = (question: string) => ({ href: signInHref, onClick: () => saveGuestResume(slug, signedIn && !viewer ? [] : messages, question, viewer) });
    const chips = visitor ? CHIPS.filter((key) => key !== 'clientChat.chip.mine') : CHIPS;
    const maxChars = staffThread ? STAFF_CHAT_LIMITS.maxMessageChars : CLIENT_ASSISTANT_LIMITS.maxMessageChars;
    const submit = async () => {
        setVoiceNote('');
        if (!staffThread) return void send(input);
        const text = input.trim();
        if (staffThread.status === 'open' && text && !staff.busy && await staff.send(text)) setInput('');
    };
    const callStaff = async () => {
        // What is still in the field is the question itself.
        const question = input.trim();
        if (!await staff.call(question || t('clientChat.staff.firstMessage'), textOnly(messages))) return;
        setStaffChat({ enabled: true, open: true });
        setCalling(false);
        setInput('');
    };
    const backToBot = async () => {
        const talk = staffThread ? staffTalkForBot(staffThread, t('clientChat.staff.person')) : [];
        if (!await staff.leave()) return;
        setStaffChat((kept) => ({ ...kept, open: false }));
        setMessages((list) => [...list, ...talk]);
        setInput('');
    };
    const onSubmit = (event: FormEvent) => {
        event.preventDefault();
        void submit();
    };

    return (
        <>
            {entry ? <div className="rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4" data-testid="client-chat-entry" ref={entryRef}>
                <p className="type-label text-[var(--text-primary)]">{heading.title}</p>
                <p className="kz-type-caption mt-1 text-[var(--text-muted)]">{heading.text}</p>
                {chatShown && !signedIn && !guest && handoff ? (
                    <p className="kz-type-body mt-2 break-words text-[var(--text-primary)]" data-testid="client-chat-handoff">
                        {t('clientChat.home.pending').replace('{text}', () => handoff)}
                    </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                    {!chatShown ? null : signedIn || guest || (!asked && known?.guests) ? (
                        <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="client-chat-open">{t('clientChat.entry.open')}</Button>
                    ) : (
                        <Link href={signInHref} className={buttonStyles({ variant: 'outline', size: 'sm' })} data-testid="client-chat-sign-in">
                            {t('clientChat.entry.signIn')}
                        </Link>
                    )}
                    {compact && chatShown ? null : messengerLinks}
                </div>
                {compact && chatShown ? (
                    <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="client-chat-messengers">
                        <span className="kz-type-caption w-full text-[var(--text-muted)] sm:w-auto">{t('clientChat.entry.messengers')}</span>
                        {messengerLinks}
                    </div>
                ) : null}
            </div> : null}
            <Dialog
                open={open}
                onClose={() => { abortRef.current?.abort(); setOpen(false); }}
                title={t('clientChat.title')}
                description={staffThread ? t('clientChat.staff.smallPrint') : t('clientChat.smallPrint')}
                variant="sheet"
                size="lg"
                footer={(
                    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
                        <p className="kz-type-caption w-full text-[var(--text-secondary)] empty:hidden" role="status">{voiceNote}</p>
                        <textarea
                            value={input}
                            onChange={(event) => setInput(event.target.value.slice(0, maxChars))}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' && !event.shiftKey) {
                                    event.preventDefault();
                                    void submit();
                                }
                            }}
                            rows={2}
                            maxLength={maxChars}
                            disabled={staffThread?.status === 'closed'}
                            placeholder={staffThread ? t('clientChat.staff.placeholder') : t('clientChat.input.placeholder')}
                            aria-label={t('clientChat.input.label')}
                            className="min-h-11 min-w-0 flex-1 resize-none rounded-[var(--radius-control)] border border-[var(--border-default,var(--border-subtle))] bg-[var(--surface-card)] px-3 py-2 text-[var(--text-primary)]"
                            data-testid="client-chat-input"
                        />
                        <VoiceButton
                            onText={(text) => setInput((typed) => withVoice(typed, text, maxChars))}
                            onNote={setVoiceNote}
                            disabled={busy || staffThread?.status === 'closed'}
                        />
                        {busy ? (
                            <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()} data-testid="client-chat-stop">{t('clientChat.stop')}</Button>
                        ) : (
                            <Button type="submit" disabled={!input.trim() || !(ready || staffThread) || staff.busy || staffThread?.status === 'closed'} data-testid="client-chat-send">{t('clientChat.send')}</Button>
                        )}
                    </form>
                )}
            >
                <div className="space-y-3" aria-live="polite" data-testid="client-chat-log">
                    {staffThread ? (
                        <>
                            <StaffChatMessages messages={staffThread.messages} side="client" />
                            <p className="kz-type-caption text-[var(--text-muted)]" role="status" data-testid="client-chat-staff-status">
                                {staffThread.status === 'closed' ? t('clientChat.staff.ended')
                                    : staffThread.messages.at(-1)?.author === 'staff' ? t('clientChat.staff.here') : t('clientChat.staff.waiting')}
                            </p>
                            <Button size="sm" variant="outline" disabled={staff.busy} onClick={() => void backToBot()} data-testid="client-chat-staff-back">{t('clientChat.staff.back')}</Button>
                            {staff.error ? <p className="text-[var(--text-secondary)]" role="alert">{staff.error}</p> : null}
                        </>
                    ) : <>
                    <p className="rounded-[var(--radius-card)] bg-[var(--surface-raised)] p-3 text-[var(--text-primary)]">{t('clientChat.greeting')}</p>
                    {messages.length === 0 ? (
                        <div className="flex flex-wrap gap-2">
                            {chips.map((key) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => void send(t(key))}
                                    disabled={!ready}
                                    className="kz-press rounded-full border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--surface-raised)] disabled:cursor-not-allowed disabled:opacity-50"
                                    data-testid="client-chat-chip"
                                >
                                    {t(key)}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    {asked && !ready && enabled ? (
                        <Link {...signInFromChat(input)} className={buttonStyles({ variant: 'outline', size: 'sm' })} data-testid="client-chat-no-key">
                            {t('clientChat.entry.signIn')}
                        </Link>
                    ) : null}
                    {messages.map((message, index) => (
                        <div key={index} className={message.role === 'user' ? 'flex justify-end' : ''}>
                            <div className={message.role === 'user'
                                ? 'max-w-[85%] rounded-[var(--radius-card)] bg-[var(--accent-soft,var(--surface-raised))] px-3 py-2 text-[var(--text-primary)]'
                                : 'max-w-full text-[var(--text-primary)]'}
                            >
                                <span className="sr-only">{message.role === 'user' ? t('clientChat.you') : t('clientChat.salon')}: </span>
                                {message.content
                                    ? (message.role === 'assistant' ? <ChatText text={message.content} /> : <p className="whitespace-pre-wrap">{message.content}</p>)
                                    : null}
                                {message.drafts?.map((draft) => (
                                    <DraftCard
                                        key={draft.id}
                                        draft={draft}
                                        locale={locale}
                                        t={t}
                                        signIn={guest ? signInFromChat('') : null}
                                        onConfirm={(phone) => void confirmDraft(draft, phone)}
                                        onChange={() => void changeDraft(draft)}
                                    />
                                ))}
                            </div>
                        </div>
                    ))}
                    {!busy && slotButtons ? (
                        <div className="flex flex-wrap gap-2" role="group" aria-label={t('clientChat.slots.label')} data-testid="client-chat-slots">
                            {spreadSlots(slotButtons.starts, MAX_SLOT_BUTTONS).map((start) => {
                                const when = formatSlot(start, slotButtons.tz, locale);
                                return (
                                    <Button key={start} size="sm" variant="outline" onClick={() => void send(fill(t('clientChat.slots.pick'), { when }))} data-testid="client-chat-slot">
                                        {when}
                                    </Button>
                                );
                            })}
                        </div>
                    ) : null}
                    {!busy && bookingButtons ? (
                        <div className="flex flex-wrap gap-2" role="group" aria-label={t('clientChat.bookings.label')} data-testid="client-chat-bookings">
                            {bookingButtons.items.map((item) => (
                                <Link key={item.id} href={`/booking/${item.id}`} className={buttonStyles({ variant: 'outline', size: 'sm' })} data-testid="client-chat-booking">
                                    {fill(t('clientChat.bookings.open'), { when: formatSlot(item.start, bookingButtons.tz, locale) })}
                                </Link>
                            ))}
                        </div>
                    ) : null}
                    {resumed && messages.at(-1)?.drafts?.some((draft) => draft.status === 'proposed') ? (
                        <p className="text-[var(--text-primary)]" role="status" data-testid="client-chat-signed-in">{t('clientChat.draft.signedIn')}</p>
                    ) : null}
                    {status ? <p className="kz-type-caption text-[var(--text-muted)]" role="status" data-testid="client-chat-status">{status}</p> : null}
                    {trouble ? (
                        <div className="space-y-2" role="alert" data-testid="client-chat-error">
                            <p className="text-[var(--text-secondary)]">{trouble.message}</p>
                            {trouble.signIn ? (
                                <Link {...signInFromChat(trouble.question)} className={buttonStyles({ variant: 'outline', size: 'sm' })} data-testid="client-chat-limit-sign-in">
                                    {t('clientChat.signInContinue')}
                                </Link>
                            ) : trouble.unavailable ? (
                                <Button size="sm" variant="outline" onClick={() => setOpen(false)} data-testid="client-chat-book-usual">{t('clientChat.bookUsual')}</Button>
                            ) : trouble.question ? (
                                <Button size="sm" variant="outline" onClick={() => void send(trouble.question)} data-testid="client-chat-retry">{t('clientChat.retry')}</Button>
                            ) : null}
                        </div>
                    ) : null}
                    {staffChat.enabled && !busy ? (calling ? (
                        <div className="space-y-2 rounded-[var(--radius-card)] border border-[var(--border-subtle)] p-3" data-testid="client-chat-staff-confirm">
                            <p className="text-[var(--text-primary)]">{t('clientChat.staff.confirm')}</p>
                            <div className="flex flex-wrap gap-2">
                                <Button size="sm" disabled={staff.busy} onClick={() => void callStaff()} data-testid="client-chat-staff-call">{t('clientChat.staff.call')}</Button>
                                <Button size="sm" variant="ghost" disabled={staff.busy} onClick={() => setCalling(false)}>{t('clientChat.staff.cancel')}</Button>
                            </div>
                            {staff.error ? <p className="text-[var(--text-secondary)]" role="alert">{staff.error}</p> : null}
                        </div>
                    ) : guest ? (
                        <Link {...signInFromChat(input)} className={buttonStyles({ variant: 'ghost', size: 'sm' })} data-testid="client-chat-staff-sign-in">{t('clientChat.staff.signIn')}</Link>
                    ) : viewer ? (
                        <Button size="sm" variant="ghost" onClick={() => setCalling(true)} data-testid="client-chat-staff">{t('clientChat.staff.button')}</Button>
                    ) : null) : null}
                    </>}
                    {/* The margin keeps the last lines above the sticky input of the dialog. */}
                    <div ref={endRef} className="scroll-mb-40" />
                </div>
            </Dialog>
        </>
    );
}
