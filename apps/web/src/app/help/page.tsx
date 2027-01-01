import { HELP_ROLES } from '@shared-client/help';
import type { Metadata } from 'next';

import { HelpFront } from './HelpFront';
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
        <div data-testid="help-page">
            <HelpFront title={help.t('help.title')} lead={help.t('help.lead')} />
            <div className="mx-auto max-w-[60rem] space-y-8 px-4 py-8 sm:px-6 sm:py-12">
                <HelpLinks help={help} roles={HELP_ROLES} />
                <HelpAsk help={help} />
            </div>
        </div>
    );
}
