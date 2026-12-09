'use client';

import { useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import type { AccountDeletionBlocker } from '@/lib/accountDeletionService';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Blocker = AccountDeletionBlocker;
type State = {
    request: { status: string; requested_at: string; scheduled_for: string } | null;
    blockers: Blocker[];
    eligible: boolean;
};

export function AccountDeletionPanel() {
    const { locale, t } = useLanguage();
    const [state, setState] = useState<State | null>(null);
    const [confirmation, setConfirmation] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // load() also runs from the mount effect, which must not run again on a language switch.
    const tRef = useRef(t);
    useEffect(() => {
        tRef.current = t;
    }, [t]);

    async function load() {
        const t = tRef.current;
        const response = await fetch('/api/account/deletion', { cache: 'no-store' });
        const payload = (await response.json()) as { ok?: boolean; data?: State; message?: string };
        if (!response.ok || !payload.ok || !payload.data) throw new Error(payload.message || t('cabinet.profile.deletion.error.check', 'Не удалось проверить возможность удаления'));
        setState(payload.data);
    }

    useEffect(() => {
        load().catch((loadError) => {
            const t = tRef.current;
            setError(loadError instanceof Error ? loadError.message : t('cabinet.profile.deletion.error.load', 'Ошибка загрузки'));
        });
    }, []);

    async function requestDeletion() {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch('/api/account/deletion', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ confirmation }),
            });
            const payload = (await response.json()) as { ok?: boolean; message?: string };
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('cabinet.profile.deletion.error.request', 'Не удалось запросить удаление'));
            setConfirmation('');
            await load();
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : t('cabinet.profile.deletion.error.requestFailed', 'Ошибка запроса удаления'));
        } finally {
            setBusy(false);
        }
    }

    async function cancelDeletion() {
        setBusy(true);
        setError(null);
        try {
            const response = await fetch('/api/account/deletion', { method: 'DELETE' });
            const payload = (await response.json()) as { ok?: boolean; message?: string };
            if (!response.ok || !payload.ok) throw new Error(payload.message || t('cabinet.profile.deletion.error.cancel', 'Не удалось отменить удаление'));
            await load();
        } catch (cancelError) {
            setError(cancelError instanceof Error ? cancelError.message : t('cabinet.profile.deletion.error.cancelFailed', 'Ошибка отмены удаления'));
        } finally {
            setBusy(false);
        }
    }

    const pending = state?.request?.status === 'pending';
    // A request that met a blocker on its due date is not retried by itself (accountDeletionService).
    const notDone = state?.request?.status === 'blocked';
    const requestedAt = state?.request
        ? formatLocalizedDate(new Date(state.request.requested_at), locale, { dateStyle: 'medium' })
        : null;
    const confirmationPhrase = t('cabinet.profile.deletion.confirmationPhrase', 'УДАЛИТЬ');
    const scheduledFor = state?.request
        ? formatLocalizedDate(new Date(state.request.scheduled_for), locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
        })
        : null;
    const blockerMessage = (blocker: Blocker) => t(
        `cabinet.profile.deletion.blocker.${blocker.code}`,
        blocker.message,
    );

    return (
        <Card tone="client" variant="outlined" padding="lg" className="space-y-4 border-[color:color-mix(in_srgb,var(--status-danger)_35%,transparent)]">
            <div>
                <h3 className="type-section-title text-[var(--status-danger)]">{t('cabinet.profile.deletion.title', 'Удаление аккаунта')}</h3>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">
                    {t('cabinet.profile.deletion.description', 'После запроса у вас будет 7 дней на отмену. Затем личные данные и способы входа будут удалены, а история завершённых записей — обезличена.')}
                </p>
            </div>

            {error ? <AlertBanner variant="danger" message={error} onClose={() => setError(null)} /> : null}

            {pending ? (
                <AlertBanner
                    variant="warning"
                    title={t('cabinet.profile.deletion.pending.title', 'Аккаунт ожидает удаления')}
                    message={t('cabinet.profile.deletion.pending.message', `Удаление запланировано на ${scheduledFor}. До этого момента запрос можно отменить.`).replace('{date}', scheduledFor ?? '')}
                    action={<Button type="button" size="sm" variant="outline" onClick={cancelDeletion} isLoading={busy}>{t('cabinet.profile.deletion.cancel', 'Отменить удаление')}</Button>}
                />
            ) : (
                <>
                    {notDone ? (
                        <AlertBanner
                            variant="warning"
                            title={t('cabinet.profile.deletion.notDone.title', 'Аккаунт не удалён')}
                            message={t('cabinet.profile.deletion.notDone.message', 'Запрос на удаление от {date} не выполнен: в назначенный день у аккаунта было то, что мешает удалению, — бизнес, роль, карточка сотрудника или будущая запись. Сам запрос больше не повторится. Устраните причины и запросите удаление снова.').replace('{date}', requestedAt ?? '')}
                        />
                    ) : null}
                    {state?.blockers?.length ? (
                        <div className="rounded-[var(--radius-card)] bg-[var(--status-warning-soft)] p-4 text-[var(--text-primary)]">
                            <p className="type-label">{t('cabinet.profile.deletion.blocked.title', 'Сейчас удалить аккаунт нельзя:')}</p>
                            <ul className="type-caption mt-2 list-disc space-y-1 pl-5">
                                {state.blockers.map((blocker) => <li key={blocker.code}>{blockerMessage(blocker)} ({blocker.count})</li>)}
                            </ul>
                        </div>
                    ) : null}

                    <Input
                        label={t('cabinet.profile.deletion.confirmation.label', 'Подтверждение')}
                        value={confirmation}
                        onChange={(event) => setConfirmation(event.target.value)}
                        placeholder={t('cabinet.profile.deletion.confirmation.placeholder', `Введите ${confirmationPhrase}`).replace('{phrase}', confirmationPhrase)}
                        disabled={!state?.eligible || busy}
                    />
                    <div className="flex justify-end">
                        <Button
                            type="button"
                            variant="danger"
                            onClick={requestDeletion}
                            disabled={!state?.eligible || confirmation !== confirmationPhrase}
                            isLoading={busy}
                        >
                            {t('cabinet.profile.deletion.request', 'Запросить удаление аккаунта')}
                        </Button>
                    </div>
                </>
            )}
        </Card>
    );
}
