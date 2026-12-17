import { runAdministratorsListHttp } from '@/lib/administrator/team';
import { withErrorHandler } from '@/lib/apiErrorHandler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
    return withErrorHandler('Administrators', () => runAdministratorsListHttp());
}
