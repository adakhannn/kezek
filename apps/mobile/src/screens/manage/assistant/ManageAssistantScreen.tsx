import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';

import { ChatMessageBubble, ChatStatusLine, SuggestionChips } from '../../../components/assistant/ChatParts';
import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import FormField from '../../../components/ui/FormField';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { SkeletonBlock, SkeletonCard } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../../i18n';
import { assistantHistoryKey, chatHistoryGeneration, readChatHistory, writeChatHistory } from '../../../lib/assistant/chatHistory';
import { formatDayMonth, formatDraftSummary } from '../../../lib/assistant/draftFormat';
import { useNavigationSession } from '../../../navigation/NavigationSessionContext';
import type { RootStackParamList } from '../../../navigation/types';
import { refreshCurrentBusiness } from '../currentBusiness';
import {
    ASSISTANT_LIMITS,
    assistantKeys,
    cancelAssistantDraft,
    confirmAssistantDraft,
    fetchAssistantQuota,
    isBusinessMismatch,
    streamAssistantChat,
    type AssistantQuota,
    type AssistantReason,
} from './assistantApi';
import { AssistantDraftCard, type DraftCardState } from './AssistantDraftCard';

/**
 * «Помощник» of the business (docs/assistant/ASSISTANT.md), the website's /dashboard/assistant: the owner, an admin or
 * a manager asks about the business; the answer streams in (SSE), tool steps show as a status line, a booking draft is
 * a card the person confirms. The quota line, the suggestions, «Начать заново», the AI disclaimer and «Помощник пока
 * недоступен» are the page's. The conversation lives in memory for this app run (lib/assistant/chatHistory.ts), per
 * person and business. Every call names this business (X-Kezek-Biz-Id); a question and «Записать» make it current
 * again first; if the website switched the business in between, the server refuses (409 business_mismatch) and the
 * screen says «Открыт другой бизнес. Обновите экран» with a retry that makes this business current again.
 * «Остановить» ends an answer that is still coming; what arrived stays.
 */
type ChatMessage = { role: 'user' | 'assistant'; content: string; drafts?: DraftCardState[] };
type Exhausted = { reason: AssistantReason; used: number; quota: number; requiredPlan: string | null };
type Failure = { message: string; question: string };

const SUGGESTIONS = ['assistant.suggestion.1', 'assistant.suggestion.2', 'assistant.suggestion.3', 'assistant.suggestion.4', 'assistant.suggestion.5'] as const;
const TOOL_KEYS: Record<string, MobileI18nKey> = {
    get_report: 'assistant.tool.get_report',
    list_branches_and_staff: 'assistant.tool.list_branches_and_staff',
    get_upcoming_load: 'assistant.tool.get_upcoming_load',
    get_lapsed_clients: 'assistant.tool.get_lapsed_clients',
    find_clients: 'assistant.tool.find_clients',
    list_services: 'assistant.tool.list_services',
    find_free_slots: 'assistant.tool.find_free_slots',
    propose_booking: 'assistant.tool.propose_booking',
};
const PLANS = new Set(['start', 'studio', 'salon', 'network']);

/** The history the chat API takes: text only (cards are not part of the conversation the model sees). */
const textOnly = (list: ChatMessage[]) => list.filter((m) => m.content.length > 0).map(({ role, content }) => ({ role, content }));

/** A card left mid-confirm (the screen was closed): the server knows the outcome; pressing again is safe. */
function restored(list: ChatMessage[]): ChatMessage[] {
    return list.map((message) => (message.drafts
        ? { ...message, drafts: message.drafts.map((d) => (d.status === 'confirming' ? { ...d, status: 'proposed' as const, pending: false } : { ...d, pending: false })) }
        : message));
}

type Route = RouteProp<RootStackParamList, 'ManageAssistant'>;

