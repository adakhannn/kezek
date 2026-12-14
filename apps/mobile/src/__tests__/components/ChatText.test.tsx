/**
 * The assistants' text format in the app, as the website's ChatText: `**bold**`, "- " lists, blank-line paragraphs;
 * only React Native nodes, so markup in a model or salon text stays plain text.
 */
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import ChatText, { parseChatBlocks, splitInline } from '../../components/ChatText';

describe('ChatText', () => {
    test('paragraphs, lists and line breaks', () => {
        expect(parseChatBlocks('Итог за неделю:\nвсе хорошо\n\n- Стрижка: 5\n- Окрашивание: 2\n\nВсего 7.')).toEqual([
            { kind: 'p', lines: ['Итог за неделю:', 'все хорошо'] },
            { kind: 'ul', items: ['Стрижка: 5', 'Окрашивание: 2'] },
            { kind: 'p', lines: ['Всего 7.'] },
        ]);
        expect(parseChatBlocks('\r\n\r\n')).toEqual([]);
    });

    test('bold pairs; an unclosed or empty pair stays as typed', () => {
        expect(splitInline('Записей **12**, денег **9 000 сом**')).toEqual([
            { bold: false, text: 'Записей ' },
            { bold: true, text: '12' },
            { bold: false, text: ', денег ' },
            { bold: true, text: '9 000 сом' },
        ]);
        expect(splitInline('a **** b')).toEqual([{ bold: false, text: 'a **** b' }]);
        expect(splitInline('цена **от 500')).toEqual([{ bold: false, text: 'цена **от 500' }]);
    });

    test('renders bold as a semibold Text, list items with a bullet, and HTML as plain text', () => {
        render(<ChatText text={'Лучший мастер — **Азамат**\n\n- <b>Стрижка</b>\n- <a href="x">ссылка</a>'} />);
        const bold = screen.getByText('Азамат');
        expect(StyleSheet.flatten(bold.props.style)).toEqual(expect.objectContaining({ fontWeight: '600' }));
        expect(screen.getByText('<b>Стрижка</b>')).toBeTruthy();
        expect(screen.getByText('<a href="x">ссылка</a>')).toBeTruthy();
        expect(screen.getAllByText('•')).toHaveLength(2);
        expect(screen.UNSAFE_getAllByType(Text).some((node) => (node.props as { href?: string }).href)).toBe(false);
    });
});
