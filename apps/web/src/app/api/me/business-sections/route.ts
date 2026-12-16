import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMemberSectionsHttp } from '@/lib/sections/sectionsHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Which sections of a business its team sees (docs/BUSINESS_SECTIONS.md); the app's menus read it. */
export async function GET(req: Request) {
    return withErrorHandler('MemberBusinessSections', async () => runMemberSectionsHttp(req));
}
