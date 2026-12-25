import { useState } from 'react';
import { Text } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { RECEPTION_DAYS_BACK } from '@shared-client/reception';

import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import ChipGroup from '../../../components/ui/ChipGroup';
import { DateNavigator } from '../../../components/ui/DateTimeFields';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import { space } from '../../../constants/theme';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { addDaysYmd, businessTodayYmd } from '../../../utils/businessWeek';
import { LoadError, ScreenSkeleton, ui } from '../opsKit/ui';
import ReceptionDayView from './ReceptionDayView';
import { readReceptionDay, receptionKeys } from './receptionApi';
import { useReception } from './useReception';

const POLL_MS = 30_000;

/**
 * «Ресепшен» (the website's /dashboard/reception): who is with a client now, how the day of every master went, and the way to the tablets. Today is read
 * again every half a minute while the screen is in front; a past day does not change by itself.
 */
export default function ManageReceptionScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'ManageReception'>>();
    const { bizId, bizName, tz } = useRoute<RouteProp<RootStackParamList, 'ManageReception'>>().params;
    const { t } = useLanguage();
    const focused = useScreenFocused();
    const overview = useReception(bizId);
    const [chosen, setChosen] = useState<string | null>(null);
    const [wanted, setWanted] = useState<string | null>(null);
    const [pulled, setPulled] = useState(false);
    const branches = overview.data?.branches ?? [];
    const branch = branches.find(({ id }) => id === chosen)?.id ?? branches[0]?.id ?? null;
    const day = useQuery({
        queryKey: receptionKeys.day(bizId, branch ?? 'none', wanted),
        queryFn: () => readReceptionDay(branch as string, wanted),
        enabled: !!branch,
        retry: false,
        staleTime: wanted ? 5 * 60_000 : 0,
        refetchInterval: !wanted && focused ? POLL_MS : false,
    });
    useRereadOnReturn(!wanted && !!branch, day.refetch);

    if (overview.isPending) return <ScreenSkeleton testID="manage-reception-loading" />;
    if (overview.data === undefined) return <LoadError screen title={t('receptionOwner.loadError')} onRetry={() => void overview.refetch()} />;
    if (overview.data === null) return <Screen testID="manage-reception-off"><EmptyState icon="tablet-portrait-outline" title={t('receptionOwner.log.disabled')} /></Screen>;

    const { devices, time_zone: timeZone } = overview.data;
    // The salon's own today, once it has been told: a screen left open over midnight goes on with the new day.
    const last = day.data?.today ?? businessTodayYmd(timeZone);
    const openTablets = (connect: boolean) => navigation.navigate('ManageReceptionTablets', { bizId, bizName, tz, connect });
    const reread = async () => {
        setPulled(true);
        await Promise.all([overview.refetch(), branch ? day.refetch() : null]);
        setPulled(false);
    };

    return (
        <Screen refreshing={pulled} onRefresh={reread} testID="manage-reception">
            <ScreenIntro>{t('receptionDay.subtitle')}</ScreenIntro>
            {devices.length === 0 ? (
                <Card variant="plain" padding="md" style={{ gap: space.md }} testID="reception-start">
                    <Text style={ui.muted}>{t('receptionOwner.hint')}</Text>
                    <Button title={t('receptionOwner.connect')} onPress={() => openTablets(true)} fullWidth testID="reception-connect" />
                </Card>
            ) : null}
            {branches.length > 1 && branch ? (
                <ChipGroup options={branches.map(({ id, name }) => ({ key: id, label: name }))} value={branch} onChange={setChosen} accessibilityLabel={t('queue.branch')} testID="reception-branches" />
            ) : null}
            {branch ? (
                <DateNavigator
                    value={wanted ?? last}
                    onChange={(next) => setWanted(next < last ? next : null)}
                    minDate={addDaysYmd(last, -RECEPTION_DAYS_BACK)}
                    maxDate={last}
                    timeZone={timeZone}
                    testID="reception-date"
                />
            ) : null}
            {day.isError && (wanted || !day.data) ? <ErrorState compact title={t('receptionDay.failed')} onRetry={() => void day.refetch()} testID="reception-day-failed" /> : null}
            {day.data ? (
                <ReceptionDayView day={day.data} late={day.isError && !wanted} onQueueSettings={() => navigation.navigate('ManageSettings', { bizId, bizName, tz })} />
            ) : branch && !day.isError ? <SkeletonCard lines={5} testID="reception-day-loading" /> : null}
            <ListGroup>
                <ListRow icon="tablet-portrait-outline" title={t('receptionOwner.settings')} onPress={() => openTablets(false)} testID="reception-tablets" />
            </ListGroup>
        </Screen>
    );
}
