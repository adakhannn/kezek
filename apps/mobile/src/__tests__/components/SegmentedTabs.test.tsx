import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import SegmentedTabs from '../../components/SegmentedTabs';

const show = (labels: string[]) => render(<SegmentedTabs tabs={labels.map((label) => ({ key: label, label }))} value={labels[0]} onChange={jest.fn()} testID="tabs" />);
const share = (label: string) => StyleSheet.flatten(screen.getByTestId(`tabs-${label}`).props.style).flex;

describe('SegmentedTabs', () => {
    test('short labels share the width equally', () => {
        show(['Календарь', 'Список', 'Очередь']);
        expect(['Календарь', 'Список', 'Очередь'].map(share)).toEqual([1, 1, 1]);
    });

    test('two labels stay equal, however long one of them is', () => {
        show(['Обычный график', 'Конкретный день']);
        expect(share('Обычный график')).toBe(share('Конкретный день'));
    });

    test('of three labels a long one gets more room instead of small print', () => {
        show(['Типы пакетов', 'Проданные пакеты', 'Списания']);
        expect(share('Проданные пакеты')).toBeGreaterThan(share('Типы пакетов') as number);
        expect(share('Типы пакетов')).toBeGreaterThan(share('Списания') as number);
    });
});
