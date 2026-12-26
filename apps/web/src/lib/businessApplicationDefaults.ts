/** The phone a business application starts with: the contact phone first, then the ones a provider has confirmed. */
export function selectBusinessApplicationPhone(params: {
    profilePhone?: string | null;
    accountPhone?: string | null;
    metadataPhone?: string | null;
    whatsAppPhone?: string | null;
    whatsAppVerified?: boolean | null;
}): string {
    const candidates = [
        params.profilePhone,
        params.accountPhone,
        params.metadataPhone,
        params.whatsAppVerified ? params.whatsAppPhone : null,
    ];

    return candidates.find((candidate) => typeof candidate === 'string' && candidate.trim())
        ?.trim() ?? '';
}