export default function ManageAssistantScreen() {
    const route = useRoute<Route>();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { bizId, bizName, tz } = route.params;
    const { t, locale } = useLanguage();
    const { session } = useNavigationSession();
    const queryClient = useQueryClient();
    const quotaQuery = useQuery({ queryKey: assistantKeys.quota(bizId), queryFn: () => fetchAssistantQuota(bizId), retry: (count, error) => !isBusinessMismatch(error) && count < 2 });
    const quota = quotaQuery.data ?? null;
    const historyKey = assistantHistoryKey(session?.user?.id ?? null, bizId);
    // The history generation read here: after a sign-out (clearChatHistories) this screen's writes are ignored.
    const generation = useRef(chatHistoryGeneration()).current;
    const [messages, setMessages] = useState<ChatMessage[]>(() => restored(readChatHistory<ChatMessage>(historyKey)));
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [failure, setFailure] = useState<Failure | null>(null);
    const [exhausted, setExhausted] = useState<Exhausted | null>(null);
    const busyRef = useRef(false);
    const abortRef = useRef<AbortController | null>(null);
    /** «Остановить» (keep what arrived) rather than «Начать заново» or leaving the screen. */
    const stoppedRef = useRef(false);
    const inputRef = useRef<TextInput>(null);

    useEffect(() => { writeChatHistory(historyKey, messages, generation); }, [generation, historyKey, messages]);
    useEffect(() => () => abortRef.current?.abort(), []);

    const reloadQuota = useCallback(() => { void queryClient.invalidateQueries({ queryKey: assistantKeys.quota(bizId) }); }, [bizId, queryClient]);
    const setUsed = useCallback((used: number, total: number) => {
        queryClient.setQueryData<AssistantQuota>(assistantKeys.quota(bizId), (current) => (current ? { ...current, used, quota: total } : current));
    }, [bizId, queryClient]);

    const ask = useCallback(async (question: string, history: ChatMessage[]) => {
        const text = question.trim();
        if (!text || busyRef.current) return;
        busyRef.current = true;
        setFailure(null);
        setExhausted(null);
        setBusy(true);
        setStatus(t('assistant.thinking'));
        const sent: ChatMessage[] = [...history, { role: 'user', content: text }];
        setMessages([...sent, { role: 'assistant', content: '' }]);
        setInput('');
        const controller = new AbortController();
        abortRef.current = controller;
        let answer = '';
        let drafts: DraftCardState[] = [];
        const current = (): ChatMessage => ({ role: 'assistant', content: answer, ...(drafts.length ? { drafts } : {}) });
        // Set by an error frame inside the stream callback, or after it from the result.
        let failed = null as string | null;
        const result = await streamAssistantChat(bizId, {
            messages: textOnly(sent).slice(-(ASSISTANT_LIMITS.maxHistoryMessages + 1)),
            locale,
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
                } else if (frame.event === 'tool') {
                    setStatus(t(TOOL_KEYS[frame.data.name] ?? 'assistant.tool.other'));
                } else if (frame.event === 'done') {
                    if (typeof frame.data.used === 'number' && typeof frame.data.quota === 'number') setUsed(frame.data.used, frame.data.quota);
                } else if (frame.event === 'error') {
                    failed = frame.data.message || t('assistant.error.generic');
                }
                // tool_result is diagnostics for the stream (an error code per call): nothing to show.
            },
        });
        if (abortRef.current === controller) abortRef.current = null;
        busyRef.current = false;
        setBusy(false);
        setStatus(null);
        if (result.kind === 'aborted') {
            // «Остановить»: what arrived stays; an empty answer is taken back.
            if (stoppedRef.current) setMessages(answer || drafts.length ? [...sent, current()] : history);
            stoppedRef.current = false;
            return;
        }
        if (result.kind === 'http') {
            const body = result.body;
            if (result.status === 409 && isBusinessMismatch(body)) {
                // The website made another business current between our request and the question: send ours again.
                void refreshCurrentBusiness(bizId).catch(() => undefined);
            }
            if (result.status === 429 && body?.error === 'assistant_quota_exhausted') {
                const details = (body.details ?? {}) as { reason?: string; used?: number; quota?: number; required_plan?: string | null };
                setExhausted({ reason: details.reason === 'cost_cap' ? 'cost_cap' : 'quota', used: details.used ?? 0, quota: details.quota ?? 0, requiredPlan: details.required_plan ?? null });
                setMessages(history);
                reloadQuota();
                return;
            }
            failed = isBusinessMismatch(body) ? t('assistant.error.businessMismatch') : body?.message || t('assistant.error.generic');
        } else if (result.kind === 'network') {
            failed = t('assistant.error.generic');
        } else if (!result.finished && !failed) {
            // A stream that ends without done or error was cut (network, platform): show it as interrupted.
            failed = t('assistant.error.interrupted');
        }
        if (failed) {
            // A partial answer stays on screen; an empty one is taken back so a retry asks the same question again.
            const kept = answer.length > 0 || drafts.length > 0;
            setMessages(kept ? [...sent, current()] : history);
            setFailure({ message: failed, question: kept ? '' : text });
            reloadQuota();
        }
    }, [bizId, locale, reloadQuota, setUsed, t]);

    /** Updates one draft card wherever it is in the conversation. */
    const updateDraft = useCallback((id: string, change: Partial<DraftCardState>) => {
        setMessages((list) => list.map((message) => (message.drafts?.some((d) => d.id === id)
            ? { ...message, drafts: message.drafts.map((d) => (d.id === id ? { ...d, ...change } : d)) }
            : message)));
    }, []);

    const confirmDraft = useCallback(async (draft: DraftCardState, contact: { phone: string; name: string } | null) => {
        updateDraft(draft.id, { status: 'confirming', error: null });
        try {
            const json = await confirmAssistantDraft(bizId, draft.id, contact);
            if (json?.ok && typeof json.booking_id === 'string') updateDraft(draft.id, { status: 'confirmed', bookingId: json.booking_id });
            else if (json?.error === 'assistant_slot_taken') updateDraft(draft.id, { status: 'slot_taken' });
            else if (json?.error === 'assistant_draft_expired') updateDraft(draft.id, { status: 'expired' });
            else if (json?.error === 'assistant_draft_cancelled') updateDraft(draft.id, { status: 'cancelled' });
            else if (isBusinessMismatch(json)) updateDraft(draft.id, { status: 'error', error: t('assistant.error.businessMismatch') });
            else updateDraft(draft.id, { status: 'error', error: json?.message || t('assistant.draft.error') });
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('assistant.draft.error') });
        }
    }, [bizId, t, updateDraft]);

    /**
     * «Изменить/Отмена»: the card changes only on the server's answer — cancelled or expired → «Отменено»; already
     * booked → «Записано» with the link; busy or a failure → the card stays as it was, with an error line.
     */
    const cancelDraft = useCallback(async (draft: DraftCardState) => {
        updateDraft(draft.id, { pending: true, error: null });
        try {
            const json = await cancelAssistantDraft(bizId, draft.id);
            if (json?.ok && (json.status === 'cancelled' || json.status === 'expired')) {
                updateDraft(draft.id, { status: json.status, pending: false });
                inputRef.current?.focus();
            } else if (json?.error === 'assistant_draft_confirmed') {
                updateDraft(draft.id, { status: 'confirmed', bookingId: json.details?.booking_id ?? null, pending: false });
            } else if (isBusinessMismatch(json)) {
                updateDraft(draft.id, { status: 'error', error: t('assistant.error.businessMismatch'), pending: false });
            } else {
                updateDraft(draft.id, { status: 'error', error: json?.message || t('assistant.draft.cancelFailed'), pending: false });
            }
        } catch {
            updateDraft(draft.id, { status: 'error', error: t('assistant.draft.cancelFailed'), pending: false });
        }
    }, [bizId, t, updateDraft]);

    /** «Спросить другое время»: the question goes into the field, the person sends it (a question counts). */
    const askOther = useCallback((draft: DraftCardState) => {
        setInput(t('assistant.draft.askOtherQuestion', { summary: formatDraftSummary(draft.summary, locale, t) }).slice(0, ASSISTANT_LIMITS.maxQuestionChars));
        inputRef.current?.focus();
    }, [locale, t]);

    const stop = () => {
        stoppedRef.current = true;
        abortRef.current?.abort();
    };

    const clear = () => {
        stoppedRef.current = false;
        abortRef.current?.abort();
        setMessages([]);
        setFailure(null);
        setExhausted(null);
    };

    const openBooking = (bookingId: string) => navigation.navigate('ManageBookingDetails', { bizId, bizName, tz: tz ?? null, bookingId });
    const conversation = () => messages.filter((m) => m.content.length > 0 || m.drafts);

    if (!quota && quotaQuery.isLoading) {
        return (
            <Screen testID="manage-assistant-loading">
                <SkeletonBlock width="60%" height={18} />
                <SkeletonCard lines={3} />
            </Screen>
        );
    }
    if (!quota) {
        const mismatch = isBusinessMismatch(quotaQuery.error);
        const retry = async () => {
            // Another business is current on the server: make this one current again, then read.
            if (mismatch) await refreshCurrentBusiness(bizId).catch(() => undefined);
            void quotaQuery.refetch();
        };
        return (
            <Screen testID={mismatch ? 'manage-assistant-mismatch' : undefined}>
                <ErrorState
                    title={t('assistant.error.title')}
                    message={mismatch ? t('assistant.error.businessMismatch') : t('assistant.error.generic')}
                    onRetry={() => void retry()}
                    retryLabel={mismatch ? t('assistant.error.refresh') : undefined}
                />
            </Screen>
        );
    }
    if (!quota.enabled) {
        return (
            <Screen testID="manage-assistant-unavailable">
                <EmptyState icon="chatbubbles-outline" title={t('assistant.unavailable')} />
            </Screen>
        );
    }

    const left = Math.max(0, quota.quota - quota.used);
    const length = input.trim().length;
    const tooLong = length > ASSISTANT_LIMITS.maxQuestionChars;
    const outOfQuestions = !!exhausted || (quota.quota > 0 && (left === 0 || quota.exhausted_reason !== null));
    const costCapped = exhausted ? exhausted.reason === 'cost_cap' : quota.exhausted_reason === 'cost_cap';
    const planName = (code: string) => (PLANS.has(code) ? t(`assistant.plan.${code}` as MobileI18nKey) : code);
    const send = () => {
        if (!tooLong) void ask(input, conversation());
    };

    const footer = outOfQuestions ? null : (
        <ActionBar
            primary={busy
                ? { title: t('assistant.stop'), onPress: stop, testID: 'assistant-stop' }
                : { title: t('assistant.send'), onPress: send, disabled: !input.trim() || tooLong, testID: 'assistant-send' }}
            testID="assistant-input-bar"
        >
            <FormField
                ref={inputRef}
                label={t('assistant.input.label')}
                value={input}
                onChangeText={setInput}
                placeholder={t('assistant.input.placeholder')}
                multiline
                editable={!busy}
                error={tooLong ? t('assistant.input.counter', { count: length, max: ASSISTANT_LIMITS.maxQuestionChars }) : undefined}
                hint={tooLong ? undefined : t('assistant.input.counter', { count: length, max: ASSISTANT_LIMITS.maxQuestionChars })}
                containerStyle={styles.field}
                testID="assistant-input"
            />
        </ActionBar>
    );

    return (
        <Screen keyboard footer={footer} gap={space.lg} testID="manage-assistant-screen">
            {bizName ? <ScreenIntro>{bizName}</ScreenIntro> : null}
            <Text style={styles.caption}>{t('assistant.description')}</Text>
            <View style={styles.top}>
                <Text style={styles.quota} testID="assistant-remaining">{t('assistant.remaining', { left, quota: quota.quota })}</Text>
                {messages.length > 0 ? (
                    <Button title={t('assistant.clear')} onPress={clear} variant="ghost" size="sm" disabled={busy} testID="assistant-clear" />
                ) : null}
            </View>
            <Text style={styles.caption} testID="assistant-disclaimer">{`${t('assistant.privacy')} ${t('assistant.readOnly')}`}</Text>

            {messages.length === 0 && !outOfQuestions ? (
                <View style={styles.block}>
                    <EmptyState compact icon="chatbubbles-outline" title={t('assistant.empty.title')} message={t('assistant.empty.text')} />
                    <Text style={styles.label}>{t('assistant.suggestions.title')}</Text>
                    <SuggestionChips items={SUGGESTIONS.map((key) => t(key))} onPick={(text) => void ask(text, [])} disabled={busy} testID="assistant-suggestions" />
                </View>
            ) : null}

            {messages.length > 0 ? (
                <View style={styles.block} testID="assistant-messages">
                    {messages.map((message, index) => (
                        message.content || message.role === 'user' || message.drafts ? (
                            <ChatMessageBubble
                                key={index}
                                role={message.role}
                                author={message.role === 'user' ? t('assistant.you') : t('assistant.bot')}
                                text={message.content}
                                testID={`assistant-message-${index}`}
                            >
                                {message.drafts?.map((draft) => (
                                    <AssistantDraftCard
                                        key={draft.id}
                                        draft={draft}
                                        onConfirm={(d, contact) => void confirmDraft(d, contact)}
                                        onCancel={(d) => void cancelDraft(d)}
                                        onAskOther={askOther}
                                        onOpenBooking={openBooking}
                                        bizName={bizName}
                                    />
                                ))}
                            </ChatMessageBubble>
                        ) : null
                    ))}
                </View>
            ) : null}

            {status ? <ChatStatusLine text={status} testID="assistant-status" /> : null}

            {failure ? (
                <Card variant="outlined" padding="md" style={styles.block} testID="assistant-error">
                    <Text style={styles.label} accessibilityRole="alert">{t('assistant.error.title')}</Text>
                    <Text style={styles.caption}>{failure.message}</Text>
                    {failure.question ? (
                        <View style={styles.row}>
                            <Button title={t('assistant.retry')} onPress={() => void ask(failure.question, conversation())} variant="outline" size="sm" disabled={busy} testID="assistant-retry" />
                        </View>
                    ) : null}
                </Card>
            ) : null}

            {outOfQuestions ? (
                <Card variant="outlined" padding="md" style={styles.block} testID="assistant-exhausted">
                    <Text style={styles.label}>{t('assistant.exhausted.title')}</Text>
                    <Text style={styles.caption}>
                        {t(costCapped ? 'assistant.exhausted.costCap' : 'assistant.exhausted.text', {
                            used: exhausted?.used ?? quota.used,
                            quota: exhausted?.quota ?? quota.quota,
                            date: formatDayMonth(quota.resets_at, locale, tz),
                        })}
                        {exhausted?.requiredPlan ? ` ${t('assistant.exhausted.upgrade', { plan: planName(exhausted.requiredPlan) })}` : ''}
                    </Text>
                    <View style={styles.row}>
                        <Button
                            title={t('assistant.exhausted.action')}
                            onPress={() => navigation.navigate('ManageBilling', { bizId, bizName, tz: tz ?? null })}
                            variant="outline"
                            size="sm"
                            testID="assistant-billing"
                        />
                    </View>
                </Card>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, minHeight: 32 },
    quota: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },
    caption: { ...typeScale.caption, color: colors.text.secondary },
    label: { ...typeScale.callout, color: colors.text.primary },
    block: { gap: space.sm },
    row: { flexDirection: 'row' },
    field: { marginBottom: 0 },
});
