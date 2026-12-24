'use client';

import { filterServicesForStaff } from '@core-domain/schedule';
import { useMemo, type ComponentProps } from 'react';

import { WalkInQueueAddForm } from './WalkInQueueAddForm';
import type { StaffRow } from './bookingsViewTypes';
import { useServiceStaffMap } from './useServiceStaffMap';

type FormProps = Omit<ComponentProps<typeof WalkInQueueAddForm>, 'performs' | 'servicesState' | 'onRetryServices'>;

/** «Добавить в очередь» of the cabinet: who performs what is read when the form opens. The administrator's desk gets it with its services. */
export function CabinetQueueAddForm({ team, ...form }: FormProps & { team: StaffRow[] }) {
    const { branchId, services } = form;
    const { serviceToStaffMap, loading, error, retry } = useServiceStaffMap(team);
    const performed = useMemo(() => new Map(team.map((member) => [member.id, new Set(filterServicesForStaff({
        services, targetBranchId: branchId, staffId: member.id, serviceToStaffMap,
        // A master sent here from another branch performs what is like their own services: the same name and length.
        isTemporaryTransfer: member.branch_id !== branchId,
    }).map(({ id }) => id))])), [team, services, branchId, serviceToStaffMap]);
    return (
        <WalkInQueueAddForm
            {...form}
            // A master who joined after the page was opened is not in the list: the server decides.
            performs={(staffId, serviceId) => performed.get(staffId)?.has(serviceId) ?? true}
            servicesState={error ? 'failed' : loading ? 'loading' : null}
            onRetryServices={retry}
        />
    );
}
