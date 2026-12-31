import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View, type StyleProp, type TextInput, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { STAFF_CHAT_LIMITS } from '@shared-client/clientChat';
import { normalizePhoneE164 } from '@shared-client/validation';

import { ChatMessageBubble, ChatSendButton, ChatStatusLine, SuggestionChips } from '../../../components/assistant/ChatParts';
import { StaffChatMessages } from '../../../components/assistant/StaffChatMessages';
import { VoiceButton } from '../../../components/assistant/VoiceButton';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import Input from '../../../components/ui/Input';
import PhoneField from '../../../components/ui/PhoneField';
import Sheet from '../../../components/ui/Sheet';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import {
    GUEST_VIEWER,
    chatHistoryGeneration,
    clientChatHistoryKey,
    purgeOtherClientChatHistory,
    readChatHistory,
    writeChatHistory,
} from '../../../lib/assistant/chatHistory';
import { formatClientDraft, formatSlot } from '../../../lib/assistant/draftFormat';
import { spreadSlots, type BookingsEvent, type DraftSummary, type SlotsEvent } from '../../../lib/assistant/sse';
import { staffTalkForBot } from '../../../lib/assistant/staffChatApi';
import { withVoice } from '../../../lib/voiceMessages';
import { useNavigationSession } from '../../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../../navigation/types';
import {
    CLIENT_CHAT_LIMITS,
    cancelClientDraft,
    confirmClientDraft,
    streamClientChat,
} from './clientChatApi';
import { useClientChatStatus } from './useClientChatStatus';
import { useStaffChat } from './useStaffChat';

/**
 * «Записаться в чате» on the salon page (docs/assistant/ASSISTANT.md §v3), the website's ClientBookingChat on /b/[slug].
 * Shown only when the salon turned it on and has messages left (the status GET); on any failure it renders nothing, so
 * the page and its normal booking flow are exactly what they were without the chat. A guest sees the sign-in prompt.
 * The chat only prepares a booking: the client's «Записаться» on a card books it, through the salon page's own booking
 * command on the server.
 */
type DraftStatus = 'proposed' | 'confirming' | 'confirmed' | 'slot_taken' | 'expired' | 'cancelled' | 'error';
export type ClientDraftCard = { id: string; expires_at: string; summary: DraftSummary; status: DraftStatus; bookingId?: string | null; error?: string | null;
    /** The account has no number for the business to call: the card asks for it (400 client_phone_required). */
    askPhone?: boolean };
type ChatMessage = { role: 'user' | 'assistant'; content: string; drafts?: ClientDraftCard[]; slots?: SlotsEvent; bookings?: BookingsEvent };
/** Time buttons under the last answer. */
const MAX_SLOT_BUTTONS = 6;
type Failure = { message: string; question: string; unavailable: boolean; signIn?: boolean };

/** A draft another request is booking (409 client_assistant_draft_busy): asked again this many times, this far apart. */
const DRAFT_BUSY_RETRIES = 3;
const DRAFT_BUSY_RETRY_MS = 1500;

const CHIPS = ['clientChat.chip.evening', 'clientChat.chip.price', 'clientChat.chip.mine', 'clientChat.chip.tomorrow'] as const;
const TOOL_KEYS: Record<string, MobileI18nKey> = {
    get_salon_info: 'clientChat.tool.info',
    list_services: 'clientChat.tool.services',
    list_masters: 'clientChat.tool.masters',
    find_free_slots: 'clientChat.tool.slots',
    my_bookings: 'clientChat.tool.mine',
    propose_booking: 'clientChat.tool.propose',
};

/** Only text goes back to the server: draft cards stay on the screen. */
const textOnly = (list: ChatMessage[]) => list.filter((message) => message.content.trim())
    .map(({ role, content }) => ({ role, content: content.trim().slice(0, CLIENT_CHAT_LIMITS.maxHistoryChars) }));

