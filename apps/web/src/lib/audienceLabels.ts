import type { BusinessAudience } from '@shared-client/audience';

/** Dictionary keys of «Женщинам / Мужчинам / Всем» (docs/AUDIENCE_SPLIT.md). */
export const AUDIENCE_OPTION_KEYS = {
    women: 'audience.option.women',
    men: 'audience.option.men',
    all: 'audience.option.all',
} as const satisfies Record<BusinessAudience, string>;
