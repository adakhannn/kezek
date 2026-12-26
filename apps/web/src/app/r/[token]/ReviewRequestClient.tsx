'use client';

import { formatVisitWhen } from '@shared-client/visitFormat';
import { useId, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import type { ReviewRequestService, ReviewRequestView } from '@/lib/reviewRequests/reviewRequestService';

const COMMENT_MAX = 1000;

type Phase = 'form' | 'submitted' | 'reviewed' | 'invalid';

function serviceName(service: ReviewRequestService | null, locale: 'ru' | 'ky' | 'en') {
    if (!service) return null;
    if (locale === 'ky' && service.name_ky) return service.name_ky;
    if (locale === 'en' && service.name_en) return service.name_en;
    return service.name_ru || null;
}

async function post(path: string, body: Record<string, unknown>): Promise<{ state?: string } | null> {
    try {
        const response = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.ok) return null;
        return payload.data ?? null;
    } catch {
        return null;
    }
}

/**
 * Five stars, an optional comment, «Отправить», the thank-you state and «Больше не присылать»
 * (docs/REVIEW_REQUESTS.md). An invalid link shows one neutral message whatever the reason.
 */
export function ReviewRequestClient({ token, initial }: { token: string; initial: ReviewRequestView }) {
    const { t, locale } = useLanguage();
    const commentId = useId();
    const [phase, setPhase] = useState<Phase>(initial.state === 'open' ? 'form' : initial.state);
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [optOut, setOptOut] = useState<'idle' | 'busy' | 'done'>('idle');

    async function submit() {
        if (rating < 1) {
            setError(t('ratings.reviewRequest.chooseRating', 'Выберите оценку от 1 до 5'));
            return;
        }
        if ([...comment.trim()].length > COMMENT_MAX) {
            setError(t('ratings.reviewRequest.commentTooLong', 'Комментарий длиннее 1000 символов'));
            return;
        }
        setBusy(true);
        setError(null);
        const result = await post('/api/review-requests/submit', { token, rating, comment: comment.trim() || null });
        setBusy(false);
        if (!result) {
            setError(t('ratings.reviewRequest.error', 'Не удалось отправить. Попробуйте ещё раз.'));
            return;
        }
        setPhase(result.state === 'submitted' ? 'submitted' : result.state === 'reviewed' ? 'reviewed' : 'invalid');
    }

    async function stopRequests() {
        setOptOut('busy');
        const result = await post('/api/review-requests/opt-out', { token });
        if (result?.state === 'opted_out') {
            setOptOut('done');
            return;
        }
        setOptOut('idle');
        if (result?.state === 'invalid') setPhase('invalid');
        else setError(t('ratings.reviewRequest.error', 'Не удалось отправить. Попробуйте ещё раз.'));
    }

    if (phase === 'invalid' || initial.state === 'invalid') {
        return (
            <div className="mx-auto w-full max-w-[32rem] px-4 py-10">
                <Card tone="client" variant="elevated" padding="lg" data-testid="review-request-invalid">
                    <h1 className="type-section-title text-[var(--text-primary)]">{t('ratings.reviewRequest.invalidTitle', 'Ссылка больше не действует')}</h1>
                    <p className="type-body mt-2 text-[var(--text-secondary)]">{t('ratings.reviewRequest.invalidHint', 'Возможно, она устарела или отзыв уже оставлен.')}</p>
                    <Link href="/" className="type-label mt-4 inline-block text-[var(--accent)] underline hover:no-underline">
                        {t('ratings.reviewRequest.toHome', 'На главную')}
                    </Link>
                </Card>
            </div>
        );
    }

    const service = serviceName(initial.service, locale);
    const subtitle = service && initial.staffName
        ? t('ratings.reviewRequest.withMaster', '{service} · мастер {master}').replace('{service}', service).replace('{master}', initial.staffName)
        : service ?? initial.staffName;
    const when = formatVisitWhen(initial.startAt, initial.endAt, locale, initial.timezone);

    return (
        <div className="mx-auto w-full max-w-[32rem] px-4 py-10">
            <Card tone="client" variant="elevated" padding="lg" data-testid="review-request">
                <p className="type-caption text-[var(--text-secondary)]">{[initial.businessName, initial.branchName].filter(Boolean).join(' · ')}</p>
                <h1 className="type-section-title mt-1 text-[var(--text-primary)]">{t('ratings.reviewRequest.title', 'Как прошёл визит?')}</h1>
                {subtitle ? <p className="type-body mt-2 text-[var(--text-primary)]">{subtitle}</p> : null}
                <p className="type-caption mt-1 text-[var(--text-secondary)]">{when}</p>

                {phase === 'submitted' || phase === 'reviewed' ? (
                    <div className="mt-5" data-testid="review-request-thanks">
                        <AlertBanner
                            variant="success"
                            title={phase === 'submitted' ? t('ratings.reviewRequest.thanks', 'Спасибо за отзыв!') : undefined}
                            message={phase === 'submitted'
                                ? t('ratings.reviewRequest.thanksHint', 'Он поможет другим клиентам выбрать мастера.')
                                : t('ratings.reviewRequest.reviewed', 'Отзыв об этом визите уже оставлен. Спасибо!')}
                        />
                    </div>
                ) : (
                    <div className="mt-5 space-y-4">
                        {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                        <fieldset>
                            <legend className="type-label text-[var(--text-primary)]">{t('ratings.reviewRequest.ratingLabel', 'Ваша оценка')}</legend>
                            <div className="mt-2 flex gap-1" role="radiogroup">
                                {[1, 2, 3, 4, 5].map(value => (
                                    <button
                                        key={value}
                                        type="button"
                                        role="radio"
                                        aria-checked={rating === value}
                                        aria-label={t('ratings.reviewRequest.starLabel', '{count} из 5').replace('{count}', String(value))}
                                        onClick={() => { setRating(value); setError(null); }}
                                        className={`h-11 w-11 rounded-[var(--radius-chip)] text-3xl leading-none transition-colors ${value <= rating ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'} hover:text-[var(--text-secondary)]`}
                                        data-testid={`review-star-${value}`}
                                    >
                                        ★
                                    </button>
                                ))}
                            </div>
                        </fieldset>
                        <div className="space-y-1">
                            <label htmlFor={commentId} className="type-label block text-[var(--text-primary)]">
                                {t('ratings.reviewRequest.comment', 'Комментарий (необязательно)')}
                            </label>
                            <textarea
                                id={commentId}
                                className="min-h-[96px] py-2 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                                value={comment}
                                maxLength={COMMENT_MAX}
                                onChange={event => setComment(event.target.value)}
                                placeholder={t('ratings.reviewRequest.commentPlaceholder', 'Что понравилось, что можно улучшить?')}
                                data-testid="review-comment"
                            />
                            <p className="type-caption text-[var(--text-secondary)]">{t('ratings.reviewRequest.commentHint', 'Комментарий увидит только заведение.')}</p>
                        </div>
                        <Button onClick={() => void submit()} isLoading={busy} fullWidth data-testid="review-submit">
                            {t('ratings.reviewRequest.submit', 'Отправить')}
                        </Button>
                    </div>
                )}

                <div className="mt-6 border-t border-[var(--border-subtle)] pt-4">
                    {optOut === 'done' ? (
                        <p className="type-caption text-[var(--text-secondary)]" data-testid="review-opted-out">
                            {t('ratings.reviewRequest.optedOut', 'Готово: просьбы об отзывах больше не придут.')}
                        </p>
                    ) : (
                        <>
                            <Button variant="ghost" size="sm" onClick={() => void stopRequests()} isLoading={optOut === 'busy'} data-testid="review-opt-out">
                                {t('ratings.reviewRequest.optOut', 'Больше не присылать')}
                            </Button>
                            <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('ratings.reviewRequest.optOutHint', 'Kelchi больше не будет просить вас об отзывах.')}</p>
                        </>
                    )}
                </div>
            </Card>
        </div>
    );
}