/** A card left mid-confirm when the sheet closed: pressing again is safe (the draft id is the idempotency key). */
const restored = (list: ChatMessage[]) => list.map((message) => (message.drafts
    ? { ...message, drafts: message.drafts.map((d) => (d.status === 'confirming' ? { ...d, status: 'proposed' as const } : d)) }
    : message));

export function ClientDraftCardView({ draft, onConfirm, onChange, onOpen, onSignIn }: {
    /** A visitor without an account: the button signs in, and the card is there again afterwards. */
    onSignIn?: () => void;
    draft: ClientDraftCard; onConfirm: (phone?: string) => void; onChange: () => void; onOpen: (bookingId: string) => void;
}) {
    const { t, locale } = useLanguage();
    const [now, setNow] = useState(() => Date.now());
    const [phone, setPhone] = useState('');
    const [phoneError, setPhoneError] = useState<string | null>(null);
    const phoneInput = useRef<TextInput>(null);
    useEffect(() => {
        if (draft.status !== 'proposed') return undefined;
        const timer = setInterval(() => setNow(Date.now()), 15_000);
        return () => clearInterval(timer);
    }, [draft.status]);
    const expired = draft.status === 'expired' || (draft.status === 'proposed' && Date.parse(draft.expires_at) <= now);
    const note = expired ? t('clientChat.draft.expired')
        : draft.status === 'slot_taken' ? t('clientChat.draft.slotTaken')
            : draft.status === 'cancelled' ? t('clientChat.draft.cancelled')
                : draft.status === 'error' ? (draft.error || t('clientChat.draft.error')) : null;
    const actionable = (draft.status === 'proposed' && !expired) || draft.status === 'confirming' || draft.status === 'error';
    const confirm = () => {
        if (!draft.askPhone) return onConfirm();
        const typed = normalizePhoneE164(phone);
        if (typed) return onConfirm(typed);
        setPhoneError(t(phone.trim() ? 'ui.phone.invalid' : 'booking.error.clientPhoneRequired'));
        phoneInput.current?.focus();
    };
    return (
        <View style={styles.draft} testID="client-chat-draft">
            <Text style={styles.caption}>{t('clientChat.draft.title')}</Text>
            <Text style={styles.summary} testID="client-chat-draft-summary">{formatClientDraft(draft.summary, locale, t)}</Text>
            {draft.status === 'confirmed' ? (
                <View style={styles.actions}>
                    <Text style={styles.booked} accessibilityLiveRegion="polite" testID="client-chat-draft-booked">{t('clientChat.draft.booked')}</Text>
                    {draft.bookingId ? (
                        <Button title={t('clientChat.draft.open')} onPress={() => onOpen(draft.bookingId as string)} variant="outline" size="sm" testID="client-chat-draft-link" />
                    ) : null}
                </View>
            ) : note ? (
                <Text style={draft.status === 'error' || draft.status === 'slot_taken' ? styles.danger : styles.caption} accessibilityLiveRegion="polite" testID="client-chat-draft-note">
                    {note}
                </Text>
            ) : null}
            {actionable && draft.askPhone && !onSignIn ? (
                <PhoneField
                    ref={phoneInput}
                    label={t('booking.review.phone')}
                    value={phone}
                    onChangeText={(value) => { setPhone(value); setPhoneError(null); }}
                    error={phoneError ?? undefined}
                    hint={t('booking.review.phoneHint')}
                    editable={draft.status !== 'confirming'}
                    autoFocus
                    containerStyle={styles.phone}
                    testID="client-chat-draft-phone"
                />
            ) : null}
            {actionable ? (
                <View style={styles.actions}>
                    <Button
                        title={draft.status === 'confirming' ? t('clientChat.draft.booking') : t(onSignIn ? 'clientChat.draft.signInBook' : 'clientChat.draft.book')}
                        onPress={onSignIn ?? confirm}
                        size="sm"
                        loading={draft.status === 'confirming'}
                        disabled={draft.status === 'confirming'}
                        testID="client-chat-draft-book"
                    />
                    <Button title={t('clientChat.draft.change')} onPress={onChange} variant="ghost" size="sm" disabled={draft.status === 'confirming'} testID="client-chat-draft-change" />
                </View>
            ) : null}
        </View>
    );
}

