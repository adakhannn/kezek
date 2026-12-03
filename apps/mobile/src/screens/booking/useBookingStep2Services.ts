import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { audienceVisibleTo, effectiveServiceAudience, salonSideFor } from '@shared-client/audience';

import { useAudience } from '../../contexts/AudienceContext';
import type { Service } from '../../contexts/BookingContext';
import { supabase } from '../../lib/supabase';
import { servicesWithStaff, staffForBranch } from './bookingSelection';
import { useStaffCatalogue } from './useBookingStep3Staff';
import { useBookingWorkLocations } from './useBookingWorkLocations';

type BookingDataShape = {
    business?: { id?: string | null; tz?: string | null } | null;
    branchId?: string | null;
    serviceIds?: string[];
    /** «Записаться снова» services: offered whatever «Для кого» says (docs/REBOOK.md). */
    keepServiceIds?: string[];
};

type UseBookingStep2ServicesParams = {
    bookingData: BookingDataShape;
    setServices: (services: Service[]) => void;
    setServiceId: (serviceId: string) => void;
};

/** businesses.audience («Для кого», docs/AUDIENCE_SPLIT.md); null when it cannot be read. */
async function readSalonAudience(bizId: string): Promise<unknown> {
    try {
        const { data, error } = await supabase.from('businesses').select('audience').eq('id', bizId).maybeSingle();
        return error ? null : (data as { audience?: unknown } | null)?.audience ?? null;
    } catch {
        return null;
    }
}

export function useBookingStep2Services({
    bookingData,
    setServices,
    setServiceId,
}: UseBookingStep2ServicesParams) {
    // «Для кого» (docs/AUDIENCE_SPLIT.md): the services for the client's side or for everyone.
    const { audience } = useAudience();
    const { data: allServices, isLoading, error, isFetching, refetch } = useQuery<Service[]>({
        queryKey: ['services', bookingData.business?.id, bookingData.branchId],
        queryFn: async () => {
            if (!bookingData.business?.id || !bookingData.branchId) {
                return [];
            }

            const [servicesResult, salonAudience] = await Promise.all([
                supabase
                    .from('services')
                    .select('id, name_ru, name_ky, name_en, duration_min, price_from, price_to, branch_id, audience')
                    .eq('biz_id', bookingData.business.id)
                    .eq('branch_id', bookingData.branchId)
                    .eq('active', true)
                    .order('name_ru'),
                readSalonAudience(bookingData.business.id),
            ]);

            if (servicesResult.error) {
                throw servicesResult.error;
            }

            return ((servicesResult.data || []) as (Service & { audience?: unknown })[]).map((service) => ({
                ...service,
                // The salon's side wins over the service's own; an unread salon side counts as everyone.
                audience: effectiveServiceAudience(salonAudience, service.audience),
            }));
        },
        enabled: !!bookingData.business?.id && !!bookingData.branchId,
    });

    // Only services a master of this branch performs, as the web booking lists them. If masters
    // fail to load, every service stays: the master step shows that error with a retry.
    const bizId = bookingData.business?.id;
    const branchId = bookingData.branchId;
    const catalogue = useStaffCatalogue(bizId, !!branchId);
    const locations = useBookingWorkLocations(branchId ? bizId : null, bookingData.business?.tz);
    const staffFailed = !!catalogue.error || !!locations.error;
    const keepKey = (bookingData.keepServiceIds ?? []).join(',');
    const servicesData = useMemo(() => {
        if (!allServices || !branchId) return undefined;
        const keep = keepKey ? keepKey.split(',') : [];
        const visible = allServices.filter((service) => audienceVisibleTo(service.audience, audience) || keep.includes(service.id));
        if (catalogue.data && locations.data) {
            return servicesWithStaff(visible, catalogue.data.links, staffForBranch(catalogue.data.staff, branchId, locations.data));
        }
        return staffFailed ? visible : undefined;
    }, [allServices, audience, branchId, catalogue.data, locations.data, staffFailed, keepKey]);

    // The branch has nothing for the chosen side: the step names the side it is for, with a switch.
    // The effective audiences already carry the salon's side, so the salon itself is passed as unknown.
    const salonSide = allServices ? salonSideFor(null, allServices.map((service) => service.audience), audience) : null;
    const showAudienceSwitch = !!allServices?.some((service) => !!service.audience && service.audience !== 'all');

    const hasSelection = (bookingData.serviceIds?.length ?? 0) > 0;
    useEffect(() => {
        if (!servicesData) {
            return;
        }

        setServices(servicesData);
        if (servicesData.length === 1 && !hasSelection) {
            setServiceId(servicesData[0].id);
        }
    }, [servicesData, setServices, setServiceId, hasSelection]);

    const hasError = !allServices && !!error;
    return {
        servicesData,
        salonSide,
        showAudienceSwitch,
        isLoading: (isLoading || (!!allServices && !servicesData)) && !hasError,
        /** Loading failed (B4): not the same as a branch without services. */
        hasError,
        isRetrying: hasError && isFetching,
        retry: () => {
            void refetch();
        },
    };
}
