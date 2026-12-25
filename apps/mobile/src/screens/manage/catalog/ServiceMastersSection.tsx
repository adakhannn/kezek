import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import Card from '../../../components/ui/Card';
import ErrorState from '../../../components/ui/ErrorState';
import Section from '../../../components/ui/Section';
import { CheckboxRow } from '../../../components/ui/SelectionRow';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { space } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { getApiErrorStatus, getErrorMessage } from '../../../lib/errors';
import { supabase } from '../../../lib/supabase';
import { catalogApi, catalogKeys } from './catalogApi';
import { ui } from './catalogUi';

type Staff = { id: string; full_name: string; branch_id: string; is_active: boolean | null; avatar_url?: string | null };
type Masters = { staff: Staff[]; allowed: string[] };

/**
 * "Who performs this service" (the website's ServiceMastersEditor): the active staff of the
 * service's branch, each switched on or off through the route the website uses (audit M19).
 */
export function ServiceMastersSection({ bizId, serviceId, branchId }: { bizId: string; serviceId: string; branchId: string }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [pending, setPending] = useState<string | null>(null);
    const key = catalogKeys.serviceMasters(bizId, serviceId);

    const query = useQuery<Masters>({
        queryKey: key,
        queryFn: async () => {
            const [{ data: staff, error: staffError }, { data: links, error: linksError }] = await Promise.all([
                supabase.from('staff').select('id,full_name,branch_id,is_active,avatar_url').eq('branch_id', branchId).order('full_name'),
                supabase.from('service_staff').select('staff_id').eq('service_id', serviceId),
            ]);
            if (staffError) throw staffError;
            if (linksError) throw linksError;
            return {
                staff: ((staff ?? []) as Staff[]).filter((s) => s.is_active && s.branch_id === branchId),
                allowed: (links ?? []).map((row: { staff_id: string }) => row.staff_id),
            };
        },
    });

    const toggle = async (staffId: string, has: boolean) => {
        setPending(staffId);
        try {
            await catalogApi.setServiceMaster(bizId, serviceId, staffId, !has);
            queryClient.setQueryData<Masters>(key, (current) => current && ({
                ...current,
                allowed: has ? current.allowed.filter((id) => id !== staffId) : [...current.allowed, staffId],
            }));
        } catch (error) {
            showToast(getErrorMessage(error, t('catalog.app.saveError'), t), 'error');
            // Refused because the master left the branch meanwhile (409): the list is read again.
            if (getApiErrorStatus(error) === 409) void query.refetch();
        } finally {
            setPending(null);
        }
    };

    return (
        <Section title={t('catalog.services.masters.title')} gap={0}>
            {query.isLoading ? (
                <SkeletonList rows={2} />
            ) : query.error || !query.data ? (
                <ErrorState
                    compact
                    title={t('catalog.app.loadError')}
                    message={getErrorMessage(query.error, t('catalog.app.loadError'), t)}
                    retryLabel={t('catalog.app.retry')}
                    onRetry={() => void query.refetch()}
                />
            ) : query.data.staff.length === 0 ? (
                <Card variant="plain" padding="md">
                    <Text style={ui.muted}>{t('catalog.services.masters.empty')}</Text>
                </Card>
            ) : (
                <Card variant="plain" padding="md" style={styles.group}>
                    {query.data.staff.map((member) => {
                        const checked = query.data.allowed.includes(member.id);
                        return (
                            <CheckboxRow
                                key={member.id}
                                label={member.full_name}
                                checked={checked}
                                disabled={pending !== null}
                                onChange={() => void toggle(member.id, checked)}
                                leading={<Avatar name={member.full_name} uri={member.avatar_url} size={32} />}
                                testID={`service-master-${member.id}`}
                            />
                        );
                    })}
                </Card>
            )}
        </Section>
    );
}

const styles = StyleSheet.create({
    group: { paddingVertical: space.xs },
});
