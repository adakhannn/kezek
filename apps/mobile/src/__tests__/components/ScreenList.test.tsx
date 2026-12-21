import React, { useState } from 'react';
import { StyleSheet, Text, TextInput } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import ScreenList from '../../components/ui/ScreenList';
import { layout, space } from '../../constants/theme';

const rows = (count: number) => Array.from({ length: count }, (_, index) => `row-${index}`);

function Page({ count }: { count: number }) {
    const [query, setQuery] = useState('');
    return (
        <ScreenList
            data={rows(count).filter((row) => row.includes(query))}
            keyExtractor={(row) => row}
            renderItem={(row) => <Text testID={row}>{row}</Text>}
            header={<TextInput testID="search" value={query} onChangeText={setQuery} />}
            footer={<Text testID="footer">end</Text>}
            tabBar
            testID="page"
        />
    );
}

describe('ScreenList (audit M11)', () => {
    test('a long list renders its first rows only; the header and the footer are there', () => {
        render(<Page count={500} />);
        expect(screen.getByTestId('row-0')).toBeTruthy();
        expect(screen.queryByTestId('row-60')).toBeNull();
        expect(screen.getByTestId('search')).toBeTruthy();
        expect(screen.getByTestId('footer')).toBeTruthy();
        expect(StyleSheet.flatten(screen.getByTestId('page').props.contentContainerStyle)).toMatchObject({
            paddingHorizontal: layout.gutter, paddingTop: space.lg, paddingBottom: layout.tabBarClearance,
        });
    });

    test('a field in the header stays the same field while the rows change, so it keeps the focus', () => {
        render(<Page count={30} />);
        const before = screen.UNSAFE_getByType(TextInput).instance;
        fireEvent.changeText(screen.getByTestId('search'), 'row-2');
        expect(screen.queryByTestId('row-1')).toBeNull();
        expect(screen.getByTestId('row-2')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('search'), 'nothing');
        expect(screen.UNSAFE_getByType(TextInput).instance).toBe(before);
        expect(screen.getByTestId('footer')).toBeTruthy();
    });
});
