import { runDeskBookings, runDeskNewBooking } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return runDeskBookings(req);
}

export async function POST(req: Request) {
    return runDeskNewBooking(req);
}
