import type { Metadata } from 'next';
import Link from 'next/link';

import { PricingPlans } from './PricingPlans';

import { getServerLocale, getT } from '@/app/_components/i18n/server';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { aiCountText } from '@/lib/billing/aiQuotaText';
import { taxWording } from '@/lib/billing/billingFormat';
import { BUSINESS_OFFER_PATH, PRICING_PATH, TARIFF_RULES_PATH } from '@/lib/billing/billingLinks';
import { BILLING_PAGE_HREF } from '@/lib/billing/planUpgrade';
import { readPublicPlanCatalog, type AiQuotas } from '@/lib/billing/publicCatalog';
import { receptionConfigured } from '@/lib/reception/config';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { telegramAssistantReady } from '@/lib/telegramAssistant/config';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
    const t = await getT();
    const title = t('pricing.meta.title', 'Тарифы Kezek для бизнеса и мастеров');
    const description = t('pricing.meta.description', 'Онлайн-запись бесплатно на любом тарифе. Студия, Салон и Сеть — финансы, акции, пакеты визитов и WhatsApp-уведомления. Цены в сомах, оплата по счёту.');
    const url = `${getPublicSiteOrigin()}${PRICING_PATH}`;
    return {
        title,
        description,
        alternates: { canonical: url },
        openGraph: { title, description, url, type: 'website', siteName: 'Kezek' },
    };
}

