import Anthropic from '@anthropic-ai/sdk';

/**
 * The Anthropic client of «Помощник», server only. The key is ANTHROPIC_API_KEY in the deployment (set by the owner,
 * never in the repository). One retry of 429/5xx and 100 s per attempt, so two attempts fit inside the 240 s hard deadline
 * of a question (ASSISTANT_DEADLINE_MS), which aborts every call through its signal anyway.
 */
export function createAssistantClient(): Anthropic {
    return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 100_000 });
}
