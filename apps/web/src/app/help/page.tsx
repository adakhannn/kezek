import { HELP_ROLES } from '@shared-client/help';
import type { Metadata } from 'next';

import { HelpAsk, HelpLinks } from './HelpLinks';

import { getHelp } from '@/app/_components/i18n/help';
import { getPublicSiteOrigin } from '@/lib/siteOrigin';

export async function generateMetadata(): Promise<Metadata> {
    const { t } = await getHelp();
    return { title: t('help.meta.title'), description: t('help.meta.description'), alternates: { canonical: `${getPublicSiteOrigin()}/help` } };
}

/** «Помощь»: one guide per role (docs/HELP.md). */
export default async function HelpPage() {
    const help = await getHelp();
    return (
        <div className="mx-auto max-w-[48rem] space-y-8 px-4 py-6 sm:px-6 sm:py-10" data-testid="help-page">
            <header>
                <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.01em] text-[var(--text-primary)] sm:text-4xl">{help.t('help.title')}</h1>
                <p className="mt-2 text-[17px] text-[var(--text-secondary)]">{help.t('help.lead')}</p>
            </header>
            <HelpLinks help={help} roles={HELP_ROLES} />
            <HelpAsk help={help} />
        </div>
    );
}
