/**
 * A small Markdown reader for the legal drafts of docs/legal (headings, paragraphs, lists, tables,
 * quotes, rules; bold, italic, code and links inline). Enough for those documents: no HTML, no
 * nesting beyond one list level. The pages render the blocks as React elements, so no raw HTML is
 * ever injected.
 */

export type Inline =
    | { type: 'text'; text: string }
    | { type: 'strong'; children: Inline[] }
    | { type: 'em'; children: Inline[] }
    | { type: 'code'; text: string }
    | { type: 'link'; href: string | null; children: Inline[] };

export type Block =
    | { type: 'heading'; level: 2 | 3 | 4; children: Inline[] }
    | { type: 'paragraph'; lines: Inline[][] }
    | { type: 'list'; ordered: boolean; items: Inline[][] }
    | { type: 'table'; header: Inline[][]; rows: Inline[][][] }
    | { type: 'quote'; lines: Inline[][] }
    | { type: 'rule' };

/** Maps a link target of the document to a site path, or null to render plain text. */
export type LinkResolver = (href: string) => string | null;

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/;

export function parseInline(text: string, resolve: LinkResolver): Inline[] {
    const out: Inline[] = [];
    let rest = text;
    while (rest) {
        const match = INLINE.exec(rest);
        if (!match) { out.push({ type: 'text', text: rest }); break; }
        if (match.index > 0) out.push({ type: 'text', text: rest.slice(0, match.index) });
        const token = match[0];
        if (token.startsWith('**')) out.push({ type: 'strong', children: parseInline(token.slice(2, -2), resolve) });
        else if (token.startsWith('`')) out.push({ type: 'code', text: token.slice(1, -1) });
        else if (token.startsWith('[')) {
            const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
            out.push({ type: 'link', href: link ? resolve(link[2]) : null, children: parseInline(link ? link[1] : token, resolve) });
        } else out.push({ type: 'em', children: parseInline(token.slice(1, -1), resolve) });
        rest = rest.slice(match.index + token.length);
    }
    return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
const isTableRule = (line: string) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test(line.trim());

export function parseMarkdown(markdown: string, resolve: LinkResolver = () => null): Block[] {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const blocks: Block[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) { i++; continue; }
        const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
        if (heading) {
            const level = Math.min(4, Math.max(2, heading[1].length + 1)) as 2 | 3 | 4;
            blocks.push({ type: 'heading', level, children: parseInline(heading[2], resolve) });
            i++;
            continue;
        }
        if (/^(-{3,}|\*{3,})$/.test(trimmed)) { blocks.push({ type: 'rule' }); i++; continue; }
        if (trimmed.startsWith('|')) {
            const tableLines: string[] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) tableLines.push(lines[i++]);
            const [head, ...body] = tableLines;
            const rows = body.filter(row => !isTableRule(row));
            blocks.push({
                type: 'table',
                header: cells(head).map(cell => parseInline(cell, resolve)),
                rows: rows.map(row => cells(row).map(cell => parseInline(cell, resolve))),
            });
            continue;
        }
        if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
            const ordered = /^\d+\.\s+/.test(trimmed);
            const items: Inline[][] = [];
            while (i < lines.length) {
                const current = lines[i].trim();
                const item = ordered ? /^\d+\.\s+(.*)$/.exec(current) : /^[-*]\s+(.*)$/.exec(current);
                if (item) { items.push(parseInline(item[1], resolve)); i++; continue; }
                // A continuation line of the previous item (indented, not a new block).
                if (current && /^\s{2,}/.test(lines[i]) && items.length) {
                    items[items.length - 1].push({ type: 'text', text: ' ' }, ...parseInline(current, resolve));
                    i++;
                    continue;
                }
                break;
            }
            blocks.push({ type: 'list', ordered, items });
            continue;
        }
        if (trimmed.startsWith('>')) {
            const quote: Inline[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('>')) quote.push(parseInline(lines[i++].trim().replace(/^>\s?/, ''), resolve));
            blocks.push({ type: 'quote', lines: quote });
            continue;
        }
        const paragraph: Inline[][] = [];
        while (i < lines.length) {
            const current = lines[i].trim();
            if (!current || /^(#{1,4}\s|[-*]\s|\d+\.\s|\||>|-{3,}$)/.test(current)) break;
            paragraph.push(parseInline(current, resolve));
            i++;
        }
        blocks.push({ type: 'paragraph', lines: paragraph });
    }
    return blocks;
}

/** The document body after its working preamble (title, status, placeholders) and the first rule. */
export function legalDraftBody(markdown: string): string {
    const normalized = markdown.replace(/\r\n/g, '\n');
    const match = /\n-{3,}\n/.exec(normalized);
    return match ? normalized.slice(match.index + match[0].length) : normalized;
}
