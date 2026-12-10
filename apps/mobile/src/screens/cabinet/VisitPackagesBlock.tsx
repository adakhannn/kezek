import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import Badge from '../../components/ui/Badge';
import { ListGroup } from '../../components/ui/ListRow';
import Section from '../../components/ui/Section';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type Locale, type MobileI18nKey, type Translate } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { formatPrice, formatYmd } from '../../utils/format';

type PackageStatus = 'active' | 'expired' | 'used_up' | 'cancelled';

/**
 * GET /api/me/visit-packages item; `is_active` and `status` are computed by the server in the business
 * time zone. The fields after `is_active` come with the visit packages fix pack (API_CONTRACT §5) and are
 * absent from older servers, which keep the old rendering.
 */
export type VisitPackageItem = {
    id: string;
    plan_id: string;
    plan_name_ru: string | null;
    plan_name_ky: string | null;
    plan_name_en: string | null;
    remaining_visits: number;
    /** Deprecated (the plan's live count): only a fallback when `visits_total` is missing. */
    plan_visit_count: number | null;
    valid_until: string;
    purchased_at: string;
    created_at: string;
    is_active: boolean;
    biz_id?: string | null;
    biz_name?: string | null;
    branches?: { id: string; name: string }[] | null;
    service?: { id: string; name_ru: string; name_ky: string | null; name_en: string | null } | null;
    kind?: 'prepaid' | 'discount_card' | null;
    discount_type?: 'percent' | 'fixed_price' | null;
    discount_value?: number | null;
    visits_total?: number | null;
    status?: PackageStatus | null;
};

type Envelope = { ok?: boolean; data?: { packages?: VisitPackageItem[] } };

export function planName(item: VisitPackageItem, locale: Locale): string {
    const localized = locale === 'ky' ? item.plan_name_ky : locale === 'en' ? item.plan_name_en : item.plan_name_ru;
    return localized || item.plan_name_ru || item.plan_name_ky || item.plan_name_en || '—';
}

export async function loadVisitPackages(): Promise<VisitPackageItem[]> {
    const response = await apiRequest<Envelope>('/me/visit-packages?status=all');
    return Array.isArray(response?.data?.packages) ? response.data.packages : [];
}

const STATUS_LABEL: Record<Exclude<PackageStatus, 'active'>, MobileI18nKey> = {
    expired: 'cabinet.packages.status.expired',
    used_up: 'cabinet.packages.status.usedUp',
    cancelled: 'cabinet.packages.status.cancelled',
};

/**
 * What the package gives, honestly (MOBILE M4): a prepaid package says the visits are paid, a discount
 * card says the discount and that the visit is still paid at the salon. Counts use the number sold.
 */
export function packageTerms(item: VisitPackageItem, t: Translate, locale: Locale): string {
    const total = item.visits_total ?? item.plan_visit_count;
    const remaining = total
        ? t('cabinet.packages.remaining', { remaining: item.remaining_visits, total })
        : t('cabinet.packages.remainingNoTotal', { remaining: item.remaining_visits });
    if (item.kind === 'prepaid') return `${t('cabinet.packages.kindPrepaid')} · ${remaining}`;
    if (item.kind === 'discount_card') {
        const value = Number(item.discount_value ?? 0);
        const discount = item.discount_type === 'fixed_price'
            ? t('cabinet.packages.cardVisitPrice', { price: formatPrice(value, locale) })
            : t('cabinet.packages.cardPercent', { value });
        return `${discount} · ${remaining}`;
    }
    return remaining;
}

/** "Салон · Стрижка · Центр, Восток" — where and for what the package works. */
export function packageScope(item: VisitPackageItem, t: Translate, locale: Locale): string | null {
    if (item.biz_name === undefined && item.service === undefined && item.branches === undefined) return null;
    const service = item.service
        ? (locale === 'ky' && item.service.name_ky) || (locale === 'en' && item.service.name_en) || item.service.name_ru
        : t('cabinet.packages.anyService');
    const branches = item.branches && item.branches.length > 0
        ? item.branches.map((branch) => branch.name).join(', ')
        : t('cabinet.packages.allBranches');
    return [item.biz_name || null, service, branches].filter(Boolean).join(' · ');
}

