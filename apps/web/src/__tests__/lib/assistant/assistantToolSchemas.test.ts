/**
 * Guard for the strict tool schemas of «Помощник». ac6d7d5e sent `type: ["string","null"]` and an enum with null under
 * `strict: true` and every question on prod failed with api_400 (reverted in 1955eb15). Whatever the exact cause, the
 * tools stay on the plain, well-trodden subset: no type arrays, no null in enums, no anyOf/oneOf/allOf/not, and the
 * request-wide limits of strict schemas are checked here.
 *
 * Limits (Claude docs, Structured outputs -> "JSON schema limitations" and "Schema complexity limits",
 * https://platform.claude.com/docs/en/build-with-claude/structured-outputs): per request at most 20 strict tools,
 * 24 optional parameters in total across all strict schemas (every property not listed in `required` counts), and 16
 * parameters with union types (anyOf or type arrays). Not supported: oneOf, not, recursive schemas, numerical
 * constraints (minimum, maximum, multipleOf), string constraints (minLength, maxLength), array constraints beyond
 * minItems 0 or 1, additionalProperties other than false (every object must set it to false).
 */
import { ASSISTANT_TOOLS, assistantToolsFor } from '@/lib/assistant/assistantTools';
import { CLIENT_ASSISTANT_TOOLS } from '@/lib/assistant/clientAssistantTools';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const MAX_STRICT_TOOLS = 20;
const MAX_OPTIONAL_PARAMS = 24;
const MAX_UNION_PARAMS = 16;
const UNSUPPORTED_KEYWORDS = ['oneOf', 'anyOf', 'allOf', 'not', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
    'multipleOf', 'minLength', 'maxLength', 'maxItems', 'uniqueItems', 'patternProperties', '$ref'];

type Schema = Record<string, unknown>;

/** Every problem found in one schema node and its children, with a JSON path. */
function problems(node: unknown, path: string): string[] {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return [];
    const schema = node as Schema;
    const out: string[] = [];
    if (Array.isArray(schema.type)) out.push(`${path}: type array ${JSON.stringify(schema.type)} (a union type)`);
    if (schema.type === 'null') out.push(`${path}: type null`);
    if (Array.isArray(schema.enum) && schema.enum.some((value) => value === null || typeof value === 'object')) {
        out.push(`${path}: enum with null or a complex value`);
    }
    for (const keyword of UNSUPPORTED_KEYWORDS) if (keyword in schema) out.push(`${path}: ${keyword}`);
    if (typeof schema.minItems === 'number' && schema.minItems > 1) out.push(`${path}: minItems > 1`);
    if (schema.type === 'object' && schema.additionalProperties !== false) out.push(`${path}: additionalProperties must be false`);
    const properties = (schema.properties ?? {}) as Record<string, unknown>;
    for (const [key, child] of Object.entries(properties)) out.push(...problems(child, `${path}.${key}`));
    if (schema.items) out.push(...problems(schema.items, `${path}[]`));
    return out;
}

function optionalCount(schema: Schema): number {
    const properties = Object.keys((schema.properties ?? {}) as Record<string, unknown>);
    const required = new Set((schema.required ?? []) as string[]);
    let count = properties.filter((key) => !required.has(key)).length;
    for (const child of Object.values((schema.properties ?? {}) as Record<string, Schema>)) {
        if (child?.type === 'object') count += optionalCount(child);
        if (child?.type === 'array' && (child.items as Schema | undefined)?.type === 'object') count += optionalCount(child.items as Schema);
    }
    return count;
}

/** Parameters with a union type (anyOf or a type array), at any depth: the API allows 16 per request, we use none. */
function unionCount(node: unknown): number {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return 0;
    const schema = node as Schema;
    let count = Array.isArray(schema.type) || 'anyOf' in schema ? 1 : 0;
    for (const child of Object.values((schema.properties ?? {}) as Record<string, unknown>)) count += unionCount(child);
    if (schema.items) count += unionCount(schema.items);
    return count;
}

// The owner assistant's tools and the client booking chat's (v3): each request sends one of these sets.
const ALL_TOOLS = [
    ...ASSISTANT_TOOLS.map((tool) => [`owner ${tool.name}`, tool] as const),
    ...CLIENT_ASSISTANT_TOOLS.map((tool) => [`client ${tool.name}`, tool] as const),
];
const TOOL_SETS = [
    ['owner (all)', ASSISTANT_TOOLS],
    ['owner (no booking)', assistantToolsFor(false)],
    ['client chat', CLIENT_ASSISTANT_TOOLS],
] as const;

describe('strict tool schemas stay within what the API accepts', () => {
    test.each(ALL_TOOLS)('%s: only supported, non-union JSON Schema', (_name, tool) => {
        expect(tool.strict).toBe(true);
        const schema = tool.input_schema as unknown as Schema;
        expect(Array.isArray(schema.required)).toBe(true);
        for (const key of schema.required as string[]) expect(Object.keys(schema.properties as object)).toContain(key);
        expect(problems(schema, tool.name)).toEqual([]);
    });

    test.each(TOOL_SETS)('request-wide limits of the %s set: strict tools, optional and union parameters', (_set, tools) => {
        const strict = (tools as ReadonlyArray<{ strict?: boolean; input_schema: unknown }>).filter((tool) => tool.strict);
        expect(strict.length).toBe(tools.length);
        expect(strict.length).toBeLessThanOrEqual(MAX_STRICT_TOOLS);
        const optional = strict.reduce((sum, tool) => sum + optionalCount(tool.input_schema as Schema), 0);
        expect(optional).toBeLessThanOrEqual(MAX_OPTIONAL_PARAMS);
        const unions = strict.reduce((sum, tool) => sum + unionCount(tool.input_schema), 0);
        expect(unions).toBeLessThanOrEqual(MAX_UNION_PARAMS);
        expect(unions).toBe(0);
    });

    test('the guard itself catches the shapes that broke prod', () => {
        const broken = {
            type: 'object', additionalProperties: false, required: ['a', 'b'],
            properties: { a: { type: ['string', 'null'] }, b: { type: 'string', enum: ['x', null] }, c: { anyOf: [{ type: 'string' }] } },
        };
        expect(problems(broken, 't')).toEqual(expect.arrayContaining([
            expect.stringContaining('t.a: type array'), expect.stringContaining('t.b: enum with null'), 't.c: anyOf',
        ]));
        expect(optionalCount(broken)).toBe(1);
        expect(unionCount(broken)).toBe(2);
    });
});
