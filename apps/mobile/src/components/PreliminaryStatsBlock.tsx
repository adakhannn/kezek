import Section from './ui/Section';
import StatTile, { StatGrid } from './ui/StatTile';
import { useLanguage } from '../i18n';

export type PreliminaryFigures = {
    shifts: number;
    totalAmount: number;
    totalMaster: number;
    totalSalon: number;
    totalTips?: number;
    totalTopup?: number;
};

type Props = {
    preliminary: PreliminaryFigures | null | undefined;
    money: (value: number) => string;
    /** «Мастеру» / «Мастерам» / «Вам»: the screen's own word for the master's part. */
    masterLabel: string;
    /** Left out on the master's own screens: the salon's share is the owner's figure (FINANCE_RULES glossary). */
    salonLabel?: string;
    /** The owner sees the top-up as paid from the salon cash; the master as «Доплата до минимума». */
    owner?: boolean;
    testID?: string;
};

/**
 * «Открытые смены (предварительно)»: the open shifts of a period, computed as if closed now, kept
 * apart from the totals (closed shifts only, docs/FINANCE_RULES.md). Nothing when none are open.
 */
export default function PreliminaryStatsBlock({ preliminary, money, masterLabel, salonLabel, owner, testID = 'finance-preliminary' }: Props) {
    const { t } = useLanguage();
    if (!preliminary || preliminary.shifts <= 0) return null;
    const tips = preliminary.totalTips ?? 0;
    const topup = preliminary.totalTopup ?? 0;
    return (
        <Section title={t('finance.preliminaryTitle')} caption={t('finance.preliminaryHint')} testID={testID}>
            <StatGrid>
                <StatTile
                    label={t('ops.finance.staffStats.turnover')}
                    value={money(preliminary.totalAmount)}
                    hint={t('finance.preliminaryShifts', { count: String(preliminary.shifts) })}
                    icon="hourglass-outline"
                />
                <StatTile
                    label={masterLabel}
                    value={money(preliminary.totalMaster)}
                    hint={[
                        topup > 0 ? `${t(owner ? 'finance.topup.owner' : 'finance.topup.master')}: ${money(topup)}` : null,
                        tips > 0 ? t('finance.tipLine', { amount: money(tips) }) : null,
                    ].filter(Boolean).join(' · ') || undefined}
                    tone="success"
                />
                {salonLabel ? (
                    <StatTile
                        label={salonLabel}
                        value={money(preliminary.totalSalon)}
                        hint={preliminary.totalSalon < 0 ? t('finance.salonNegativeHint') : undefined}
                        tone="accent"
                    />
                ) : null}
            </StatGrid>
        </Section>
    );
}
