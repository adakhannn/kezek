import { DeskNewBookingClient } from './DeskNewBookingClient';

import { NoDesk } from '@/app/administrator/NoDesk';
import { readDeskOptions } from '@/lib/administrator/desk';
import { deskDay } from '@/lib/administrator/deskDay';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';
import { todayStringInTz } from '@/lib/time';

export default async function AdministratorNewBookingPage({ searchParams }: { searchParams: Promise<{ branch?: string; day?: string }> }) {
    const query = await searchParams;
    const { admin, branches } = await administratorPage('/administrator/new');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    const today = todayStringInTz(branch.timeZone);
    const day = deskDay(query.day, today);
    const options = await readDeskOptions(admin, branch);
    return <DeskNewBookingClient key={branch.id} branches={branches} branch={branch} today={today} day={day < today ? today : day} options={options} />;
}
