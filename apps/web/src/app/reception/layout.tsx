import type { ReactNode } from 'react';

import { WorkTexts } from '@/app/_components/i18n/WorkTexts';

/** The reception uses the booking form and dialogs of the business cabinet, so it needs their texts. */
export default function ReceptionLayout({ children }: { children: ReactNode }) {
    return <WorkTexts>{children}</WorkTexts>;
}
