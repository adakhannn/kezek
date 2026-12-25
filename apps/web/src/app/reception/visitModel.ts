import type { DeskVisit, VisitMaster } from '@/lib/reception/doorTypes';
import { MAX_QUEUE_SERVICES, type QueueOption, type QueuePreview } from '@/lib/walkInQueue/clientQueueModel';

/** The rules of the client's screen on the tablet (ClientScreen.tsx). */

const performs = (masters: readonly VisitMaster[], services: readonly string[]) => masters.some(({ service_ids }) => services.every((id) => service_ids.includes(id)));

/** One master does the whole visit: a service that nobody does together with the chosen ones is not offered. */
export function canAdd({ masters }: Pick<DeskVisit, 'masters'>, chosen: readonly string[], id: string): boolean {
    return chosen.length < MAX_QUEUE_SERVICES && performs(masters, [...chosen, id]);
}

/** What is chosen before the person touches anything: the only service there is, else what they had here the last time, if one master still does all of it. */
export function firstServices({ services, masters, last_service_ids }: DeskVisit): string[] {
    if (services.length === 1) return [services[0].id];
    const last = last_service_ids.slice(0, MAX_QUEUE_SERVICES);
    return last.length > 0 && last.every((id) => services.some((service) => service.id === id)) && performs(masters, last) ? last : [];
}

/** `id` null: «Любой мастер». */
export type MasterRow = { id: string | null; name: string | null; option: QueueOption };
/** Says nothing to a person who stands in the salon today. */
const NOT_HERE: ReadonlySet<string> = new Set(['not_working_today', 'service_not_performed', 'staff_unavailable']);

/** The masters who are here today, by name, and «Любой мастер» above them when there is a choice. */
export function masterRows(preview: QueuePreview, masters: readonly VisitMaster[]): MasterRow[] {
    const named = preview.options.flatMap((option): MasterRow[] => {
        const master = masters.find(({ id }) => id === option.staff_id);
        return master && !(option.reason && NOT_HERE.has(option.reason)) ? [{ id: master.id, name: master.name, option }] : [];
    }).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    return named.length > 1 ? [{ id: null, name: null, option: preview }, ...named] : named;
}

/** The row somebody has touched while it can still be had, else the first that can. */
export function chosenRow(rows: readonly MasterRow[], touched: string | null | undefined): MasterRow | null {
    return rows.find(({ id, option }) => id === touched && option.available) ?? rows.find(({ option }) => option.available) ?? null;
}
