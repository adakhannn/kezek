/**
 * Cost of a question in micro-USD (1 USD = 1 000 000), from the usage the API reports. Prices in USD per 1M tokens
 * (docs/assistant/ASSISTANT.md §Cost). A cache write is priced at 1.25 × input (5-minute cache). A model missing from
 * the table is priced as the most expensive known one, so an unknown model never looks cheap.
 */
export type AssistantPrice = { input: number; output: number; cacheRead: number };

export const ASSISTANT_PRICES: Record<string, AssistantPrice> = {
    'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
    'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
    // Up to 100 000 tokens in a request, five times more above; ours are bounded far below (maxToolResultCharsTotal).
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
    // Server-side refusal fallbacks may answer on these.
    'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
    'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
    'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
};

const FALLBACK_PRICE: AssistantPrice = { input: 5, output: 25, cacheRead: 0.5 };

export type AssistantUsage = {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
};

export const emptyUsage = (): AssistantUsage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

export function priceOf(model: string): AssistantPrice {
    return ASSISTANT_PRICES[model] ?? FALLBACK_PRICE;
}

/** Micro-USD of one model call: tokens × USD per 1M tokens is exactly micro-USD. Rounded up. */
export function costMicroUsd(model: string, usage: AssistantUsage): number {
    const price = priceOf(model);
    const micro = usage.inputTokens * price.input
        + usage.outputTokens * price.output
        + usage.cacheReadTokens * price.cacheRead
        + usage.cacheWriteTokens * price.input * 1.25;
    return Math.ceil(micro);
}
