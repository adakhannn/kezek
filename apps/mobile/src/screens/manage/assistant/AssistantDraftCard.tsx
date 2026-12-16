import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isPhoneIncomplete, phoneToSend } from '@shared-client/phoneInput';

import Button from '../../../components/ui/Button';
import FormField from '../../../components/ui/FormField';
import PhoneField from '../../../components/ui/PhoneField';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { draftNameOk, formatDraftSummary } from '../../../lib/assistant/draftFormat';
import type { DraftSummary } from '../../../lib/assistant/sse';

/**
 * A booking draft of «Помощник» (docs/assistant/ASSISTANT.md §v2), as the website's AssistantDraftCard. The assistant
 * only prepared it: the booking is created when the person presses «Записать» here. A new client's name and phone are
 * typed here and go to the confirm route only, never to the assistant.
 */
export type DraftStatus = 'proposed' | 'confirming' | 'confirmed' | 'slot_taken' | 'expired' | 'cancelled' | 'error';

export type DraftCardState = {
    id: string;
    expires_at: string;
    summary: DraftSummary;
    status: DraftStatus;
    bookingId?: string | null;
    error?: string | null;
    /** A cancel is on its way: the card keeps its state until the server answers. */
    pending?: boolean;
};

export function AssistantDraftCard(props: {
    draft: DraftCardState;
    onConfirm: (draft: DraftCardState, contact: { phone: string; name: string } | null) => void;
    onCancel: (draft: DraftCardState) => void;
    onAskOther: (draft: DraftCardState) => void;
    onOpenBooking: (bookingId: string) => void;
    /** The business the booking goes to: named on the card, so «Записать» is never pressed for the wrong one. */
    bizName?: string | null;
    now?: () => number;
}) {
    const { t, locale } = useLanguage();
    const { draft } = props;
    const [phone, setPhone] = useState('');
    // A new client's full name: the model's text is only the starting value, the booking gets what the person confirms.
    const [name, setName] = useState(draft.summary.client.full_name ?? draft.summary.client.name ?? '');
    // One «Записать» per press even before the parent re-renders the card as confirming.
    const sent = useRef(false);
    useEffect(() => {
        if (draft.status !== 'confirming') sent.current = false;
    }, [draft.status]);
    const [touched, setTouched] = useState(false);
    const [, setTick] = useState(0);
    // Re-render when the draft runs out, so an open card turns «expired» without a tap.
    useEffect(() => {
        if (draft.status !== 'proposed') return undefined;
        const left = Date.parse(draft.expires_at) - Date.now();
        if (!(left > 0)) return undefined;
        const timer = setTimeout(() => setTick((n) => n + 1), Math.min(left + 500, 2_147_000_000));
        return () => clearTimeout(timer);
    }, [draft.status, draft.expires_at]);

    const now = (props.now ?? Date.now)();
    const status: DraftStatus = (draft.status === 'proposed' || draft.status === 'error') && Date.parse(draft.expires_at) <= now ? 'expired' : draft.status;
    const isNew = draft.summary.client.new;
    const open = status === 'proposed' || status === 'error';
    const phoneValid = !isNew || (!!phone.trim() && !isPhoneIncomplete(phone));
    const nameValid = !isNew || draftNameOk(name);

    const confirm = () => {
        setTouched(true);
        if (!phoneValid || !nameValid || sent.current || draft.pending) return;
        sent.current = true;
        props.onConfirm(draft, isNew ? { phone: phoneToSend(phone), name: name.trim().replace(/\s+/g, ' ') } : null);
    };

    return (
        <View style={styles.card} testID="assistant-draft" accessibilityLabel={t('assistant.draft.title')}>
            <Text style={styles.caption}>{t('assistant.draft.title')}</Text>
            {props.bizName ? (
                <Text style={styles.caption} testID="assistant-draft-business">{t('assistant.draft.business', { name: props.bizName })}</Text>
            ) : null}
            <Text style={styles.summary} testID="assistant-draft-summary">{formatDraftSummary(draft.summary, locale, t)}</Text>

            {open && isNew ? (
                <View>
                    <FormField
                        label={t('assistant.draft.nameLabel')}
                        value={name}
                        onChangeText={setName}
                        maxLength={60}
                        autoComplete="off"
                        error={touched && !nameValid ? t('assistant.draft.nameInvalid') : undefined}
                        testID="assistant-draft-name"
                    />
                    <PhoneField
                        label={t('assistant.draft.phoneLabel')}
                        value={phone}
                        onChangeText={setPhone}
                        autoComplete="off"
                        hint={t('assistant.draft.phoneHint')}
                        error={touched && !phoneValid ? t('ui.phone.invalid') : undefined}
                        testID="assistant-draft-phone"
                    />
                </View>
            ) : null}

            {status === 'error' && draft.error ? (
                <Text style={styles.danger} accessibilityRole="alert" testID="assistant-draft-error">{draft.error}</Text>
            ) : null}

            {open ? (
                <>
                    <Text style={styles.caption}>{t('assistant.draft.notice')}</Text>
                    <View style={styles.actions}>
                        <Button
                            title={t('assistant.draft.confirm')}
                            onPress={confirm}
                            size="sm"
                            disabled={!!draft.pending || (isNew && (!phone.trim() || !name.trim()))}
                            testID="assistant-draft-confirm"
                        />
                        <Button
                            title={t('assistant.draft.change')}
                            onPress={() => props.onCancel(draft)}
                            size="sm"
                            variant="outline"
                            loading={!!draft.pending}
                            disabled={!!draft.pending}
                            testID="assistant-draft-cancel"
                        />
                    </View>
                </>
            ) : null}
            {status === 'confirming' ? (
                <Text style={styles.caption} accessibilityRole="text" accessibilityLiveRegion="polite" testID="assistant-draft-confirming">
                    {t('assistant.draft.confirming')}
                </Text>
            ) : null}
            {status === 'confirmed' ? (
                <View style={styles.actions} testID="assistant-draft-confirmed">
                    <Text style={styles.done} accessibilityLiveRegion="polite">{t('assistant.draft.confirmed')}</Text>
                    {draft.bookingId ? (
                        <Button
                            title={t('assistant.draft.open')}
                            onPress={() => props.onOpenBooking(draft.bookingId as string)}
                            size="sm"
                            variant="ghost"
                            testID="assistant-draft-open"
                        />
                    ) : null}
                </View>
            ) : null}
            {status === 'slot_taken' ? (
                <View style={styles.block}>
                    <Text style={styles.danger} accessibilityRole="alert">{t('assistant.draft.slotTaken')}</Text>
                    <View style={styles.actions}>
                        <Button
                            title={t('assistant.draft.askOther')}
                            onPress={() => props.onAskOther(draft)}
                            size="sm"
                            variant="outline"
                            testID="assistant-draft-ask-other"
                        />
                    </View>
                </View>
            ) : null}
            {status === 'expired' ? <Text style={styles.caption} testID="assistant-draft-expired">{t('assistant.draft.expired')}</Text> : null}
            {status === 'cancelled' ? <Text style={styles.caption} testID="assistant-draft-cancelled">{t('assistant.draft.cancelled')}</Text> : null}
        </View>
    );
}

const styles = StyleSheet.create({
    card: {
        marginTop: space.sm,
        gap: space.sm,
        padding: space.md,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.strong,
        backgroundColor: colors.surface.elevated,
    },
    caption: { ...typeScale.caption, color: colors.text.secondary },
    summary: { ...typeScale.bodyStrong, color: colors.text.primary },
    danger: { ...typeScale.caption, color: colors.tone.danger.fg },
    done: { ...typeScale.bodyStrong, color: colors.tone.success.fg },
    block: { gap: space.sm },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
});
