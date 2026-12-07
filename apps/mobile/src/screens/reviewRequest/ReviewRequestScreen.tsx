import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery } from '@tanstack/react-query';
import { formatVisitWhen } from '@shared-client/visitFormat';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import MotionPressable from '../../components/ui/MotionPressable';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonCard } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { selectionHaptic } from '../../lib/haptics';
import type { RootStackParamList } from '../../navigation/types';
import { REVIEW_COMMENT_MAX, reviewRequestApi, reviewServiceName, type ReviewRequestView } from './reviewRequestApi';

type Phase = 'form' | 'submitted' | 'reviewed' | 'invalid';
const RATINGS = [1, 2, 3, 4, 5] as const;

/**
 * «Как прошёл визит?» from a review request push or the /r/<token> link (docs/REVIEW_REQUESTS.md), as the
 * website's /r/<token> page: five stars, an optional comment, the thank-you state and «Больше не присылать».
 * No sign-in: the link itself is the permission, so guests can answer too.
 */
export default function ReviewRequestScreen() {
    const route = useRoute<RouteProp<RootStackParamList, 'ReviewRequest'>>();
    const token = route.params?.token ?? '';
    const { t } = useLanguage();
    const query = useQuery({
        queryKey: ['review-request', token],
        queryFn: () => reviewRequestApi.view(token),
        // The first view marks the link as opened; a later visit of this screen reads it again.
        staleTime: 0,
    });

    if (query.isLoading) {
        return (
            <Screen testID="review-request-loading">
                <SkeletonCard lines={4} />
            </Screen>
        );
    }
    if (query.error || !query.data) {
        return (
            <Screen>
                <ErrorState
                    title={t('ratings.reviewRequest.title')}
                    message={t('ratings.reviewRequest.loadError')}
                    onRetry={() => void query.refetch()}
                    testID="review-request-error"
                />
            </Screen>
        );
    }
    return <ReviewRequestContent key={token} token={token} view={query.data} />;
}

function InvalidLink() {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    return (
        <Screen testID="review-request-invalid">
            <EmptyState
                icon="link-outline"
                title={t('ratings.reviewRequest.invalidTitle')}
                message={t('ratings.reviewRequest.invalidHint')}
                action={<Button title={t('ratings.reviewRequest.toHome')} onPress={() => navigation.navigate('Main', { screen: 'Home' })} variant="outline" />}
            />
        </Screen>
    );
}

function ReviewRequestContent({ token, view }: { token: string; view: ReviewRequestView }) {
    const { t, locale } = useLanguage();
    const [phase, setPhase] = useState<Phase>(view.state === 'open' ? 'form' : view.state);
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [optedOut, setOptedOut] = useState(false);

    const submit = useMutation({
        mutationFn: () => reviewRequestApi.submit(token, rating, comment),
        onSuccess: (state) => setPhase(state),
        onError: () => setError(t('ratings.reviewRequest.error')),
    });
    const optOut = useMutation({
        mutationFn: () => reviewRequestApi.optOut(token),
        onSuccess: (state) => {
            if (state === 'opted_out') setOptedOut(true);
            else setPhase('invalid');
        },
        onError: () => setError(t('ratings.reviewRequest.error')),
    });

    if (phase === 'invalid' || view.state === 'invalid') return <InvalidLink />;

    const send = () => {
        if (rating < 1) {
            setError(t('ratings.reviewRequest.chooseRating'));
            return;
        }
        if ([...comment.trim()].length > REVIEW_COMMENT_MAX) {
            setError(t('ratings.reviewRequest.commentTooLong'));
            return;
        }
        setError(null);
        submit.mutate();
    };

    const service = reviewServiceName(view.service, locale);
    const subtitle = service && view.staffName
        ? t('ratings.reviewRequest.withMaster', { service, master: view.staffName })
        : service ?? view.staffName;
    const place = [view.businessName, view.branchName].filter(Boolean).join(' · ');
    const when = formatVisitWhen(view.startAt, view.endAt, locale, view.timezone);
    const done = phase === 'submitted' || phase === 'reviewed';

    return (
        <Screen keyboard testID="review-request-screen">
            <Card variant="plain" padding="md" style={styles.visit}>
                {place ? <Text style={styles.place}>{place}</Text> : null}
                <Text style={styles.title} accessibilityRole="header">{t('ratings.reviewRequest.title')}</Text>
                {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
                <Text style={styles.place}>{when}</Text>
            </Card>

            {done ? (
                <View testID="review-request-thanks">
                    <FeedbackBanner
                        variant="success"
                        title={phase === 'submitted' ? t('ratings.reviewRequest.thanks') : undefined}
                        message={t(phase === 'submitted' ? 'ratings.reviewRequest.thanksHint' : 'ratings.reviewRequest.reviewed')}
                    />
                </View>
            ) : (
                <>
                    {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                    <Section title={t('ratings.reviewRequest.ratingLabel')}>
                        <View style={styles.stars} accessibilityRole="radiogroup">
                            {RATINGS.map((value) => {
                                const active = value <= rating;
                                return (
                                    <MotionPressable
                                        key={value}
                                        onPress={() => {
                                            selectionHaptic();
                                            setRating(value);
                                            setError(null);
                                        }}
                                        style={styles.star}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected: value === rating, checked: value === rating }}
                                        accessibilityLabel={t('ratings.reviewRequest.starLabel', { count: value })}
                                        testID={`review-star-${value}`}
                                    >
                                        <Ionicons
                                            name={active ? 'star' : 'star-outline'}
                                            size={32}
                                            color={active ? colors.tone.warning.fg : colors.text.tertiary}
                                        />
                                    </MotionPressable>
                                );
                            })}
                        </View>
                    </Section>
                    <FormField
                        label={t('ratings.reviewRequest.comment')}
                        value={comment}
                        onChangeText={setComment}
                        placeholder={t('ratings.reviewRequest.commentPlaceholder')}
                        hint={t('ratings.reviewRequest.commentHint')}
                        multiline
                        maxLength={REVIEW_COMMENT_MAX}
                        editable={!submit.isPending}
                        testID="review-comment"
                    />
                    <Button
                        title={t('ratings.reviewRequest.submit')}
                        onPress={send}
                        loading={submit.isPending}
                        disabled={submit.isPending}
                        fullWidth
                        testID="review-submit"
                    />
                </>
            )}

            <View style={styles.optOut}>
                {optedOut ? (
                    <Text style={styles.hint} accessibilityLiveRegion="polite" testID="review-opted-out">
                        {t('ratings.reviewRequest.optedOut')}
                    </Text>
                ) : (
                    <>
                        <Button
                            title={t('ratings.reviewRequest.optOut')}
                            onPress={() => optOut.mutate()}
                            loading={optOut.isPending}
                            disabled={optOut.isPending}
                            variant="ghost"
                            size="sm"
                            accessibilityHint={t('ratings.reviewRequest.optOutHint')}
                            testID="review-opt-out"
                        />
                        <Text style={styles.hint}>{t('ratings.reviewRequest.optOutHint')}</Text>
                    </>
                )}
            </View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    visit: { gap: space.xxs },
    place: { ...typeScale.caption, color: colors.text.secondary },
    title: { ...typeScale.title, color: colors.text.primary },
    subtitle: { ...typeScale.body, color: colors.text.primary },
    stars: { flexDirection: 'row', gap: space.xs },
    star: { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
    optOut: { gap: space.xxs, alignItems: 'flex-start', marginTop: space.md },
    hint: { ...typeScale.caption, color: colors.text.secondary },
});
