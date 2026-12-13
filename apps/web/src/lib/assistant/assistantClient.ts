import Anthropic from '@anthropic-ai/sdk';

/**
 * The Anthropic client of «Помощник», server only. The key is ANTHROPIC_API_KEY in the deployment (set by the owner,
 * never in the repository); the SDK retries 429/5xx twice. One call may stream for a while, hence 90 s per request.
 */
export function createAssistantClient(): Anthropic {
    return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 90_000 });
}
