import type { SwitchableSection } from '@shared-client/sections';

import { serverSectionsRu as M } from '@/app/_components/i18n/dictionaries/serverSections.ru';

/**
 * The one answer of a command that creates something in a section the owner keeps off (docs/BUSINESS_SECTIONS.md):
 * 409 { ok:false, error:'section_off', message, details:{ section } }. The server checks before it writes
 * (sectionDenial); private.enforce_section_on checks again in the same transaction and raises SECTION_OFF.
 */
export const SECTION_OFF_MESSAGES: Record<SwitchableSection, string> = {
    supplies: M['server.sections.offSupplies'],
    visit_packages: M['server.sections.offVisitPackages'],
    gift_certificates: M['server.sections.offGiftCertificates'],
    promotions: M['server.sections.offPromotions'],
    assistant: M['server.sections.offAssistant'],
    reports: M['server.sections.offReports'],
    finance: M['server.sections.offFinance'],
};

export type SectionOffFailure = { ok: false; error: 'section_off'; status: 409; message: string; details: { section: SwitchableSection } };

/** The failure behind a SECTION_OFF of the database (the section was switched off while the command ran), else null. */
export function sectionOffFailure(error: { message?: string } | null | undefined, section: SwitchableSection): SectionOffFailure | null {
    if (!error?.message?.includes('SECTION_OFF')) return null;
    return { ok: false, error: 'section_off', status: 409, message: SECTION_OFF_MESSAGES[section], details: { section } };
}

/** The same for a sale of a gift certificate: refused by «Подарочные сертификаты» or by «Финансы». */
export function certificateSaleOffFailure(error: { message?: string; details?: string | null } | null | undefined): SectionOffFailure | null {
    const failure = sectionOffFailure(error, error?.details === 'finance' ? 'finance' : 'gift_certificates');
    return failure?.details.section === 'finance' ? { ...failure, message: M['server.sections.offFinanceCertificate'] } : failure;
}

/** The trigger names the section itself: a sale of a prepaid package is refused by «Пакеты визитов» or by «Финансы». */
export function packageSaleOffFailure(error: { message?: string; details?: string | null } | null | undefined): SectionOffFailure | null {
    const failure = sectionOffFailure(error, error?.details === 'finance' ? 'finance' : 'visit_packages');
    return failure?.details.section === 'finance' ? { ...failure, message: M['server.sections.offFinancePackage'] } : failure;
}