/** style: the salon page's block spacing, on the card itself, so a hidden chat leaves no gap. */
export default function ClientBookingChat({ slug, ask, openStaffChat = false, style }: {
    slug: string;
    /** What the person wrote on Home (§v6): sent once as the first message; a guest signs in first. */
    ask?: string;
    /** «Вам ответили в чате»: the notice opens the conversation with the person (§v7). */
    openStaffChat?: boolean;
    style?: StyleProp<ViewStyle>;
}) {
    const { t, locale } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { session } = useNavigationSession();
    const userId = session?.user?.id ?? null;
    const statusQuery = useClientChatStatus(slug);
    const enabled = statusQuery.data?.enabled === true;
    const whatsappUrl = statusQuery.data?.whatsappUrl ?? null;
    const guest = !userId && statusQuery.data?.guest === true;
    /** Whose history this is: the signed-in client's, the guest's, or nobody's (no chat before signing in). */
    const viewer = userId ? statusQuery.data?.viewer ?? null : guest ? GUEST_VIEWER : null;
    /** The guest's conversation on its way through the sign-in screen. */
    const resumeRef = useRef<{ messages: ChatMessage[]; question: string } | null>(null);
    const [resumed, setResumed] = useState(false);
    const [open, setOpen] = useState(false);
    /** «Позвать сотрудника» (§v7): called or left here since the status was read. */
    const [staffOpenHere, setStaffOpenHere] = useState<boolean | null>(null);
    const staffEnabled = statusQuery.data?.staffChat.enabled === true;
    const staffOpen = !!userId && (staffOpenHere ?? statusQuery.data?.staffChat.open === true);
    const [calling, setCalling] = useState(false);
    const staff = useStaffChat({ slug, userId, active: open && !!userId && !!viewer && (staffEnabled || staffOpen), failedText: t('clientChat.staff.failed') });
    const staffThread = staff.thread;
    const [pendingAsk, setPendingAsk] = useState(ask?.trim() || null);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState('');
    const [voiceNote, setVoiceNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [failure, setFailure] = useState<Failure | null>(null);
    const busyRef = useRef(false);
    const abortRef = useRef<AbortController | null>(null);
    const scrollRef = useRef<ScrollView>(null);
    const inputRef = useRef<TextInput>(null);
    /** The history generation this chat read (a sign-out meanwhile makes its later writes no-ops). */
    const generationRef = useRef(chatHistoryGeneration());
    /** Drafts with a «Записаться» in flight: a second tap sends nothing. */
    const confirmingRef = useRef(new Set<string>());
    const mountedRef = useRef(true);
    /** The draft_busy pauses still waiting: cleared when the chat goes away, so no timer outlives the screen. */
    const waitsRef = useRef(new Set<ReturnType<typeof setTimeout>>());

    // Another person's (or a signed-out) history on this phone is dropped once the server says who this is. A signed-in
    // person whom the answer does not name was not recognised just now; that is not somebody else (B-131).
    useEffect(() => {
        if (statusQuery.data && (viewer || !userId)) purgeOtherClientChatHistory(viewer);
    }, [statusQuery.data, userId, viewer]);
    // Signed in from the chat: the same conversation goes on, with its card, under the client's own key.
    useEffect(() => {
        const resume = resumeRef.current;
        if (!resume || !userId || !viewer) return;
        resumeRef.current = null;
        writeChatHistory(clientChatHistoryKey(viewer, slug), resume.messages, chatHistoryGeneration());
        setInput(resume.question);
        setResumed(true);
        setOpen(true);
    }, [slug, userId, viewer]);
    useEffect(() => {
        if (!open) return;
        generationRef.current = chatHistoryGeneration();
        setMessages(viewer ? restored(readChatHistory<ChatMessage>(clientChatHistoryKey(viewer, slug))) : []);
    }, [open, slug, viewer]);
    useEffect(() => {
        if (open && viewer) writeChatHistory(clientChatHistoryKey(viewer, slug), messages, generationRef.current);
    }, [messages, open, slug, viewer]);
    useEffect(() => {
        mountedRef.current = true;
        const waits = waitsRef.current;
        return () => {
            mountedRef.current = false;
            abortRef.current?.abort();
            waits.forEach(clearTimeout);
            waits.clear();
        };
    }, []);

    const send = useCallback(async (raw: string) => {
        const text = raw.trim().slice(0, CLIENT_CHAT_LIMITS.maxMessageChars);
        if (!text || busyRef.current) return;
        busyRef.current = true;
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
        let failed = null as { message: string; unavailable: boolean; signIn?: boolean } | null;
        const result = await streamClientChat(slug, {
            messages: textOnly(sent).slice(-(CLIENT_CHAT_LIMITS.maxHistoryMessages + 1)),
            locale,
            ...(staffEnabled ? { staff_button: true } : {}),
        }, {
            signal: controller.signal,
            onFrame: (frame) => {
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
                } else if (frame.event === 'error') {
                    failed = { message: frame.data.message || t('clientChat.error.generic'), unavailable: frame.data.code === 'client_assistant_unavailable' };
                }
            },
        });
        if (abortRef.current === controller) abortRef.current = null;
        busyRef.current = false;
        setBusy(false);
        setStatus(null);
        if (result.kind === 'aborted') {
            // «Остановить»: what arrived stays; an empty answer is taken back.
            setMessages(answer || drafts.length ? [...sent, current()] : history);
            return;
        }
        if (result.kind === 'http') {
            const monthLimit = result.status === 429 && result.body?.error === 'client_assistant_month_limit';
            const unavailable = monthLimit || (result.status === 503 && result.body?.error === 'client_assistant_unavailable');
            failed = {
                message: monthLimit ? t('clientChat.error.monthLimit')
                    : unavailable ? t('clientChat.error.unavailable') : result.body?.message || t('clientChat.error.generic'),
                unavailable,
                // 401: guests may not write here any more.
                signIn: result.body?.error === 'client_assistant_guest_limit' || (result.status === 401 && !userId),
            };
        } else if (result.kind === 'network') {
            failed = { message: t('clientChat.error.generic'), unavailable: false };
        } else if (!result.finished && !failed) {
            failed = { message: t('clientChat.error.interrupted'), unavailable: false };
        }
        if (failed) {
            const kept = answer.length > 0 || drafts.length > 0;
            setMessages(kept ? [...sent, current()] : history);
            setFailure({ ...failed, question: kept ? '' : text });
        }
    }, [locale, messages, slug, staffEnabled, t, userId]);

    // A request from Home opens the chat by itself and starts it anew; the history effect above ran first.
    useEffect(() => {
        if (!enabled || !viewer || !pendingAsk) return;
        if (!open) {
            setOpen(true);
            return;
        }
        setPendingAsk(null);
        // A person is answering this client: the request waits in the field, it is theirs to send.
        if (staffOpen) setInput(pendingAsk);
        else void send(pendingAsk);
    }, [enabled, open, pendingAsk, send, staffOpen, viewer]);

    // The notice may find the page open already, and so may the next one: its mark is taken off the page once it has worked.
    useEffect(() => {
        if (!openStaffChat || !userId || !viewer || !(staffEnabled || staffOpen)) return;
        setOpen(true);
        navigation.setParams({ chat: undefined });
    }, [navigation, openStaffChat, staffEnabled, staffOpen, userId, viewer]);

    const slotButtons = messages.at(-1)?.slots;
    const bookingButtons = messages.at(-1)?.bookings;
    const updateDraft = useCallback((id: string, change: Partial<ClientDraftCard>) => {
        setMessages((list) => list.map((message) => (message.drafts?.some((d) => d.id === id)
            ? { ...message, drafts: message.drafts.map((d) => (d.id === id ? { ...d, ...change } : d)) }
            : message)));
    }, []);

    const confirmDraft = useCallback(async (draft: ClientDraftCard, phone?: string) => {
        if (confirmingRef.current.has(draft.id)) return;
        confirmingRef.current.add(draft.id);
        updateDraft(draft.id, { status: 'confirming', error: null });
        try {
            for (let attempt = 0; ; attempt += 1) {
                const json = await confirmClientDraft(slug, draft.id, phone);
                if (json?.ok !== false && typeof json?.booking_id === 'string') {
                    updateDraft(draft.id, { status: 'confirmed', bookingId: json.booking_id, ...(json.staff_name ? { summary: { ...draft.summary, staff_name: json.staff_name } } : {}) });
                    return;
                }
                const code = json?.error;
                // Another request (an earlier tap, another device) is booking this draft right now: still confirming.
                // A repeated confirm answers the same booking, so ask again shortly instead of showing an error.
                if (code === 'client_assistant_draft_busy' && attempt < DRAFT_BUSY_RETRIES) {
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(() => {
                            waitsRef.current.delete(timer);
                            resolve();
                        }, DRAFT_BUSY_RETRY_MS);
                        waitsRef.current.add(timer);
                    });
                    if (!mountedRef.current) return;
                    continue;
                }
                if (code === 'client_phone_required') updateDraft(draft.id, { status: 'proposed', askPhone: true });
                else if (code === 'client_assistant_slot_taken') updateDraft(draft.id, { status: 'slot_taken' });
                else if (code === 'client_assistant_draft_expired' || code === 'client_assistant_draft_not_found') updateDraft(draft.id, { status: 'expired' });
                else if (code === 'client_assistant_draft_cancelled') updateDraft(draft.id, { status: 'cancelled' });
                else updateDraft(draft.id, { status: 'error', error: json?.message || (code ? null : t('booking.confirm.noAnswer')) });
                return;
            }
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('booking.confirm.noAnswer') });
        } finally {
            confirmingRef.current.delete(draft.id);
        }
    }, [slug, t, updateDraft]);

    const changeDraft = useCallback(async (draft: ClientDraftCard) => {
        updateDraft(draft.id, { status: 'cancelled' });
        setInput(t('clientChat.draft.askOther', { summary: formatClientDraft(draft.summary, locale, t) }).slice(0, CLIENT_CHAT_LIMITS.maxMessageChars));
        inputRef.current?.focus();
        try {
            const json = await cancelClientDraft(slug, draft.id);
            // Booked meanwhile (another device): show it as booked.
            if (json?.error === 'client_assistant_draft_confirmed') updateDraft(draft.id, { status: 'confirmed', bookingId: json.details?.booking_id ?? null });
        } catch {
            // The draft expires on its own in a few minutes.
        }
    }, [locale, slug, t, updateDraft]);

    const close = () => {
        abortRef.current?.abort();
        setOpen(false);
    };

    const signIn = (question: string) => {
        resumeRef.current = { messages, question };
        close();
        navigation.navigate('Auth', { screen: 'SignIn' });
    };

    const openBooking = (bookingId: string) => {
        close();
        navigation.navigate('BookingDetails', { id: bookingId });
    };

    // A conversation with a person stays reachable when the bot's messages of the month ran out.
    const chatShown = enabled || staffOpen;
    const entry = chatShown || whatsappUrl !== null;
    // An open conversation stays (a card waiting for «Записаться»), even when the salon's messages ran out meanwhile.
    if (!entry && !open) return null;
    const maxChars = staffThread ? STAFF_CHAT_LIMITS.maxMessageChars : CLIENT_CHAT_LIMITS.maxMessageChars;
    const submit = async () => {
        setVoiceNote('');
        if (!staffThread) return void send(input);
        const text = input.trim();
        if (staffThread.status === 'open' && text && !staff.busy && await staff.send(text)) setInput('');
    };
    const callPerson = async () => {
        // What is still in the field is the question itself.
        if (!await staff.call(input.trim() || t('clientChat.staff.firstMessage'), textOnly(messages))) return;
        setStaffOpenHere(true);
        setCalling(false);
        setInput('');
    };
    const backToBot = async () => {
        const talk = staffThread ? staffTalkForBot(staffThread, t('clientChat.staff.person')) : [];
        if (!await staff.leave()) return;
        setStaffOpenHere(false);
        setMessages((list) => [...list, ...talk]);
        setInput('');
    };
    const chips = guest ? CHIPS.filter((key) => key !== 'clientChat.chip.mine') : CHIPS;

    return (
        <>
            {entry ? <Card variant="outlined" padding="md" style={[styles.entry, style]} testID="client-chat-entry">
                <View style={styles.entryTop}>
                    <View style={styles.entryIcon}>
                        <Ionicons name="chatbubbles-outline" size={20} color={colors.text.primary} accessible={false} importantForAccessibility="no" />
                    </View>
                    <View style={styles.entryText}>
                        <Text style={styles.entryTitle} accessibilityRole="header">{t(chatShown ? 'clientChat.entry.title' : 'clientChat.entry.whatsapp')}</Text>
                        <Text style={styles.caption}>{t(staffOpen ? 'clientChat.staff.entryOpen' : enabled ? 'clientChat.entry.text' : 'clientChat.entry.whatsappText')}</Text>
                    </View>
                </View>
                {enabled && !userId && !guest && pendingAsk ? (
                    <Text style={styles.body} testID="client-chat-handoff">{t('clientChat.home.pending', { text: pendingAsk })}</Text>
                ) : null}
                {!chatShown ? null : userId || guest ? (
                    <Button title={t('clientChat.entry.open')} onPress={() => { resumeRef.current = null; setOpen(true); }} variant="outline" fullWidth testID="client-chat-open" />
                ) : (
                    <Button
                        title={t('clientChat.entry.signIn')}
                        onPress={() => navigation.navigate('Auth', { screen: 'SignIn' })}
                        variant="outline"
                        fullWidth
                        testID="client-chat-sign-in"
                    />
                )}
                {whatsappUrl ? (
                    <Button
                        title={t('clientChat.entry.whatsapp')}
                        onPress={() => { void Linking.openURL(whatsappUrl).catch(() => undefined); }}
                        variant="outline"
                        fullWidth
                        testID="client-chat-whatsapp"
                    />
                ) : null}
            </Card> : null}
            <Sheet visible={open} onClose={close} title={t('clientChat.title')} scrollable={false} testID="client-chat-sheet">
                <View style={styles.sheetBody}>
                    <ScrollView
                        ref={scrollRef}
                        style={styles.log}
                        contentContainerStyle={styles.logContent}
                        keyboardShouldPersistTaps="handled"
                        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
                        testID="client-chat-log"
                    >
                        <Text style={styles.caption} testID="client-chat-small-print">{t(staffThread ? 'clientChat.staff.smallPrint' : 'clientChat.smallPrint')}</Text>
                        {staffThread ? (
                            <>
                                <StaffChatMessages messages={staffThread.messages} side="client" />
                                <Text style={styles.caption} accessibilityLiveRegion="polite" testID="client-chat-staff-status">
                                    {t(staffThread.status === 'closed' ? 'clientChat.staff.ended'
                                        : staffThread.messages.at(-1)?.author === 'staff' ? 'clientChat.staff.here' : 'clientChat.staff.waiting')}
                                </Text>
                                <View style={styles.actions}>
                                    <Button title={t('clientChat.staff.back')} onPress={() => void backToBot()} variant="outline" size="sm" disabled={staff.busy} testID="client-chat-staff-back" />
                                </View>
                                {staff.error ? <Text style={styles.danger} accessibilityRole="alert">{staff.error}</Text> : null}
                            </>
                        ) : <>
                        <View style={styles.greeting}>
                            <Text style={styles.body}>{t('clientChat.greeting')}</Text>
                        </View>
                        {messages.length === 0 ? (
                            <SuggestionChips items={chips.map((key) => t(key))} onPick={(text) => void send(text)} disabled={busy} testID="client-chat-chip" />
                        ) : null}
                        {messages.map((message, index) => (
                            message.content || message.drafts ? (
                                <ChatMessageBubble
                                    key={index}
                                    role={message.role}
                                    author={message.role === 'user' ? t('clientChat.you') : t('clientChat.salon')}
                                    text={message.content}
                                    testID={`client-chat-message-${index}`}
                                >
                                    {message.drafts?.map((draft) => (
                                        <ClientDraftCardView
                                            key={draft.id}
                                            draft={draft}
                                            onConfirm={(phone) => void confirmDraft(draft, phone)}
                                            onChange={() => void changeDraft(draft)}
                                            onOpen={openBooking}
                                            onSignIn={guest ? () => signIn('') : undefined}
                                        />
                                    ))}
                                </ChatMessageBubble>
                            ) : null
                        ))}
                        {!busy && slotButtons ? (
                            <View accessibilityLabel={t('clientChat.slots.label')}>
                                <SuggestionChips
                                    items={spreadSlots(slotButtons.starts, MAX_SLOT_BUTTONS).map((start) => formatSlot(start, slotButtons.tz, locale))}
                                    onPick={(when) => void send(t('clientChat.slots.pick', { when }))}
                                    testID="client-chat-slot"
                                />
                            </View>
                        ) : null}
                        {!busy && bookingButtons ? (
                            <View accessibilityLabel={t('clientChat.bookings.label')} style={styles.bookings}>
                                {bookingButtons.items.map((item) => (
                                    <Button
                                        key={item.id}
                                        title={t('clientChat.bookings.open', { when: formatSlot(item.start, bookingButtons.tz, locale) })}
                                        onPress={() => openBooking(item.id)}
                                        variant="outline"
                                        size="sm"
                                        testID={`client-chat-booking-${item.id}`}
                                    />
                                ))}
                            </View>
                        ) : null}
                        {resumed && messages.at(-1)?.drafts?.some((draft) => draft.status === 'proposed') ? (
                            <Text style={styles.body} accessibilityLiveRegion="polite" testID="client-chat-signed-in">{t('clientChat.draft.signedIn')}</Text>
                        ) : null}
                        {status ? <ChatStatusLine text={status} testID="client-chat-status" /> : null}
                        {failure ? (
                            <View style={styles.failure} testID="client-chat-error">
                                <Text style={styles.body} accessibilityRole="alert">{failure.message}</Text>
                                <View style={styles.actions}>
                                    {failure.signIn ? (
                                        <Button title={t('clientChat.signInContinue')} onPress={() => signIn(failure.question)} variant="outline" size="sm" testID="client-chat-limit-sign-in" />
                                    ) : failure.unavailable ? (
                                        <Button title={t('clientChat.bookUsual')} onPress={close} variant="outline" size="sm" testID="client-chat-book-usual" />
                                    ) : failure.question ? (
                                        <Button title={t('clientChat.retry')} onPress={() => void send(failure.question)} variant="outline" size="sm" testID="client-chat-retry" />
                                    ) : null}
                                </View>
                            </View>
                        ) : null}
                        {!staffEnabled || busy ? null : calling ? (
                            <View style={styles.draft} testID="client-chat-staff-confirm">
                                <Text style={styles.body}>{t('clientChat.staff.confirm')}</Text>
                                <View style={styles.actions}>
                                    <Button title={t('clientChat.staff.call')} onPress={() => void callPerson()} size="sm" disabled={staff.busy} testID="client-chat-staff-call" />
                                    <Button title={t('clientChat.staff.cancel')} onPress={() => setCalling(false)} variant="ghost" size="sm" disabled={staff.busy} testID="client-chat-staff-cancel" />
                                </View>
                                {staff.error ? <Text style={styles.danger} accessibilityRole="alert">{staff.error}</Text> : null}
                            </View>
                        ) : guest || viewer ? (
                            <View style={styles.actions}>
                                <Button
                                    title={t(guest ? 'clientChat.staff.signIn' : 'clientChat.staff.button')}
                                    onPress={() => (guest ? signIn(input) : setCalling(true))}
                                    variant="ghost"
                                    size="sm"
                                    testID="client-chat-staff"
                                />
                            </View>
                        ) : null}
                        </>}
                    </ScrollView>
                    {voiceNote ? <Text style={styles.caption} accessibilityLiveRegion="polite" testID="client-chat-voice-note">{voiceNote}</Text> : null}
                    <View style={styles.inputRow}>
                        <View style={styles.inputCell}>
                            <Input
                                ref={inputRef}
                                value={input}
                                onChangeText={(value) => setInput(value.slice(0, maxChars))}
                                editable={staffThread?.status !== 'closed'}
                                placeholder={t(staffThread ? 'clientChat.staff.placeholder' : 'clientChat.input.placeholder')}
                                accessibilityLabel={t('clientChat.input.label')}
                                maxLength={maxChars}
                                multiline
                                containerStyle={styles.inputContainer}
                                testID="client-chat-input"
                            />
                        </View>
                        <VoiceButton
                            onText={(text) => setInput((typed) => withVoice(typed, text, maxChars))}
                            onNote={setVoiceNote}
                            disabled={busy || staffThread?.status === 'closed'}
                        />
                        <ChatSendButton
                            label={t(busy ? 'clientChat.stop' : 'clientChat.send')}
                            stop={busy}
                            onPress={() => (busy ? abortRef.current?.abort() : void submit())}
                            disabled={!busy && (!input.trim() || staff.busy || staffThread?.status === 'closed')}
                            testID={busy ? 'client-chat-stop' : 'client-chat-send'}
                        />
                    </View>
                </View>
            </Sheet>
        </>
    );
}

