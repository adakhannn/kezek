import { runDeskAttendance } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: unknown) {
    return runDeskAttendance(req, context);
}
