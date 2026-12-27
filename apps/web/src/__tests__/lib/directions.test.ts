import { directionsUrl, mapUrl } from '@/lib/directions';

test('by coordinates, else by the address; nobody is sent to nowhere', () => {
    expect(directionsUrl({ lat: 40.51, lon: 72.8, address: 'Ош' })).toBe('https://www.google.com/maps/dir/?api=1&destination=40.51%2C72.8');
    expect(directionsUrl({ lat: 140, lon: 72.8, address: ' Ош, улица Ленина, 205 ' }))
        .toBe(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('Ош, улица Ленина, 205')}`);
    expect(directionsUrl({ lat: 0, lon: 0 })).toContain('destination=0%2C0');
    expect(directionsUrl({ address: ' ' })).toBeNull();
    expect(mapUrl({ address: 'Ош' })).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Ош')}`);
    expect(mapUrl({})).toBeNull();
});
