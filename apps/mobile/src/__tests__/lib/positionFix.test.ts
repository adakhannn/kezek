import * as Location from 'expo-location';

import { knowsTheEntrance, readPositionFix } from '../../lib/positionFix';

const current = Location.getCurrentPositionAsync as jest.Mock;

test.each([[12, true], [100, true], [101, false], [2500, false], [null, false], [undefined, false]])('within %s metres: the entrance is known = %s', (accuracy, known) => {
    expect(knowsTheEntrance({ accuracy })).toBe(known);
});

describe('readPositionFix', () => {
    test('the new position of the phone', async () => {
        await expect(readPositionFix(Location.Accuracy.Balanced)).resolves.toMatchObject({ latitude: 42.8746, longitude: 74.5698 });
        expect(current).toHaveBeenLastCalledWith({ accuracy: Location.Accuracy.Balanced });
    });

    test('nothing in time is no position: the system itself may look for one without an end', async () => {
        current.mockImplementationOnce(() => new Promise(() => undefined));
        await expect(readPositionFix(Location.Accuracy.High, 5)).resolves.toBeNull();
    });

    test('a position without coordinates is none; an error is the caller\'s', async () => {
        current.mockResolvedValueOnce({ coords: { latitude: Number.NaN, longitude: 74.5 } });
        await expect(readPositionFix(Location.Accuracy.High)).resolves.toBeNull();
        current.mockRejectedValueOnce(new Error('off'));
        await expect(readPositionFix(Location.Accuracy.High)).rejects.toThrow('off');
    });
});
