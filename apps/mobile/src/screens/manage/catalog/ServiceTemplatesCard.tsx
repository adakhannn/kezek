import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { serviceTemplatesFor, type ServiceTemplate } from '@shared-client/serviceTemplates';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import Section from '../../../components/ui/Section';
import { CheckboxRow } from '../../../components/ui/SelectionRow';
import { space } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { supabase } from '../../../lib/supabase';
import { formatNumber } from '../../../utils/format';
import { getServiceName } from '../../../utils/i18n';
import { catalogApi, catalogKeys } from './catalogApi';
import { catalogErrorText } from './catalogErrors';
import { ui } from './catalogUi';

/** The business's category slugs, read as the website's page reads them (a team member's own business). */
async function readCategories(bizId: string): Promise<string[]> {
    const { data, error } = await supabase.from('businesses').select('categories').eq('id', bizId).maybeSingle();
    if (error) throw error;
    return Array.isArray(data?.categories) ? data.categories : [];
}

/**
 * «Типовые услуги» (audit P15б) on an empty services list, as the website's ServiceTemplatesCard: the owner ticks
 * what the business offers and the services are created one by one through POST /api/services/create in every
 * branch, switched off. Clients see a service only after the owner checks it and switches it on. The list is
 * @shared-client/serviceTemplates, one for the website and the app. A failed read of the categories hides the card.
 */
export function ServiceTemplatesCard({ bizId, branchIds }: { bizId: string; branchIds: string[] }) {
    const query = useQuery({ queryKey: catalogKeys.categories(bizId), queryFn: () => readCategories(bizId) });
    const templates = serviceTemplatesFor(query.data);
    if (templates.length === 0 || branchIds.length === 0) return null;
    return <TemplatesForm bizId={bizId} branchIds={branchIds} templates={templates} />;
}

function TemplatesForm({ bizId, branchIds, templates }: { bizId: string; branchIds: string[]; templates: ServiceTemplate[] }) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [dropped, setDropped] = useState<ReadonlySet<string>>(new Set());
    const [done, setDone] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const running = useRef(false);

    // Created before a failure: not offered again, even when the list could not be read back (no connection).
    const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
    const offered = templates.filter((item) => !added.has(item.key));
    const picked = offered.filter((item) => !dropped.has(item.key));
    const busy = done !== null;

    const toggle = (key: string, checked: boolean) => setDropped((prev) => {
        const next = new Set(prev);
        if (checked) next.delete(key);
        else next.add(key);
        return next;
    });

    const add = async () => {
        // A second tap before the button is drawn disabled would create every service twice.
        if (running.current) return;
        running.current = true;
        setError(null);
        const created = new Set<string>();
        setDone(0);
        try {
            for (const item of picked) {
                await catalogApi.createService(bizId, {
                    name_ru: item.name_ru,
                    name_ky: item.name_ky,
                    name_en: item.name_en,
                    duration_min: item.duration_min,
                    price_from: item.price_from,
                    price_to: item.price_to,
                    active: false,
                    branch_ids: branchIds,
                });
                created.add(item.key);
                setDone(created.size);
            }
        } catch (failure) {
            const message = catalogErrorText(failure, t('catalog.services.templates.failed'), t);
            setError(message);
            // With some services added the list replaces this card, so its message goes to a toast too.
            if (created.size > 0) showToast(message, 'error');
        }
        // Also after a failure: the refused request may have reached the server, the list shows what is stored.
        await queryClient.invalidateQueries({ queryKey: catalogKeys.all(bizId) });
        setAdded((prev) => new Set([...prev, ...created]));
        running.current = false;
        setDone(null);
    };

    if (offered.length === 0) return null;
    return (
        <Section title={t('catalog.services.templates.title')} testID="service-templates">
            <Card variant="plain" padding="md" style={styles.card}>
                <Text style={ui.muted}>{t('catalog.services.templates.text')}</Text>
                <View>
                    {offered.map((item) => (
                        <CheckboxRow
                            key={item.key}
                            label={getServiceName(item, locale)}
                            hint={t('catalog.services.templates.meta', {
                                minutes: item.duration_min,
                                from: formatNumber(item.price_from, locale),
                                to: formatNumber(item.price_to, locale),
                            })}
                            checked={!dropped.has(item.key)}
                            onChange={(checked) => toggle(item.key, checked)}
                            disabled={busy}
                            testID={`service-template-${item.key}`}
                        />
                    ))}
                </View>
                {error ? <Text style={ui.error} accessibilityRole="alert">{error}</Text> : null}
                <Button
                    title={busy
                        ? t('catalog.services.templates.adding', { done, total: picked.length })
                        : t('catalog.services.templates.add', { count: picked.length })}
                    onPress={() => void add()}
                    loading={busy}
                    disabled={picked.length === 0}
                    fullWidth
                    testID="service-templates-add"
                />
                <Text style={ui.caption}>{t('catalog.services.templates.off')}</Text>
            </Card>
        </Section>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.md },
});
