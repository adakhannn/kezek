import { runDeskMove, runDeskMoveOptions } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: unknown) {
    return runDeskMoveOptions(req, context);
}

export async function POST(req: Request, context: unknown) {
    return runDeskMove(req, context);
}
