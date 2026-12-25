/** What a client may choose on the tablet of the reception (docs/RECEPTION_DESK.md). */
import { canAdd, chosenRow, firstServices, masterRows } from '@/app/reception/visitModel';
import type { DeskVisit } from '@/lib/reception/doorTypes';
import { parseQueuePreview, type QueuePreview } from '@/lib/walkInQueue/clientQueueModel';

const service = (id: string) => ({ id, name_ru: id, name_ky: null, name_en: null, duration_min: 30, price_from: null, price_to: null });
const visit = (over: Partial<DeskVisit> = {}): DeskVisit => ({
    name: 'Айгуль', services: ['cut', 'color', 'nails'].map(service), last_service_ids: [],
    masters: [{ id: 'aziz', name: 'Азиз', service_ids: ['cut', 'color'] }, { id: 'elmira', name: 'Эльмира', service_ids: ['cut', 'nails'] }], ...over,
});
const option = (staff_id: string | null, over: object = {}) => ({
    staff_id, available: true, reason: null, eta_start: '2026-12-25T04:00:00Z', position: 1, waiting_count: 0, booked_ahead: 0, delay_min: 0, ...over,
});
const preview = (options: object[], over: object = {}) => parseQueuePreview({ ...option(null, over), options }) as QueuePreview;

describe('the services', () => {
    it('one master does the whole visit, and not more than five services', () => {
        expect(canAdd(visit(), ['cut'], 'color')).toBe(true);
        expect(canAdd(visit(), ['color'], 'nails')).toBe(false);
        const many = ['1', '2', '3', '4', '5', '6'];
        expect(canAdd({ masters: [{ id: 'a', name: 'А', service_ids: many }] }, many.slice(0, 5), '6')).toBe(false);
    });

    it('the only service is chosen already; else what the person had the last time', () => {
        expect(firstServices(visit({ services: [service('cut')] }))).toEqual(['cut']);
        expect(firstServices(visit({ last_service_ids: ['cut', 'nails'] }))).toEqual(['cut', 'nails']);
        expect(firstServices(visit())).toEqual([]);
    });

    it('the last visit is not offered when nobody does all of it any more, or a service is gone', () => {
        expect(firstServices(visit({ last_service_ids: ['color', 'nails'] }))).toEqual([]);
        expect(firstServices(visit({ last_service_ids: ['cut', 'gone'] }))).toEqual([]);
    });
});

describe('the masters', () => {
    it('«Любой мастер» stands above the names, and the names go by the alphabet', () => {
        const rows = masterRows(preview([option('elmira'), option('aziz')]), visit().masters);
        expect(rows.map(({ id, name }) => [id, name])).toEqual([[null, null], ['aziz', 'Азиз'], ['elmira', 'Эльмира']]);
    });

    it('one master needs no «Любой мастер»; who is not here today, or does something else, is left out', () => {
        const rows = (reason: string) => masterRows(preview([option('aziz'), option('elmira', { available: false, reason })]), visit().masters).map(({ id }) => id);
        expect(['not_working_today', 'service_not_performed', 'staff_unavailable'].map(rows)).toEqual([['aziz'], ['aziz'], ['aziz']]);
        // A full queue is worth saying: the person sees why this master cannot be chosen.
        expect(rows('full')).toEqual([null, 'aziz', 'elmira']);
        expect(masterRows(preview([option('stranger')]), visit().masters)).toEqual([]);
    });

    it('the touched row stays chosen while it can be had, else the first that can', () => {
        const rows = masterRows(preview([option('aziz'), option('elmira')]), visit().masters);
        expect([chosenRow(rows, undefined)?.id, chosenRow(rows, 'elmira')?.id, chosenRow(rows, null)?.id]).toEqual([null, 'elmira', null]);
        const full = masterRows(preview([option('aziz'), option('elmira', { available: false, reason: 'full' })]), visit().masters);
        expect(chosenRow(full, 'elmira')?.id).toBeNull();
        expect(chosenRow(masterRows(preview([option('aziz', { available: false, reason: 'full' })], { available: false, reason: 'full' }), visit().masters), undefined)).toBeNull();
    });
});
