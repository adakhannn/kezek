import { runDeskSlots } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return runDeskSlots(req);
}
