import { DeskDayClient } from './DeskDayClient';
import { NoDesk } from './NoDesk';

import { readDeskDay } from '@/lib/administrator/desk';
import { deskDay } from '@/lib/administrator/deskDay';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';
import { todayStringInTz } from '@/lib/time';

export default async function AdministratorPage({ searchParams }: { searchParams: Promise<{ branch?: string; day?: string }> }) {
    const query = await searchParams;
    const { admin, branches } = await administratorPage('/administrator');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    const today = todayStringInTz(branch.timeZone);
    const day = deskDay(query.day, today);
    const bookings = await readDeskDay(admin, branch, day);
    return <DeskDayClient key={`${branch.id}:${day}`} branches={branches} branch={branch} day={day} today={today} bookings={bookings} />;
}
