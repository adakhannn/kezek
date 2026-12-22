'use client';


import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { PublicContactActions } from '@/components/business/PublicContactActions';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { type PublicContactFields, resolvePublicContacts } from '@/lib/businessContacts';

type Props = {
    biz: PublicContactFields & { name: string };
    /** The owner or a manager of this business looks at the page: show the way to the launch steps. */
    isManager?: boolean;
};

/**
 * The public page of a business nobody can book yet (package 3): a calm «getting ready» state
 * instead of empty sections, zero counters and «Нет активных филиалов». The business is not in
 * the catalog; the page stays reachable by its link so the owner can preview it.
 */
export function BusinessNotReady({ biz, isManager = false }: Props) {
    const { t } = useLanguage();
    const contacts = resolvePublicContacts(biz);

    return (
        <div className="min-h-[60vh]">
            <div className="mx-auto flex w-full max-w-[42rem] flex-col gap-6 px-4 py-10 sm:px-6">
                <Card tone="client" variant="elevated" padding="lg" data-testid="business-not-ready">
                    <div className="space-y-4">
                        <Badge variant="neutral">{t('business.notReady.badge', 'Готовится к записи')}</Badge>
                        <h1 className="break-words text-[1.375rem] font-bold leading-7 tracking-[-0.01em] text-[var(--text-primary)]">{biz.name}</h1>
                        <div className="space-y-2">
                            <h2 className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">
                                {t('business.notReady.title', 'Онлайн-запись здесь ещё не открыта')}
                            </h2>
                            <p className="type-body text-[var(--text-secondary)]">
                                {t('business.notReady.description', 'Скоро здесь можно будет выбрать услугу, мастера и время. Загляните позже.')}
                            </p>
                        </div>
                        {contacts.source !== 'none' ? (
                            <div className="space-y-2">
                                <p className="type-caption text-[var(--text-secondary)]">
                                    {t('business.notReady.contactsHint', 'А пока вы можете связаться напрямую.')}
                                </p>
                                <PublicContactActions contacts={contacts} compact />
                            </div>
                        ) : null}
                        <Link href="/" className={buttonStyles({ variant: 'ghost', size: 'md' })}>
                            {t('business.cta.backToCatalog', 'Вернуться в каталог')}
                        </Link>
                    </div>
                </Card>

                {isManager ? (
                    <Card tone="client" variant="outlined" padding="lg" data-testid="business-not-ready-owner">
                        <div className="space-y-3">
                            <h2 className="type-label text-[var(--text-primary)]">
                                {t('business.notReady.ownerTitle', 'Так клиенты видят вашу страницу')}
                            </h2>
                            <p className="type-body text-[var(--text-secondary)]">
                                {t('business.notReady.ownerDescription', 'Ваш бизнес появится в каталоге и примет первую запись, когда вы закончите шаги запуска.')}
                            </p>
                            <Link href="/dashboard" className={buttonStyles({ variant: 'primary', size: 'md' })}>
                                {t('business.notReady.ownerAction', 'Открыть шаги запуска')}
                            </Link>
                        </div>
                    </Card>
                ) : null}
            </div>
        </div>
    );
}
