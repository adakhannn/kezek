import { runDeskDoor } from '@/lib/reception/doorHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    return runDeskDoor(req);
}