/** Public plan catalog (billing_plans, is_public) with the terms and the way to start. */
export default async function PricingPage() {
    const [t, locale] = await Promise.all([getT(), getServerLocale()]);
    const catalog = await readPublicPlanCatalog();
    const count = (key: string, fallback?: string) => t(key as Parameters<typeof t>[0], fallback);
    // The AI quotas outside the plan cards, as counts only: before launch (billing_settings) and during a trial (the
    // smaller of Salon's quota and the trial value). A feature at 0 is «не входит»; with both at 0 there is no fact.
    const aiFact = (texts: { both: string; assistant: string; chat: string }, quotas: AiQuotas): string[] => {
        const text = quotas.assistant > 0 && quotas.clientAssistant > 0 ? texts.both
            : quotas.assistant > 0 ? texts.assistant
                : quotas.clientAssistant > 0 ? texts.chat : null;
        if (!text) return [];
        return [text
            .replace('{assistant}', aiCountText('questions', quotas.assistant, count, locale))
            .replace('{chat}', aiCountText('messages', quotas.clientAssistant, count, locale))];
    };
    const facts = catalog ? [
        t('pricing.facts.ai', '«Помощник» — ИИ-помощник в кабинете бизнеса: отвечает на вопросы о записях, деньгах и загрузке и записывает клиента из чата после вашего подтверждения. «Записаться в чате» — чат на вашей странице: клиент узнаёт об услугах, ценах и свободном времени и записывается сам; чат включается в настройках. Он же работает в WhatsApp: клиент пишет на номер Kezek и записывается там же, сообщения идут в тот же лимит.'),
        // Named only where the Telegram booking assistant is deployed (docs/assistant/TELEGRAM_ASSISTANT.md).
        ...(telegramAssistantReady() ? [t('pricing.facts.telegram')] : []),
        t('pricing.facts.weeklyDigest'),
        t('pricing.facts.sections'),
        t('pricing.facts.administrator'),
        ...(receptionConfigured() ? [t('pricing.facts.reception')] : []),
        ...(catalog.launched ? [] : aiFact({
            both: t('pricing.facts.aiPrelaunch', 'Пока тарифы не запущены, ИИ-помощник отвечает на {assistant} в месяц, а чат-запись для клиентов принимает {chat} в месяц.'),
            assistant: t('pricing.facts.aiPrelaunchAssistant', 'Пока тарифы не запущены, ИИ-помощник отвечает на {assistant} в месяц; чат-запись для клиентов не входит.'),
            chat: t('pricing.facts.aiPrelaunchChat', 'Пока тарифы не запущены, чат-запись для клиентов принимает {chat} в месяц; ИИ-помощник не входит.'),
        }, catalog.ai.prelaunch)),
        t('pricing.facts.trial', 'Новый бизнес получает {days} дней тарифа «Команда» бесплатно, без привязки карты.').replace('{days}', String(catalog.trialDays)),
        ...aiFact({
            both: t('pricing.facts.aiTrial', 'В пробный период ИИ-помощник отвечает на {assistant} в месяц, а чат-запись для клиентов принимает {chat} в месяц.'),
            assistant: t('pricing.facts.aiTrialAssistant', 'В пробный период ИИ-помощник отвечает на {assistant} в месяц; чат-запись для клиентов не входит.'),
            chat: t('pricing.facts.aiTrialChat', 'В пробный период чат-запись для клиентов принимает {chat} в месяц; ИИ-помощник не входит.'),
        }, catalog.ai.trial),
        t('pricing.facts.payment', 'Оплата вручную по счёту: банковским переводом или по QR. Автоматических списаний нет.'),
        t('pricing.facts.grace', 'Не успели продлить — ещё {days} дней всё работает, затем бизнес переходит на бесплатный «Старт».').replace('{days}', String(catalog.graceDays)),
        t('pricing.facts.data', 'Данные бизнеса не удаляются из-за неоплаты, а клиенты всегда могут записаться.'),
        taxWording(catalog.tax, t),
    ] : [];

    return (
        <div className="px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
            <div className="mx-auto max-w-6xl space-y-10">
                <header className="mx-auto max-w-3xl text-center">
                    <h1 className="type-page-title text-[var(--text-primary)]">{t('pricing.title', 'Тарифы для бизнеса и мастеров')}</h1>
                    <p className="type-body mt-3 text-[var(--text-secondary)]">
                        {t('pricing.subtitle', 'Онлайн-запись, календарь и уведомления клиентам — бесплатно на любом тарифе. Платные тарифы добавляют мастеров, филиалы, финансы, акции и WhatsApp.')}
                    </p>
                </header>

                {catalog && !catalog.launched ? (
                    <p role="status" className="mx-auto max-w-3xl rounded-[var(--radius-card)] border border-[color:color-mix(in_srgb,var(--status-info)_30%,transparent)] bg-[var(--status-info-soft)] p-4 text-center text-sm text-[var(--status-info)]">
                        {t('pricing.prelaunch', 'Сейчас Kezek бесплатен — ограничены только ИИ-функции, их лимиты ниже. Когда тарифы заработают, каждый уже подключённый бизнес получит {days} дней тарифа «Команда» бесплатно, и мы заранее предупредим.').replace('{days}', String(catalog.launchTrialDays))}
                    </p>
                ) : null}

                {catalog && catalog.plans.length ? (
                    <PricingPlans plans={catalog.plans} />
                ) : (
                    <p role="alert" className="text-center text-[var(--text-secondary)]">{t('pricing.unavailable', 'Не удалось загрузить тарифы. Обновите страницу чуть позже.')}</p>
                )}

                {facts.length ? (
                    <section className="mx-auto max-w-3xl rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-6">
                        <h2 className="type-section-title text-[var(--text-primary)]">{t('pricing.facts.title', 'Как это работает')}</h2>
                        <ul className="type-body mt-3 list-disc space-y-2 pl-5 text-[var(--text-secondary)]">
                            {facts.map(fact => <li key={fact}>{fact}</li>)}
                        </ul>
                    </section>
                ) : null}

                <section className="flex flex-col items-center gap-3 text-center">
                    <div className="flex flex-col gap-3 sm:flex-row">
                        <Link href="/business/apply" className={buttonStyles({ variant: 'primary', size: 'lg' })}>{t('pricing.cta.apply', 'Подключить бизнес')}</Link>
                        <Link href={BILLING_PAGE_HREF} className={buttonStyles({ variant: 'secondary', size: 'lg' })}>{t('pricing.cta.dashboard', 'Уже с Kezek: тариф и оплата')}</Link>
                    </div>
                    <p className="type-caption text-[var(--text-secondary)]">
                        <Link href={BUSINESS_OFFER_PATH} className="underline hover:text-[var(--accent-text)]">{t('pricing.links.offer', 'Публичная оферта для бизнесов')}</Link>
                        {' · '}
                        <Link href={TARIFF_RULES_PATH} className="underline hover:text-[var(--accent-text)]">{t('pricing.links.rules', 'Правила тарифов и оплаты')}</Link>
                    </p>
                </section>
            </div>
        </div>
    );
}
