import { NoDesk } from '@/app/administrator/NoDesk';
import { LoadFailedNotice } from '@/components/LoadFailedNotice';
import { ShareKit } from '@/components/share/ShareKit';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';
import { loadShare } from '@/lib/shareTargets';

/**
 * «Как рассказать клиентам» of the administrator, who answers the clients: the business, their own branches and the masters there.
 * `?qr=1` is «QR мастера» of the day: the code is on the screen at once, of the first master of the branch.
 */
export default async function AdministratorSharePage({ searchParams }: { searchParams: Promise<{ branch?: string; qr?: string }> }) {
    const query = await searchParams;
    const { admin, branches } = await administratorPage('/administrator/share');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    const share = await loadShare(admin, branch.bizId, { branchIds: branches.map(({ id }) => id) });
    if (!share) return <LoadFailedNotice />;
    const withQr = query.qr === '1';
    const master = withQr ? share.targets.find((target) => target.kind === 'master' && target.branchId === branch.id) : undefined;
    return <div className="max-w-3xl"><ShareKit key={branch.id} share={share} cabinet="administrator" back={`/administrator?branch=${branch.id}`} opened={master?.id ?? branch.id} withQr={withQr} /></div>;
}
