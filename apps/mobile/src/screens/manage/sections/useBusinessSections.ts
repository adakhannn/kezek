import { useQuery } from '@tanstack/react-query';
import { hiddenSections, isSwitchableSection, sectionVisible, type BusinessSection } from '@shared-client/sections';

import { fetchMemberSections, sectionsKeys, type SectionsActor } from './sectionsApi';

/**
 * Which sections the owner keeps on, for menus, tiles and links. Until the first answer a section that can be switched
 * off is not shown, so a hidden one never flashes; after a failed read, offline or on an older server without the route
 * everything is shown (the server still refuses new entries in a section that is off).
 */
export function useBusinessSections(actor: SectionsActor | null) {
    const query = useQuery({
        queryKey: sectionsKeys.member(actor),
        queryFn: () => fetchMemberSections(actor as SectionsActor),
        enabled: !!actor,
        retry: false,
        staleTime: 60_000,
    });
    const states = query.data?.states;
    const pending = !!actor && query.isPending && query.fetchStatus !== 'paused';
    return {
        pending,
        visible: (section: BusinessSection) => (pending ? !isSwitchableSection(section) : sectionVisible(states, section)),
        isOff: (section: BusinessSection) => states?.[section] === 'off',
        canEdit: query.data?.canEdit === true,
        hiddenCount: hiddenSections(states).length,
        refetch: query.refetch,
    };
}
