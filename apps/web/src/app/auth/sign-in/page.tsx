// apps/web/src/app/auth/sign-in/page.tsx
import { headers } from 'next/headers';
import { Suspense } from 'react';

import { AuthPageLoading } from '@/app/auth/_components/AuthPageLoading';
import SignInPage from '@/app/auth/sign-in/SignInPage';
import { embeddingApp } from '@/lib/inAppBrowser';

export default async function Page() {
    const insideApp = embeddingApp((await headers()).get('user-agent'));
    return (
        <Suspense fallback={<AuthPageLoading />}>
            <SignInPage insideApp={insideApp} />
        </Suspense>
    );
}
