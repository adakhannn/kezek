import { getT } from '@/app/_components/i18n/server';
import { ClientChatsInbox } from '@/components/clientChat/ClientChatsInbox';
import { getBizContextForManagers } from '@/lib/authBiz';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** «Сообщения»: clients who asked for a person in the booking chat (docs/assistant/ASSISTANT.md §v7). The API checks the role. */
export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ thread?: string | string[] }> }) {
    const [t, { bizId }, query] = await Promise.all([getT(), getBizContextForManagers(), searchParams]);
    const thread = typeof query.thread === 'string' && UUID.test(query.thread) ? query.thread : null;
    return (
        <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 lg:px-8 lg:py-8">
            <div>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{t('clientChat.staff.title')}</h1>
                <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('clientChat.staff.subtitle')}</p>
            </div>
            <ClientChatsInbox key={bizId} bizId={bizId} initialThreadId={thread} />
        </main>
    );
}
