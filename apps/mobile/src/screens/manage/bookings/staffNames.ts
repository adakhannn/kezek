import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { fetchStaffList } from '../../manageStaff/api';
import { staffQueryKeys } from '../../manageStaff/queryKeys';
import type { BranchOption, StaffOption } from './bookingsData';

const nameKey = (name: string) => name.trim().toLowerCase();

/** Masters whose name another active master of the business shares (lower-cased names). */
export function namesakeIds(staff: readonly StaffOption[]): Set<string> {
    const count = new Map<string, number>();
    for (const member of staff) count.set(nameKey(member.full_name), (count.get(nameKey(member.full_name)) ?? 0) + 1);
    return new Set(staff.filter((member) => (count.get(nameKey(member.full_name)) ?? 0) > 1).map((member) => member.id));
}

/** Namesakes that also share a branch: only a contact tells them apart. */
export function namesakesNeedContacts(staff: readonly StaffOption[]): boolean {
    const seen = new Set<string>();
    for (const member of staff) {
        const key = `${nameKey(member.full_name)}|${member.branch_id}`;
        if (seen.has(key)) return true;
        seen.add(key);
    }
    return false;
}

/**
 * The second line that tells two masters with one name apart, as the staff list does: the
 * branch, and the contact (e-mail or phone) when they also work in the same branch. Masters with a
 * unique name get no note.
 */
export function staffNamesakeNotes(
    staff: readonly StaffOption[],
    branches: readonly BranchOption[],
    contacts?: ReadonlyMap<string, string | null>,
): Map<string, string> {
    const namesakes = namesakeIds(staff);
    const branchName = new Map(branches.map((branch) => [branch.id, branch.name]));
    const sameBranch = new Map<string, number>();
    for (const member of staff) {
        if (!namesakes.has(member.id)) continue;
        const key = `${nameKey(member.full_name)}|${member.branch_id}`;
        sameBranch.set(key, (sameBranch.get(key) ?? 0) + 1);
    }
    const notes = new Map<string, string>();
    for (const member of staff) {
        if (!namesakes.has(member.id)) continue;
        const parts: string[] = [];
        const branch = branchName.get(member.branch_id);
        if (branch) parts.push(branch);
        const contact = contacts?.get(member.id);
        if ((sameBranch.get(`${nameKey(member.full_name)}|${member.branch_id}`) ?? 0) > 1 && contact) parts.push(contact);
        if (parts.length > 0) notes.set(member.id, parts.join(' · '));
    }
    return notes;
}

/** "Name · note" for pickers that show one line per master. */
export function staffPickerLabel(member: StaffOption, notes: ReadonlyMap<string, string>): string {
    const note = notes.get(member.id);
    return note ? `${member.full_name} · ${note}` : member.full_name;
}

/**
 * The namesake notes of the bookings screens. The contacts come from the staff list (the website's
 * /api/dashboard/staff) and are read only when two masters share both name and branch.
 */
export function useStaffNamesakeNotes(
    bizId: string,
    staff: readonly StaffOption[],
    branches: readonly BranchOption[],
): Map<string, string> {
    const needContacts = useMemo(() => namesakesNeedContacts(staff), [staff]);
    const list = useQuery({
        queryKey: staffQueryKeys.list(bizId),
        queryFn: () => fetchStaffList(bizId),
        enabled: needContacts,
        staleTime: 5 * 60_000,
    });
    const contacts = useMemo(() => {
        if (!list.data) return undefined;
        return new Map(list.data.rows.map((row) => [row.id, row.email || row.phone || null]));
    }, [list.data]);
    return useMemo(() => staffNamesakeNotes(staff, branches, contacts), [staff, branches, contacts]);
}
