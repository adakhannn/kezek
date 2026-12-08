import { useEffect, useRef, type ReactNode } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import EmptyState from '../components/ui/EmptyState';
import { useBooking } from '../contexts/BookingContext';
import { useLanguage } from '../i18n';
import type { RootStackParamList } from '../navigation/types';
import BookingLoadError from './booking/BookingLoadError';
import { BookingStepScreen } from './booking/BookingStepLayout';
import { TimeStepSkeleton } from './booking/BookingStep5Time';
import { ANY_STAFF } from './booking/bookingSelection';
import { useBookingScreenData } from './bookingFlow/useBookingScreenData';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type BookingRouteProp = RouteProp<RootStackParamList, 'Booking'>;

/** The service ids of a route preset: one, several (a repeated ?service=), or none. */
export function presetServiceIds(service: string | string[] | undefined): string[] {
    const list = Array.isArray(service) ? service : service ? [service] : [];
    return [...new Set(list.filter((id) => typeof id === 'string' && id.length > 0))];
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The flow entry (direction C §4.3): it never shows a step of its own.
 * - Without services (old deep links, promotions, the map card, «Лучшие мастера», «Повторить» without
 *   a preset) it replaces itself with the salon page, keeping the branch and the master.
 * - With services it loads the salon, applies branch, services, master («Любой мастер» by default)
 *   and day — or the «Записаться снова» preset (docs/REBOOK.md) — and replaces itself with «Время».
 *   Several branches and none given: the salon page, which opens on the branch of the first service.
 */
export default function BookingScreen() {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<BookingRouteProp>();
    const { slug, previewName, branch, staff, service, rebook, day } = route.params ?? { slug: '' };
    const serviceIds = presetServiceIds(service);
    const serviceKey = serviceIds.join(',');
    const isRebook = rebook === '1';
    const { t } = useLanguage();
    const { bookingData, setBranchId, setServiceId, toggleServiceId, setStaffId, setSelectedDate, applyRebookPreset } = useBooking();
    const noServices = serviceIds.length === 0;
    // One loader only: it hydrates the booking state once, so nothing wipes the preset after it.
    const screenData = useBookingScreenData({ slug: noServices ? undefined : slug });
    const businessData = screenData.initialData?.business.slug === slug ? screenData.initialData : undefined;
    const handled = useRef(false);

    // No services: the salon page is where they are chosen.
    useEffect(() => {
        if (!noServices || handled.current) return;
        handled.current = true;
        navigation.replace('Business', {
            slug,
            ...(previewName ? { previewName } : {}),
            ...(branch ? { branch } : {}),
            ...(staff ? { staff } : {}),
        });
    }, [noServices, navigation, slug, previewName, branch, staff]);

    // Services: once the salon is in the booking state, the preset and on to «Время».
    useEffect(() => {
        if (noServices || handled.current) return;
        if (bookingData.business?.slug !== slug || bookingData.branches.length === 0) return;
        const branches = bookingData.branches;
        const branchId = branch && branches.some((item) => item.id === branch)
            ? branch
            : branches.length === 1 ? branches[0].id : null;
        handled.current = true;
        if (!branchId) {
            navigation.replace('Business', { slug, previewName: previewName ?? bookingData.business.name, service: serviceIds, ...(staff ? { staff } : {}) });
            return;
        }
        if (isRebook) {
            applyRebookPreset({ branchId, serviceIds, staffId: staff ?? '' });
            if (!staff) setStaffId(ANY_STAFF);
        } else {
            setBranchId(branchId);
            setServiceId(serviceIds[0]);
            serviceIds.slice(1).forEach(toggleServiceId);
            setStaffId(staff || ANY_STAFF);
            if (day && DAY_RE.test(day)) setSelectedDate(day);
        }
        navigation.replace('BookingStep5Time');
        // serviceKey stands for serviceIds, a new array every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [noServices, slug, branch, staff, serviceKey, isRebook, day, bookingData.business, bookingData.branches, navigation,
        applyRebookPreset, setBranchId, setServiceId, toggleServiceId, setStaffId, setSelectedDate]);

    const frame = (content: ReactNode) => (
        <BookingStepScreen step="time" contextName={businessData?.business.name ?? previewName ?? null} contextDetail={null}>
            {content}
        </BookingStepScreen>
    );

    if (!noServices && !businessData && screenData.hasError) {
        return frame(<BookingLoadError title={t('booking.error.loadBusiness')} onRetry={screenData.retry} retrying={screenData.isRetrying} />);
    }
    if (!noServices && !businessData && screenData.isNotFound) {
        return frame(<EmptyState icon="business-outline" title={t('booking.error.businessNotFound')} message={t('booking.step1.notFoundMessage')} />);
    }
    if (businessData && businessData.branches.length === 0) {
        return frame(<EmptyState icon="location-outline" title={t('booking.step1.emptyTitle')} message={t('booking.step1.emptyMessage')} compact />);
    }
    return frame(<TimeStepSkeleton label={t('common.loading')} />);
}
