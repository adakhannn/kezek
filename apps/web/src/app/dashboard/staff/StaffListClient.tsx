'use client';

import { useState } from 'react';

import { RestoreStaffButton } from './RestoreStaffButton';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import Link from '@/components/ui/IntentLink';
import { PersonAvatar } from '@/components/ui/PersonAvatar';

export type StaffRow = {
    id: string;
    full_name: string;
    is_active: boolean | null;
    branch_id: string;
    avatar_url?: string | null;
    /** False: a card without a Kelchi account (added by name), which can be linked by invitation. */
    has_account?: boolean;
    /** False: no client can book this master for want of it. Null: could not be read. */
    has_services?: boolean | null;
    has_schedule?: boolean | null;
    branches: { name: string } | null;
};

/** With more people than this a name is typed sooner than found. */
const SEARCH_AFTER = 10;
const LIST = 'divide-y divide-[var(--border-subtle)]';
const CARD = 'overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)]';
const ROW = 'flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 transition hover:bg-[var(--surface-raised)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)]';

/** Everybody in one list, a line each; the card behind it holds the rest. What keeps clients from booking a master is said here already. */
export default function StaffListClient({ initialRows, pendingInvitationStaffIds = [] }: {
    initialRows: StaffRow[];
    /** Cards whose invited person has not answered yet: an account invited (API-06) or a link not used. */
    pendingInvitationStaffIds?: string[];
}) {
    const { t } = useLanguage();
    const [query, setQuery] = useState('');
    const wanted = query.trim().toLowerCase();
    const rows = initialRows.filter((row) => row.full_name.toLowerCase().includes(wanted));
    const working = rows.filter((row) => row.is_active);
    const hidden = rows.filter((row) => !row.is_active);
    const severalBranches = new Set(initialRows.map((row) => row.branch_id)).size > 1;

    function person(row: StaffRow, marks: string[]) {
        return (
            <Link href={`/dashboard/staff/${row.id}`} className={ROW}>
                <PersonAvatar name={row.full_name} avatarUrl={row.avatar_url} />
                <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium text-[var(--text-primary)]">{row.full_name}</span>
                    {severalBranches ? <span className="type-caption block break-words text-[var(--text-secondary)]">{row.branches?.name ?? t('staff.card.branchNotSet')}</span> : null}
                    {marks.length > 0 ? <span className="mt-1.5 flex flex-wrap gap-1.5">{marks.map((mark) => <Badge key={mark} variant={mark === 'staff.list.noServices' || mark === 'staff.list.noSchedule' ? 'warning' : 'neutral'}>{t(mark)}</Badge>)}</span> : null}
                </span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">›</span>
            </Link>
        );
    }

    function marksOf(row: StaffRow) {
        const invited = pendingInvitationStaffIds.includes(row.id);
        return [
            row.has_services === false && 'staff.list.noServices',
            row.has_schedule === false && 'staff.list.noSchedule',
            invited && 'staff.card.invitationPending',
            row.has_account === false && !invited && 'staff.list.noAccess',
        ].filter((mark): mark is string => Boolean(mark));
    }

    if (initialRows.length === 0) {
        return (
            <div className={`${CARD} px-4 py-8 text-center`}>
                <p className="font-medium text-[var(--text-primary)]">{t('staff.empty.noStaff')}</p>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{t('staff.empty.noStaffDesc')}</p>
            </div>
        );
    }
    return (
        <div className="space-y-4">
            {initialRows.length > SEARCH_AFTER ? (
                <Input type="search" aria-label={t('staff.search.placeholder')} placeholder={t('staff.search.placeholder')} value={query} onChange={(event) => setQuery(event.target.value)} />
            ) : null}
            {rows.length === 0 ? <p role="status" className="text-sm text-[var(--text-secondary)]">{t('staff.empty.notFound')}</p> : null}
            {working.length > 0 ? (
                <ul className={`${CARD} ${LIST}`} data-testid="staff-list">
                    {working.map((row) => <li key={row.id} className="flex">{person(row, marksOf(row))}</li>)}
                </ul>
            ) : null}
            {hidden.length > 0 ? (
                // Open while somebody is looked for by name: the person may be here.
                <details key={wanted ? 'found' : 'all'} open={wanted !== ''} className={`group ${CARD}`} data-testid="staff-hidden">
                    <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-[var(--text-secondary)]">
                        {t('staff.list.hidden').replace('{count}', String(hidden.length))}
                        <span aria-hidden="true" className="text-[var(--text-muted)] transition-transform group-open:rotate-90">›</span>
                    </summary>
                    <ul className={`border-t border-[var(--border-subtle)] ${LIST}`}>
                        {hidden.map((row) => (
                            <li key={row.id} className="flex items-center gap-2 pr-4">
                                {person(row, [])}
                                <RestoreStaffButton id={row.id} />
                            </li>
                        ))}
                    </ul>
                </details>
            ) : null}
        </div>
    );
}
