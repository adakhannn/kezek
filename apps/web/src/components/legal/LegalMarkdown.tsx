import { Fragment, type ReactNode } from 'react';

import Link from '@/components/ui/IntentLink';
import type { Block, Inline } from '@/lib/legal/legalMarkdown';

/** Inline Markdown as React elements (server component: no client code, no raw HTML). */
function renderInline(nodes: Inline[]): ReactNode {
    return nodes.map((node, index) => {
        switch (node.type) {
            case 'text': return <Fragment key={index}>{node.text}</Fragment>;
            case 'strong': return <strong key={index} className="font-semibold text-[var(--text-primary)]">{renderInline(node.children)}</strong>;
            case 'em': return <em key={index}>{renderInline(node.children)}</em>;
            case 'code': return <code key={index} className="rounded bg-[var(--surface-raised)] px-1 text-sm">{node.text}</code>;
            case 'link':
                return node.href
                    ? <Link key={index} href={node.href} className="text-[var(--accent-text)] underline-offset-2 hover:underline">{renderInline(node.children)}</Link>
                    : <Fragment key={index}>{renderInline(node.children)}</Fragment>;
            default: return null;
        }
    });
}

function lines(rows: Inline[][]): ReactNode {
    return rows.map((row, index) => (
        <Fragment key={index}>
            {index > 0 ? <br /> : null}
            {renderInline(row)}
        </Fragment>
    ));
}

/** The blocks of a legal draft in the style of the terms and privacy pages. */
export function LegalMarkdown({ blocks }: { blocks: Block[] }) {
    return (
        <div className="min-w-0 space-y-4 break-words text-[var(--text-primary)] [&_h2]:break-words">
            {blocks.map((block, index) => {
                switch (block.type) {
                    case 'heading': {
                        const className = block.level === 2
                            ? 'mt-8 text-[22px] font-semibold leading-7 text-[var(--text-primary)]'
                            : 'mt-6 text-lg font-semibold text-[var(--text-primary)]';
                        return block.level === 2
                            ? <h2 key={index} className={className}>{renderInline(block.children)}</h2>
                            : <h3 key={index} className={className}>{renderInline(block.children)}</h3>;
                    }
                    case 'paragraph': return <p key={index} className="leading-relaxed">{lines(block.lines)}</p>;
                    case 'quote': return <blockquote key={index} className="border-l-2 border-[var(--border-strong)] pl-4 italic text-[var(--text-secondary)]">{lines(block.lines)}</blockquote>;
                    case 'rule': return <hr key={index} className="border-[var(--border-subtle)]" />;
                    case 'list': {
                        const items = block.items.map((item, itemIndex) => <li key={itemIndex} className="leading-relaxed">{renderInline(item)}</li>);
                        return block.ordered
                            ? <ol key={index} className="list-decimal space-y-2 pl-6">{items}</ol>
                            : <ul key={index} className="list-disc space-y-2 pl-6">{items}</ul>;
                    }
                    case 'table':
                        return (
                            <div key={index} className="overflow-x-auto">
                                <table className="min-w-full border-collapse text-sm">
                                    <thead>
                                        <tr>
                                            {block.header.map((cell, cellIndex) => (
                                                <th key={cellIndex} className="border border-[var(--border-subtle)] bg-[var(--surface-raised)] px-3 py-2 text-left font-semibold text-[var(--text-primary)]">
                                                    {renderInline(cell)}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {block.rows.map((row, rowIndex) => (
                                            <tr key={rowIndex}>
                                                {row.map((cell, cellIndex) => (
                                                    <td key={cellIndex} className="border border-[var(--border-subtle)] px-3 py-2 align-top">{renderInline(cell)}</td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        );
                    default: return null;
                }
            })}
        </div>
    );
}
