import { runDeskActivity } from '@/lib/reception/screenHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    return runDeskActivity(req);
}
