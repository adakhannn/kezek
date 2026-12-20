import { DeskHeader } from '@/app/administrator/DeskHeader';
import { NoDesk } from '@/app/administrator/NoDesk';
import { ClientChatsInbox } from '@/components/clientChat/ClientChatsInbox';
import { administratorPage, chosenBranch } from '@/lib/administrator/pageAccess';

/** «Сообщения» of the administrator (docs/assistant/ASSISTANT.md §v7): the conversations belong to the business, not to a branch. */
export default async function AdministratorMessagesPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
    const query = await searchParams;
    const { branches } = await administratorPage('/administrator/messages');
    const branch = chosenBranch(branches, query.branch);
    if (!branch) return <NoDesk />;
    return (
        <>
            <DeskHeader tab="messages" branches={branches} branchId={branch.id} />
            <ClientChatsInbox key={branch.bizId} bizId={branch.bizId} />
        </>
    );
}
