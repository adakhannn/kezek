/**
 * A database of a few rows for route tests that must notice what a query reads: an unknown table, a filter or a selected column that
 * the row does not have is an error, every filter works, and the answer holds the selected columns only. A join PostgREST would
 * refuse as ambiguous (PGRST201) is an error too.
 */
export type Row = Record<string, unknown>;
type Column = { name: string; inner: Column[] | null; named: boolean };
/** Two tables with more than one way between them: the foreign key has to be named. */
const AMBIGUOUS = new Set(['branches>businesses']);

function parse(list: string): Column[] {
    const parts: string[] = [];
    let depth = 0;
    let part = '';
    for (const char of list) {
        if (char === ',' && depth === 0) { parts.push(part); part = ''; continue; }
        if (char === '(') depth += 1;
        if (char === ')') depth -= 1;
        part += char;
    }
    return [...parts, part].map((item) => {
        const match = /^(?:(\w+):)?(\w+)(?:!\w+)*(?:\(([^]*)\))?$/.exec(item.trim());
        if (!match) throw new Error(`strictDb: cannot read the column «${item.trim()}»`);
        return { name: match[1] ?? match[2], inner: match[3] === undefined ? null : parse(match[3]), named: item.includes('_fkey') };
    });
}

function field(table: string, row: Row, name: string): unknown {
    if (!(name in row)) throw new Error(`strictDb: ${table} has no column «${name}» in this test`);
    return row[name];
}

function pick(table: string, row: Row, columns: Column[]): Row {
    return Object.fromEntries(columns.map(({ name, inner, named }) => {
        if (inner && !named && AMBIGUOUS.has(`${table}>${name}`)) throw new Error(`strictDb: name the foreign key between ${table} and ${name}`);
        const value = field(table, row, name);
        if (!inner || value === null) return [name, value];
        return [name, Array.isArray(value) ? value.map((item) => pick(name, item as Row, inner)) : pick(name, value as Row, inner)];
    }));
}

export type Read = { table: string; columns: string; filters: Array<[op: string, column: string, value: unknown]> };

/** `reads` fills with every query, for the tests that say which columns may be asked for. */
export function strictDb(tables: () => Record<string, Row[]>, reads: Read[] = []) {
    return (table: string) => {
        const all = tables()[table];
        if (!all) throw new Error(`strictDb: nobody expected a read of ${table}`);
        let rows = all;
        let columns: Column[] | null = null;
        const read: Read = { table, columns: '', filters: [] };
        const keep = (op: string, path: string, value: unknown, test: (cell: unknown) => boolean) => {
            read.filters.push([op, path, value]);
            rows = rows.filter((row) => test(path.split('.').reduce<unknown>((at, name) => field(table, at as Row, name), row)));
            return query;
        };
        const answer = () => {
            if (!columns) throw new Error(`strictDb: ${table} is read without select`);
            reads.push(read);
            return rows.map((row) => pick(table, row, columns as Column[]));
        };
        const query = {
            select: (list: string) => { read.columns = list; columns = parse(list); return query; },
            order: () => query, limit: () => query,
            eq: (path: string, value: unknown) => keep('eq', path, value, (cell) => cell === value),
            in: (path: string, values: unknown[]) => keep('in', path, values, (cell) => values.includes(cell)),
            gte: (path: string, value: string) => keep('gte', path, value, (cell) => Date.parse(String(cell)) >= Date.parse(value)),
            lt: (path: string, value: string) => keep('lt', path, value, (cell) => Date.parse(String(cell)) < Date.parse(value)),
            maybeSingle: async () => ({ data: answer()[0] ?? null, error: null }),
            then: (done: (value: unknown) => unknown, failed?: (error: unknown) => unknown) => Promise.resolve().then(() => ({ data: answer(), error: null })).then(done, failed),
        };
        return query;
    };
}
