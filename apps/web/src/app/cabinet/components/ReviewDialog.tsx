// apps/web/src/app/cabinet/components/ReviewDialog.tsx
'use client';

import { useState, useEffect, useId } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Dialog } from '@/components/ui/Dialog';
import { buttonStyles } from '@/components/ui/buttonStyles';

type ReviewDialogProps = {
    bookingId: string;
    onClose: () => void;
    existingReview?: { id: string; rating: number; comment: string | null } | null;
    onReviewCreated?: (review: { id: string; rating: number; comment: string | null }) => void;
};

export default function ReviewDialog({
                                         bookingId, onClose, existingReview, onReviewCreated,
                                     }: ReviewDialogProps) {
    const { t } = useLanguage();
    const ratingId = useId();
    const commentId = useId();
    const [rating, setRating] = useState(5);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        if (existingReview) {
            setRating(existingReview.rating);
            setComment(existingReview.comment || '');
        }
    }, [existingReview]);

    async function submit() {
        setBusy(true); setErr(null);
        try {
            if (existingReview) {
                // Обновление существующего отзыва
                const r = await fetch('/api/reviews/update', {
                    method: 'POST',
                    headers: { 'content-type':'application/json' },
                    body: JSON.stringify({ review_id: existingReview.id, rating, comment }),
                });
                const j = await r.json().catch(() => ({ ok: false }));
                if (!j.ok) {
                    setBusy(false);
                    return setErr(t('cabinet.review.error.update', 'Не удалось обновить отзыв'));
                }
                // Обновляем состояние через callback
                if (onReviewCreated) {
                    onReviewCreated({
                        id: existingReview.id,
                        rating,
                        comment: comment || null,
                    });
                }
            } else {
                // Создание нового отзыва (API автоматически обновит существующий, если он есть)
                const r = await fetch('/api/reviews/create', {
                    method: 'POST',
                    headers: { 'content-type':'application/json' },
                    body: JSON.stringify({ booking_id: bookingId, rating, comment }),
                });
                const j = await r.json().catch(() => ({ ok: false }));
                if (!j.ok) {
                    setBusy(false);
                    // Если отзыв уже существует, показываем понятное сообщение и обновляем состояние
                    if (j.error === 'conflict') {
                        setErr(t('cabinet.review.error.alreadyExists', 'Отзыв для этой записи уже существует. Обновляю страницу...'));
                        setTimeout(() => {
                            window.location.reload();
                        }, 1000);
                        return;
                    }
                    if (j.error === 'forbidden') {
                        return setErr(t('cabinet.review.error.notAllowed', 'Отзыв можно оставить только после визита'));
                    }
                    return setErr(t('cabinet.review.error.submit', 'Не удалось отправить отзыв'));
                }
                
                // Если отзыв был создан или обновлен, вызываем callback для оптимистичного обновления
                if (j.data?.id && onReviewCreated) {
                    onReviewCreated({
                        id: j.data.id,
                        rating,
                        comment: comment || null,
                    });
                }
            }
            onClose();
            // Перезагружаем страницу для синхронизации с сервером
            setTimeout(() => {
                window.location.reload();
            }, 300);
        } finally {
            setBusy(false);
        }
    }

    return (
        <Dialog
            open
            onClose={onClose}
            title={existingReview ? t('cabinet.review.edit', 'Редактировать отзыв') : t('cabinet.review.create', 'Оставить отзыв')}
            description={t('cabinet.review.description', 'Оцените визит и, при желании, напишите пару слов для владельца.')}
            size="sm"
            variant="sheet"
        >
            <div className="space-y-4">
                {err ? <AlertBanner variant="danger" message={err} compact /> : null}

                {/* Оценка */}
                <div className="space-y-1">
                    <label htmlFor={ratingId} className="kz-type-label block text-[var(--text-primary)]">
                        {t('cabinet.review.rating', 'Оценка')}
                    </label>
                    <select
                        id={ratingId}
                        className="min-h-11 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        value={rating}
                        onChange={(e) => setRating(Number(e.target.value))}
                    >
                        {[5, 4, 3, 2, 1].map((n) => (
                            <option key={n} value={n}>
                                {n} ★
                            </option>
                        ))}
                    </select>
                </div>

                {/* Комментарий */}
                <div className="space-y-1">
                    <label htmlFor={commentId} className="kz-type-label block text-[var(--text-primary)]">
                        {t('cabinet.review.comment', 'Комментарий')} <span className="font-normal text-[var(--text-secondary)]">({t('cabinet.review.optional', 'опционально')})</span>
                    </label>
                    <textarea
                        id={commentId}
                        className="min-h-[96px] py-2 w-full rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-card)] px-3 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder={t('cabinet.review.commentPlaceholder', 'Что понравилось, что можно улучшить?')}
                    />
                    <p className="kz-type-caption text-[var(--text-secondary)]">
                        {t('cabinet.review.commentHint', 'Комментарий увидит только владелец заведения. Он помогает улучшать сервис.')}
                    </p>
                </div>

                {/* Кнопки */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                        type="button"
                        onClick={onClose}
                        className={buttonStyles({ variant: 'outline', size: 'lg', fullWidth: true })}
                    >
                        {t('cabinet.review.cancel', 'Отмена')}
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={submit}
                        className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}
                    >
                        {busy
                            ? existingReview
                                ? t('cabinet.review.updating', 'Обновляю…')
                                : t('cabinet.review.sending', 'Отправляю…')
                            : existingReview
                            ? t('cabinet.review.update', 'Обновить отзыв')
                            : t('cabinet.review.submit', 'Отправить отзыв')}
                    </button>
                </div>
            </div>
        </Dialog>
    );
}