const styles = StyleSheet.create({
    entry: { gap: space.md, borderRadius: radii.card, shadowOpacity: 0, elevation: 0 },
    entryTop: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    entryIcon: {
        width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
    entryText: { flex: 1, gap: space.xxs },
    entryTitle: { ...typeScale.headline, color: colors.text.primary },
    caption: { ...typeScale.caption, color: colors.text.secondary },
    body: { ...typeScale.body, color: colors.text.primary },
    summary: { ...typeScale.bodyStrong, color: colors.text.primary },
    danger: { ...typeScale.caption, color: colors.tone.danger.fg },
    booked: { ...typeScale.bodyStrong, color: colors.tone.success.fg },
    sheetBody: { flexShrink: 1 },
    log: { flexShrink: 1 },
    logContent: { gap: space.md, paddingBottom: space.md },
    greeting: { padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.elevated },
    draft: {
        marginTop: space.sm,
        gap: space.sm,
        padding: space.md,
        borderRadius: radii.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border.light,
        backgroundColor: colors.surface.elevated,
    },
    phone: { marginBottom: 0 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
    failure: { gap: space.sm },
    bookings: { alignItems: 'flex-start', gap: space.sm },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, paddingTop: space.sm },
    inputCell: { flex: 1, minWidth: 0 },
    inputContainer: { marginBottom: 0 },
});
