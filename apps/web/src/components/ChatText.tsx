import { Fragment, type ReactNode } from 'react';

/**
 * The small text format the assistants write (owner «Помощник» and the client chat on /b/[slug]): `**bold**`, lines that
 * start with "- " as a list, blank lines between paragraphs. Everything else stays plain text. Only React nodes are
 * built (never HTML), so a model or a salon text can inject no markup and no links; an unclosed `**` stays literal.
 */
export type ChatBlock = { kind: 'p'; lines: string[] } | { kind: 'ul'; items: string[] };

const LIST_ITEM = /^\s*- +/;

/** Splits the text into paragraphs and lists. Exported for tests. */
export function parseChatBlocks(text: string): ChatBlock[] {
    const blocks: ChatBlock[] = [];
    let current: ChatBlock | null = null;
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
        if (line.trim() === '') {
            current = null;
            continue;
        }
        if (LIST_ITEM.test(line)) {
            const item = line.replace(LIST_ITEM, '');
            if (current?.kind === 'ul') current.items.push(item);
            else {
                current = { kind: 'ul', items: [item] };
                blocks.push(current);
            }
        } else if (current?.kind === 'p') {
            current.lines.push(line);
        } else {
            current = { kind: 'p', lines: [line] };
            blocks.push(current);
        }
    }
    return blocks;
}

/** `**bold**` pairs as <strong>; an unclosed or empty pair stays as typed. */
export function renderInline(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    let rest = text;
    let key = 0;
    for (;;) {
        const open = rest.indexOf('**');
        if (open < 0) break;
        const close = rest.indexOf('**', open + 2);
        if (close < 0) break;
        if (close === open + 2) {
            out.push(rest.slice(0, close + 2));
            rest = rest.slice(close + 2);
            continue;
        }
        if (open > 0) out.push(rest.slice(0, open));
        out.push(<strong key={`b${key++}`} className="font-semibold">{rest.slice(open + 2, close)}</strong>);
        rest = rest.slice(close + 2);
    }
    if (rest) out.push(rest);
    return out;
}

export function ChatText({ text, className }: { text: string; className?: string }) {
    const blocks = parseChatBlocks(text);
    return (
        <div className={['space-y-2', className].filter(Boolean).join(' ')} data-testid="chat-text">
            {blocks.map((block, index) => (block.kind === 'ul'
                ? (
                    <ul key={index} className="list-disc space-y-1 pl-5">
                        {block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item)}</li>)}
                    </ul>
                )
                : (
                    <p key={index}>
                        {block.lines.map((line, lineIndex) => (
                            <Fragment key={lineIndex}>
                                {lineIndex > 0 && <br />}
                                {renderInline(line)}
                            </Fragment>
                        ))}
                    </p>
                )))}
        </div>
    );
}
