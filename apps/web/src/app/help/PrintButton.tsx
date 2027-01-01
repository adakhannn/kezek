'use client';

import { Printer } from 'lucide-react';

import { buttonStyles } from '@/components/ui/buttonStyles';

/** A sheet for the wall of the staff room: the header, the footer and the buttons stay out of print. */
export function PrintButton({ label }: { label: string }) {
    return (
        <button type="button" onClick={() => window.print()} className={buttonStyles({ variant: 'outline', className: 'kz-on-facade' })}>
            <Printer aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
            {label}
        </button>
    );
}
