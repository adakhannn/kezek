/** @jest-environment jsdom */
/**
 * The assistants' small text format (owner «Помощник», client chat on /b/[slug]): **bold**, "- " lists, blank lines as
 * paragraphs; React nodes only, so markup in the text stays text and an unclosed ** stays literal.
 */
import { render } from '@testing-library/react';

import { ChatText, parseChatBlocks } from '@/components/ChatText';

const html = (text: string) => render(<ChatText text={text} />).container.querySelector('[data-testid="chat-text"]')!.innerHTML;

test('**bold** becomes <strong>, the rest stays text', () => {
    const out = html('**Клиент:** Айгуль, **14:00**');
    expect(out).toBe('<p><strong class="font-semibold">Клиент:</strong> Айгуль, <strong class="font-semibold">14:00</strong></p>');
});

test('"- " lines become one list; blank lines split paragraphs; single newlines become <br>', () => {
    const text = 'Свободно:\n- 14:00 Азамат\n- **15:00** Бека\n\nВыберите время.\nИли спросите другое.';
    expect(parseChatBlocks(text)).toEqual([
        { kind: 'p', lines: ['Свободно:'] },
        { kind: 'ul', items: ['14:00 Азамат', '**15:00** Бека'] },
        { kind: 'p', lines: ['Выберите время.', 'Или спросите другое.'] },
    ]);
    const out = html(text);
    expect(out).toContain('<ul class="list-disc space-y-1 pl-5"><li>14:00 Азамат</li><li><strong class="font-semibold">15:00</strong> Бека</li></ul>');
    expect(out).toContain('<p>Выберите время.<br>Или спросите другое.</p>');
});

test('an unclosed or empty ** stays literal (also mid-stream)', () => {
    expect(html('**Клиент: Айгуль')).toBe('<p>**Клиент: Айгуль</p>');
    expect(html('a **b** c **d')).toBe('<p>a <strong class="font-semibold">b</strong> c **d</p>');
    expect(html('x **** y')).toBe('<p>x **** y</p>');
    expect(html('-not a list')).toBe('<p>-not a list</p>');
});

test('no HTML and no links: markup in the text is shown as text', () => {
    const { container } = render(<ChatText text={'<img src=x onerror=alert(1)> **<b>x</b>** [site](https://evil.example) https://evil.example\n- <a href="https://evil.example">y</a>'} />);
    expect(container.querySelector('img, a, b, script')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('strong')!.textContent).toBe('<b>x</b>');
    expect(container.textContent).toContain('[site](https://evil.example)');
});
