import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { isApiMapPublished } from '@/lib/apiMapPublished';

/** Swagger UI exists outside production only (audit A18). */
export default function ApiDocsLayout({ children }: { children: ReactNode }) {
    if (!isApiMapPublished()) notFound();
    return children;
}
