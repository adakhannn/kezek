/**
 * The deployment gate and the bounds of the AI business assistant «Помощник» (docs/assistant/ASSISTANT.md).
 * ASSISTANT_ENABLED === 'true' AND ANTHROPIC_API_KEY switch on the model for every feature (the client booking chats
 * too). «Помощник» in the cabinet and «Совет ИИ» of the weekly digest also need CABINET_ASSISTANT_ENABLED === 'true':
 * they stay off until the paid plans start (audit P6). Off, the chat
 * answers 503 assistant_unavailable, the quota endpoint says enabled:false and the dashboard shows no nav item.
 */

/** The model unless ASSISTANT_MODEL names another one. */
export const ASSISTANT_DEFAULT_MODEL = 'claude-opus-5-5';

/** Cost guard of one question (one user message = one question of the quota). */
export const ASSISTANT_LIMITS = {
    /** Rounds in which the model may call tools; after the last one it must answer with what it has. */
    maxToolRounds: 6,
    /** max_tokens of every model call. */
    maxTokens: 8192,
    /** Tool calls the model may make in one round; extra ones get an error result. */
    maxToolCallsPerRound: 4,
    /** Characters of all tool results of one question; past it tools answer an error and the model must answer. */
    maxToolResultCharsTotal: 40000,
    /** Earlier messages the client may send (older ones are dropped). */
    maxHistoryMessages: 12,
    /** Characters of one earlier message (longer ones are cut). */
    maxHistoryChars: 2000,
    /** Characters of the question itself (longer is a 400). */
    maxQuestionChars: 1000,
    /** Rows of any list a tool returns. */
    maxToolRows: 20,
    /** Characters of one tool result sent to the model. */
    maxToolResultChars: 12000,
    /** Questions per minute per user and business. */
    questionsPerMinute: 5,
} as const;

export function assistantEnabled(): boolean {
    return process.env.ASSISTANT_ENABLED === 'true' && Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}

/** «Помощник» of the cabinet and «Совет ИИ»; the client booking chats do not depend on it. */
export function cabinetAssistantEnabled(): boolean {
    return assistantEnabled() && process.env.CABINET_ASSISTANT_ENABLED === 'true';
}

export function assistantModel(): string {
    const configured = process.env.ASSISTANT_MODEL?.trim();
    return configured && /^[a-z0-9][a-z0-9.-]{2,79}$/.test(configured) ? configured : ASSISTANT_DEFAULT_MODEL;
}
