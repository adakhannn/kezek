import { DeskHeader } from '@/app/administrator/DeskHeader';
import { NoDesk } from '@/app/administrator/NoDesk';
import { WalkInQueuePanel } from '@/app/dashboard/bookings/components/WalkInQueuePanel';
import { readDeskOptions } from '@/lib/administrator/desk';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';

export default async function AdministratorQueuePage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
    const query = await searchParams;
    const { admin, branches } = await administratorPage('/administrator/queue');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    const { services, staff } = await readDeskOptions(admin, branch);
    return (
        <>
            <DeskHeader tab="queue" branches={branches} branchId={branch.id} />
            <WalkInQueuePanel
                key={branch.id}
                desk
                branches={[{ id: branch.id, name: branch.name }]}
                services={services.map((service) => ({ ...service, branch_id: branch.id }))}
                performers={staff}
                timezone={branch.timeZone}
            />
        </>
    );
}
