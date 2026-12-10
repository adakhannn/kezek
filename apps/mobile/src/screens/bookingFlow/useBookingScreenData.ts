import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { InteractionManager } from 'react-native';

import { useBooking } from '../../contexts/BookingContext';
import { useLanguage } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { businessToday, promotionsShownToClients } from '../../lib/promotions';
import { trackMobileEvent } from '../../lib/analytics';

type Options = {
    slug?: string;
};

export type BookingInitialData = {
    business: {
        id: string;
        name: string;
        slug: string;
        /** Public review rating (docs/RATINGS_V2.md §1): NULL below three reviews; never rating_score. */
        review_avg?: number | null;
        review_count?: number | null;
    };
    branches: {
        id: string;
        name: string;
        address?: string | null;
        /** Public review rating (docs/RATINGS_V2.md §1): NULL below three reviews; never rating_score. */
        review_avg?: number | null;
        review_count?: number | null;
    }[];
};

/**
 * The salon's active promotions for «Проверка» (read-only notes), loaded after the first interactions.
 * Used by the flow entry and by «Время» (the entry replaces itself before they may arrive).
 */
export function useBookingPromotions(bizId: string | null | undefined, branchIds: readonly string[], tz?: string | null) {
    const { setPromotions } = useBooking();
    const [canLoad, setCanLoad] = useState(false);
    const branchKey = branchIds.join(',');

    useEffect(() => {
        setCanLoad(false);
        if (!bizId) return;
        const task = InteractionManager.runAfterInteractions(() => setCanLoad(true));
        return () => task.cancel();
    }, [bizId]);

    const query = useQuery({
        queryKey: ['booking-promotions', bizId, branchKey.split(',')],
        queryFn: async () => {
            const ids = branchKey ? branchKey.split(',') : [];
            if (ids.length === 0) return [];
            const { data, error } = await supabase
                .from('branch_promotions')
                .select('id, branch_id, promotion_type, title_ru, title_ky, title_en, params, valid_from, valid_to')
                .in('branch_id', ids)
                .eq('is_active', true)
                .order('created_at', { ascending: false });
            if (error) throw error;
            // R12: owners and managers read every row of their business; show what a client sees.
            return promotionsShownToClients(data || [], businessToday(tz));
        },
        enabled: canLoad && !!bizId && branchKey.length > 0,
    });

    useEffect(() => {
        if (query.data) setPromotions(query.data);
    }, [query.data, setPromotions]);
}

export function useBookingScreenData({ slug }: Options) {
    const {
        bookingData,
        hydrateInitialData,
        reset,
    } = useBooking();
    const { t } = useLanguage();
    const activeBusinessSlug = bookingData.business?.slug;

    useEffect(() => {
        if (!slug) {
            reset();
            return;
        }

        if (activeBusinessSlug && activeBusinessSlug !== slug) {
            reset();
        }
    }, [activeBusinessSlug, reset, slug]);

    useEffect(() => {
        if (bookingData.business?.id) {
            trackMobileEvent({
                eventType: 'booking_flow_start',
                bizId: bookingData.business.id,
            });
        }
    }, [bookingData.business?.id]);

    const businessQuery = useQuery({
        queryKey: ['business-init', slug],
        queryFn: async () => {
            if (!slug) return null;

            const { data: biz, error } = await supabase
                .from('businesses')
                .select('id, name, slug, review_avg, review_count, tz')
                .eq('slug', slug)
                .eq('is_approved', true)
                .single();

            if (error) throw error;
            if (!biz) throw new Error(t('booking.error.businessNotFound'));

            const branches = await supabase
                .from('branches')
                .select('id, name, address, review_avg, review_count')
                .eq('biz_id', biz.id)
                .eq('is_active', true)
                .order('review_avg', { ascending: false, nullsFirst: false })
                .order('name');

            if (branches.error) throw branches.error;

            return {
                business: biz,
                branches: branches.data || [],
            } satisfies BookingInitialData;
        },
        enabled: !!slug && activeBusinessSlug !== slug,
    });

    useBookingPromotions(
        businessQuery.data?.business.id,
        businessQuery.data?.branches.map((branch) => branch.id) ?? [],
        businessQuery.data?.business.tz,
    );

    useEffect(() => {
        if (businessQuery.isError) {
            reset();
        }
    }, [businessQuery.isError, reset]);

    useEffect(() => {
        if (!businessQuery.data) return;

        hydrateInitialData(businessQuery.data);
    }, [businessQuery.data, hydrateInitialData]);

    const cachedInitialData: BookingInitialData | undefined =
        bookingData.business && bookingData.business.slug === slug
            ? {
                  business: bookingData.business,
                  branches: bookingData.branches,
              }
            : undefined;

    const failed = !cachedInitialData && !businessQuery.data && businessQuery.isError;
    // `.single()` answers PGRST116 when no approved business has this slug.
    const notFound = failed && (businessQuery.error as { code?: string } | null)?.code === 'PGRST116';
    return {
        isLoading: businessQuery.isLoading,
        initialData: businessQuery.data ?? cachedInitialData,
        /** The business does not exist or is not approved. */
        isNotFound: notFound,
        /** Loading failed for another reason (network, server): shown with a retry (B4). */
        hasError: failed && !notFound,
        isRetrying: failed && businessQuery.isFetching,
        retry: () => {
            void businessQuery.refetch();
        },
    };
}
