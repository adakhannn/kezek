import { withLocalizedMessages } from '@/lib/serverMessages';
import { runUserLifecycleHttp } from '@/lib/userLifecycleHttpService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = withLocalizedMessages((req: Request, context: unknown) => runUserLifecycleHttp(req, context, 'delete'));

export const DELETE = POST;
