import { NoDesk } from '@/app/administrator/NoDesk';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { ShareKit } from '@/components/share/ShareKit';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';
import { loadShare } from '@/lib/shareTargets';

/** «Как рассказать клиентам» of the administrator, who answers the clients: the business, their own branches and the masters there. */
export default async function AdministratorSharePage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
    const query = await searchParams;
    const { admin, branches } = await administratorPage('/administrator/share');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    const share = await loadShare(admin, branch.bizId, { branchIds: branches.map(({ id }) => id) });
    if (!share) return <LoadFailedNotice />;
    return <div className="max-w-3xl"><ShareKit key={branch.id} share={share} cabinet="administrator" back={`/administrator?branch=${branch.id}`} opened={branch.id} /></div>;
}
