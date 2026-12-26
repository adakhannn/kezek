import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import ActionBar from '../../components/ui/ActionBar';
import Button from '../../components/ui/Button';
import ButtonRow from '../../components/ui/ButtonRow';
import ConfirmDialog from '../../components/ui/ConfirmDialog';

/** Widths are laid out on the phone only (docs/mobile/BUILD_CHECKLIST.md); here is what the row asks for. */
const cells = (testID: string): { minWidth?: string; flexGrow?: number }[] => screen.getByTestId(testID).children.map((cell: { props: { style: object } }) => StyleSheet.flatten(cell.props.style));
const flexWrap = (testID: string) => (StyleSheet.flatten(screen.getByTestId(testID).props.style) as { flexWrap?: string }).flexWrap;

describe('ButtonRow', () => {
    const noop = () => undefined;

    test('two buttons share the line equally and may take one each', () => {
        render(<ButtonRow testID="row"><Button title="Да" onPress={noop} /><Button title="Запросить удаление аккаунта" onPress={noop} /></ButtonRow>);
        expect(cells('row')).toEqual([{ minWidth: '47%', flexGrow: 1 }, { minWidth: '47%', flexGrow: 1 }]);
        expect(flexWrap('row')).toBe('wrap');
    });

    test('a button that is not offered leaves no empty place', () => {
        render(<ButtonRow testID="row">{null}<Button title="Проверить" onPress={noop} />{false}</ButtonRow>);
        expect(cells('row')).toEqual([{ minWidth: '97%', flexGrow: 1 }]);
    });

    test('the main button of a form takes the room «Отмена» leaves; one under another it comes first', () => {
        render(<ButtonRow mainLast="wide" testID="row"><Button title="Отмена" onPress={noop} /><Button title="Сохранить изменения" onPress={noop} /></ButtonRow>);
        expect(cells('row')).toEqual([{ minWidth: '30%', flexGrow: 1 }, { minWidth: '30%', flexGrow: 3 }]);
        expect(flexWrap('row')).toBe('wrap-reverse');
    });

    test('four buttons stand two by two', () => {
        render(<ButtonRow columns={2} testID="row">{['Скопировать', 'Поделиться', 'QR-код', 'Открыть страницу'].map((title) => <Button key={title} title={title} onPress={noop} />)}</ButtonRow>);
        expect(cells('row').map((cell) => cell.minWidth)).toEqual(['47%', '47%', '47%', '47%']);
    });
});

describe('ConfirmDialog', () => {
    test('the question is one element for a screen reader, and the buttons stay outside of it', () => {
        const onConfirm = jest.fn();
        const onCancel = jest.fn();
        render(<ConfirmDialog visible title="Отключить аккаунт?" message="Человек больше не увидит записи." confirmLabel="Отключить аккаунт" cancelLabel="Не отключать" onConfirm={onConfirm} onCancel={onCancel} />);

        const question = screen.getByRole('alert');
        expect(within(question).getByText('Отключить аккаунт?')).toBeTruthy();
        expect(within(question).getByText('Человек больше не увидит записи.')).toBeTruthy();
        expect(within(question).queryByRole('button')).toBeNull();

        fireEvent.press(screen.getByRole('button', { name: 'Не отключать' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        fireEvent.press(screen.getByRole('button', { name: 'Отключить аккаунт' }));
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });
});

describe('ActionBar', () => {
    test('one action, or two with the main one last', () => {
        const save = { title: 'Сохранить', onPress: jest.fn() };
        const { rerender } = render(<ActionBar primary={save} />);
        expect(screen.getAllByRole('button')).toHaveLength(1);
        rerender(<ActionBar primary={save} secondary={{ title: 'Отмена', onPress: jest.fn() }}><Text>Итого 500 сом</Text></ActionBar>);
        expect(screen.getAllByRole('button').map((button) => button.props.accessibilityLabel)).toEqual(['Отмена', 'Сохранить']);
        expect(screen.getByText('Итого 500 сом')).toBeTruthy();
    });
});
