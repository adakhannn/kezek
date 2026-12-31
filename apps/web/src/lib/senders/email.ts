// apps/web/src/lib/senders/email.ts
import { Resend } from 'resend';

import { getEmailFrom } from '@/lib/env';

let resendClient: Resend | null = null;

function getResend(): Resend {
    if (!resendClient) {
        const key = process.env.RESEND_API_KEY;
        if (!key) throw new Error('RESEND_API_KEY is not configured');
        resendClient = new Resend(key);
    }
    return resendClient;
}

export async function sendEmail(opts: {
    to: string;
    subject: string;
    html: string;
    text: string;
}) {
    const from = getEmailFrom();
    if (!from) throw new Error('EMAIL_FROM is not configured');
    // Resend answers a refusal (the daily limit, a bad address) instead of throwing it: without this a letter that never left counted as sent.
    const { error } = await getResend().emails.send({
        from,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
    });
    if (error) throw new Error(`EMAIL_REFUSED: ${error.name}`);
}
