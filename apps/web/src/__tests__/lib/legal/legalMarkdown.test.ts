import fs from 'node:fs';
import path from 'node:path';

import { resolveLegalLink } from '@/app/legal/LegalDraftPage';
import { BUSINESS_OFFER_DRAFT_MD, TARIFF_RULES_DRAFT_MD } from '@/generated/legalDrafts';
import { legalDraftBody, parseInline, parseMarkdown } from '@/lib/legal/legalMarkdown';

jest.mock('@/app/_components/i18n/legal', () => ({ getLegalT: jest.fn() }));

const repoRoot = path.resolve(__dirname, '../../../../../..');

describe('legal drafts module', () => {
    test('matches docs/legal (run node scripts/generate-legal-drafts.mjs --write after editing them)', () => {
        const read = (file: string) => fs.readFileSync(path.join(repoRoot, file), 'utf8').replace(/\r\n/g, '\n');
        expect(BUSINESS_OFFER_DRAFT_MD).toBe(read('docs/legal/BUSINESS_OFFER_DRAFT.md'));
        expect(TARIFF_RULES_DRAFT_MD).toBe(read('docs/legal/TARIFF_RULES_DRAFT.md'));
    });

    test('the page body starts after the working preamble', () => {
        const body = legalDraftBody(BUSINESS_OFFER_DRAFT_MD);
        expect(body).not.toContain('Статус: черновик');
        expect(body).toContain('ПУБЛИЧНАЯ ОФЕРТА');
        const blocks = parseMarkdown(body, resolveLegalLink);
        expect(blocks.some(block => block.type === 'heading')).toBe(true);
        expect(blocks.some(block => block.type === 'list')).toBe(true);
    });

    test('the rules link to the offer page', () => {
        const blocks = parseMarkdown(legalDraftBody(TARIFF_RULES_DRAFT_MD), resolveLegalLink);
        const json = JSON.stringify(blocks);
        expect(json).toContain('"href":"/legal/business-offer"');
        expect(blocks.some(block => block.type === 'table')).toBe(true);
    });
});

describe('parseMarkdown', () => {
    test('headings, lists, ordered lists, tables, quotes and rules', () => {
        const blocks = parseMarkdown('# T\n\n## A\n\ntext\nmore\n\n- one\n- **two**\n\n1. first\n2. second\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> note\n\n---\n');
        expect(blocks.map(block => block.type)).toEqual(['heading', 'heading', 'paragraph', 'list', 'list', 'table', 'quote', 'rule']);
        expect(blocks[0]).toMatchObject({ type: 'heading', level: 2 });
        expect(blocks[2]).toMatchObject({ type: 'paragraph', lines: [[{ type: 'text', text: 'text' }], [{ type: 'text', text: 'more' }]] });
        expect(blocks[4]).toMatchObject({ type: 'list', ordered: true });
        expect(blocks[5]).toMatchObject({ type: 'table', rows: [[[{ type: 'text', text: '1' }], [{ type: 'text', text: '2' }]]] });
    });

    test('a numbered clause «1.1.» is a paragraph, not a list', () => {
        expect(parseMarkdown('1.1. Clause text')[0].type).toBe('paragraph');
    });

    test('inline marks and links; unknown links become text', () => {
        expect(parseInline('a **b** `c` [d](BUSINESS_OFFER_DRAFT.md) [e](02_memo.md) *f*', resolveLegalLink)).toEqual([
            { type: 'text', text: 'a ' },
            { type: 'strong', children: [{ type: 'text', text: 'b' }] },
            { type: 'text', text: ' ' },
            { type: 'code', text: 'c' },
            { type: 'text', text: ' ' },
            { type: 'link', href: '/legal/business-offer', children: [{ type: 'text', text: 'd' }] },
            { type: 'text', text: ' ' },
            { type: 'link', href: null, children: [{ type: 'text', text: 'e' }] },
            { type: 'text', text: ' ' },
            { type: 'em', children: [{ type: 'text', text: 'f' }] },
        ]);
    });
});
