import Image from 'next/image';
import type { ReactNode } from 'react';

type AuthShellProps = {
    title: string;
    lead?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
    testId?: string;
};

/**
 * The auth pages' frame (client design §4.8, C §5.11): canvas background, no card on phones, a 400 px
 * column, the Kezek mark, the `title` heading and one ink2 lead line.
 */
export function AuthShell({ title, lead, children, footer, testId }: AuthShellProps) {
    return (
        <div className="mx-auto flex w-full max-w-[25rem] flex-col px-4 py-10 sm:py-14" data-testid={testId}>
            <div className="flex flex-col items-center text-center">
                <Image src="/logo-mark.png" alt="" width={82} height={56} priority className="h-14 w-auto" />
                <h1 className="kz-type-title mt-5 text-[var(--text-primary)]">
                    {title}
                </h1>
                {lead ? <div className="kz-type-body mt-2 text-[var(--text-secondary)]">{lead}</div> : null}
            </div>
            <div className="mt-8 space-y-3">{children}</div>
            {footer ? <div className="mt-8">{footer}</div> : null}
        </div>
    );
}
