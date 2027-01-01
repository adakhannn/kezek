import { readFoundPlaces, type MapPlace } from './mapPlaces';

const place = (address: string, exact: boolean): MapPlace => ({ address, name: null, lat: 40.5, lon: 72.8, exact });
const house = place('Ош, улица Навои, 5', true);
const other = place('Ош, переулок Навои, 5', true);
const street = place('Ош, улица Навои', false);

describe('readFoundPlaces', () => {
    it('marks the only house, offers several and only shows a street', () => {
        expect(readFoundPlaces([])).toEqual({ kind: 'none' });
        expect(readFoundPlaces([house, street])).toEqual({ kind: 'mark', place: house });
        expect(readFoundPlaces([house, street, other])).toEqual({ kind: 'choose', places: [house, other] });
        expect(readFoundPlaces([street, house])).toEqual({ kind: 'go', place: street });
    });
});
