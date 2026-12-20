import { NextResponse } from 'next/server';

import { isApiMapPublished } from '@/lib/apiMapPublished';
import { swaggerSpec } from '@/lib/swagger';

/** OpenAPI consumers require the document at the JSON root, without ok/data. Not on production (audit A18). */
export async function GET() {
    if (!isApiMapPublished()) return new NextResponse(null, { status: 404 });
    return NextResponse.json(swaggerSpec);
}
