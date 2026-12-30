import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { copiesOfCookies } from '@/lib/keptCookies';

/** Nobody is asked, and nothing is saved here: the browser gets copies of its own cookies. */
export async function runKeepCookiesHttp(request: Request): Promise<NextResponse> {
    const held = await cookies();
    const response = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    for (const { name, value, options } of copiesOfCookies((cookie) => held.get(cookie)?.value, new URL(request.url).protocol === 'https:')) {
        response.cookies.set(name, value, options);
    }
    return response;
}
