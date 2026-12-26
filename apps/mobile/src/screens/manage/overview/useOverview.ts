import { useQuery } from '@tanstack/react-query';

import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { isBusinessMismatch } from '../assistant/assistantApi';
import { ensureCurrentBusiness, lastChoiceAnswered, refreshCurrentBusiness } from '../currentBusiness';
import { fetchOverview } from './overviewData';

type Options = {
    enabled: boolean;
    /** Read again on every return to the screen until somebody can be booked or until every step is done, and until the first client in both cases. */
    rereadUntil: 'bookable' | 'done';
    /**
     * A section of the business makes it the current one first. «Бизнес» only looks: when the website has another business open, that choice
     * stays, and the server answers 409 instead of the other business's steps.
     */
    choose: boolean;
};

/**
 * The numbers and the launch checklist of a business (GET /api/dashboard/overview), one cache for «Бизнес» and «Сводка». The steps are
 * done on other screens (a branch, a service, a schedule): while some are left, coming back shows what is done now, not five minutes ago.
 */
export function useOverview(bizId: string | null, { enabled, rereadUntil, choose }: Options) {
    const query = useQuery({
        queryKey: ['manage-overview', bizId],
        queryFn: async () => {
            const id = bizId as string;
            if (!choose) {
                await lastChoiceAnswered();
                return fetchOverview(id);
            }
            await ensureCurrentBusiness(id);
            try {
                return await fetchOverview(id);
            } catch (error) {
                // Another business was opened on the website since this one was chosen here.
                if (!isBusinessMismatch(error)) throw error;
                await refreshCurrentBusiness(id);
                return fetchOverview(id);
            }
        },
        enabled: enabled && !!bizId,
        // «Сводка» is opened for today's numbers: those of a few minutes ago are shown only while the new ones are read.
        refetchOnMount: choose ? 'always' : true,
    });
    const { data, refetch } = query;
    const stepsLeft = Boolean(data && (rereadUntil === 'bookable' ? !data.launchChecklist.bookable : data.launchChecklist.steps.some((step) => !step.done)));
    useRereadOnReturn(stepsLeft || data?.hadClients === false, refetch);
    return query;
}