/** The client's visit packages (C10), like the web MyVisitPackagesBlock: active first, expired folded. */
export function VisitPackagesBlock({ userId }: { userId: string }) {
    const { t, locale } = useLanguage();
    const [expiredOpen, setExpiredOpen] = useState(false);
    const query = useQuery({
        queryKey: ['visit-packages', userId],
        queryFn: loadVisitPackages,
    });

    // Most clients have no package: a skeleton would flash a section that then disappears.
    if (query.isLoading) return null;

    if (query.isError) {
        // FE-08: the paid packages must not just vanish on a failed read.
        return (
            <OfflineBanner
                title={t('cabinet.packages.loadError')}
                onRetry={() => void query.refetch()}
                style={styles.banner}
                compact
            />
        );
    }

    const packages = query.data ?? [];
    if (packages.length === 0) return null;

    const isActive = (item: VisitPackageItem) => (item.status ? item.status === 'active' : item.is_active);
    const active = packages.filter(isActive);
    const expired = packages.filter((item) => !isActive(item));

    const renderItem = (item: VisitPackageItem) => {
        const itemActive = isActive(item);
        const name = planName(item, locale);
        const terms = packageTerms(item, t, locale);
        const scope = packageScope(item, t, locale);
        const validUntil = t('cabinet.packages.validUntil', { date: formatYmd(item.valid_until, locale) });
        const statusLabel = !itemActive
            ? t(item.status && item.status !== 'active' ? STATUS_LABEL[item.status] : 'cabinet.packages.inactive')
            : null;
        return (
            <View
                key={item.id}
                style={[styles.item, !itemActive && styles.itemInactive]}
                accessible
                accessibilityLabel={[name, statusLabel, scope, terms, validUntil].filter(Boolean).join('. ')}
                testID={`visit-package-${item.id}`}
            >
                <View style={[styles.icon, !itemActive && styles.iconInactive]}>
                    <Ionicons name="ticket-outline" size={18} color={itemActive ? colors.tone.success.fg : colors.text.secondary} />
                </View>
                <View style={styles.itemBody}>
                    <View style={styles.itemHeader}>
                        <Text style={styles.itemTitle}>{name}</Text>
                        {statusLabel ? <Badge label={statusLabel} /> : null}
                    </View>
                    {scope ? <Text style={styles.itemHint}>{scope}</Text> : null}
                    <Text style={styles.itemText}>{terms}</Text>
                    <Text style={styles.itemHint}>{validUntil}</Text>
                </View>
            </View>
        );
    };

    return (
        <Section title={t('cabinet.packages.title')} caption={t('cabinet.packages.subtitle')} testID="visit-packages-block">
            {active.length > 0 ? (
                <ListGroup>{active.map(renderItem)}</ListGroup>
            ) : (
                <Text style={styles.itemHint}>{t('cabinet.packages.noActive')}</Text>
            )}
            {expired.length > 0 ? (
                <>
                    <Button
                        title={t(expiredOpen ? 'cabinet.packages.hideExpired' : 'cabinet.packages.showExpired')}
                        onPress={() => setExpiredOpen((open) => !open)}
                        variant="ghost"
                        size="sm"
                    />
                    {expiredOpen ? <ListGroup>{expired.map(renderItem)}</ListGroup> : null}
                </>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    banner: { marginBottom: 0 },
    item: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md },
    itemInactive: { opacity: 0.7 },
    icon: {
        width: 36,
        height: 36,
        borderRadius: radii.chip,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.success.bg,
    },
    iconInactive: { backgroundColor: colors.tone.neutral.bg },
    itemBody: { flex: 1, minWidth: 0, gap: space.xxs },
    itemHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
    itemTitle: { ...typeScale.bodyStrong, color: colors.text.primary, flexShrink: 1 },
    itemText: { ...typeScale.callout, color: colors.text.primary },
    itemHint: { ...typeScale.caption, color: colors.text.secondary },
});
