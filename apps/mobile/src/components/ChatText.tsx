import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';

/**
 * The small text format the AI chats write (owner «Помощник» and the client chat on the salon page), as the website's
 * apps/web/src/components/ChatText.tsx: `**bold**`, lines that start with "- " as a list, blank lines between
 * paragraphs. Everything else stays plain text. Only React Native nodes are built (never HTML, never links), so a
 * model or a salon text can inject no markup; an unclosed `**` stays literal.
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

/** The parts of one line: plain text and `**bold**` pairs; an unclosed or empty pair stays as typed. */
export function splitInline(text: string): { bold: boolean; text: string }[] {
    const out: { bold: boolean; text: string }[] = [];
    let rest = text;
    const plain = (value: string) => {
        if (!value) return;
        const last = out[out.length - 1];
        if (last && !last.bold) last.text += value;
        else out.push({ bold: false, text: value });
    };
    for (;;) {
        const open = rest.indexOf('**');
        if (open < 0) break;
        const close = rest.indexOf('**', open + 2);
        if (close < 0) break;
        if (close === open + 2) {
            plain(rest.slice(0, close + 2));
            rest = rest.slice(close + 2);
            continue;
        }
        plain(rest.slice(0, open));
        out.push({ bold: true, text: rest.slice(open + 2, close) });
        rest = rest.slice(close + 2);
    }
    plain(rest);
    return out;
}

function renderInline(text: string, keyPrefix = ''): ReactNode[] {
    return splitInline(text).map((part, index) => (part.bold
        ? <Text key={`${keyPrefix}b${index}`} style={styles.bold}>{part.text}</Text>
        : part.text));
}

export default function ChatText({ text, style, testID = 'chat-text' }: { text: string; style?: StyleProp<TextStyle>; testID?: string }) {
    const blocks = parseChatBlocks(text);
    return (
        <View style={styles.root} testID={testID}>
            {blocks.map((block, index) => (block.kind === 'ul'
                ? (
                    <View key={index} style={styles.list}>
                        {block.items.map((item, itemIndex) => (
                            <View key={itemIndex} style={styles.item}>
                                <Text style={[styles.text, style]} accessible={false} importantForAccessibility="no">{'•'}</Text>
                                <Text style={[styles.text, styles.itemText, style]}>{renderInline(item)}</Text>
                            </View>
                        ))}
                    </View>
                )
                : (
                    <Text key={index} style={[styles.text, style]}>
                        {block.lines.flatMap((line, lineIndex) => (lineIndex > 0 ? ['\n', ...renderInline(line, `${lineIndex}-`)] : renderInline(line, `${lineIndex}-`)))}
                    </Text>
                )))}
        </View>
    );
}

const styles = StyleSheet.create({
    root: { gap: space.sm },
    text: { ...typeScale.body, color: colors.text.primary },
    bold: { fontWeight: '600' },
    list: { gap: space.xs },
    item: { flexDirection: 'row', gap: space.sm, paddingLeft: space.xs },
    itemText: { flex: 1 },
});
