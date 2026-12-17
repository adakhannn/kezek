import type { DeskBookingCard } from '@/lib/administrator/desk';

/** What the shared laptop is told (docs/RECEPTION_DESK.md). For the page and the routes; no server code here. */
export const UNLOCK_HEADER = 'x-desk-unlock';

/** One booking at the open desk. `in_shift`: the person's own visit, which is finished in their shift. */
export type ReceptionBookingCard = DeskBookingCard & { in_shift: boolean };

export type DeskPinState = 'none' | 'renew' | 'ready' | 'paused' | 'closed';
export type DeskPerson = { user_id: string; name: string | null; pin: DeskPinState };
export type DeskReady = {
    status: 'ready'; device_name: string; business_name: string; branch_name: string; time_zone: string; today: string;
    /** The live queue is on. */
    queue: boolean; people: DeskPerson[];
};
export type DeskSession = { status: 'none' } | { status: 'blocked' | 'off'; device_name: string } | { status: 'disconnected'; reason: 'owner' | 'expired' | 'key_copied' } | DeskReady;

type Span = { start: string; end: string };
/** The closed screen: no name of a client, no service, no number, no id. */
export type LockedMaster = { name: string | null; hours: Span[]; breaks: Span[]; busy: Array<{ start_at: string; end_at: string }>; waiting: number };
export type LockedDay = { day: string; closed: { from: string; to: string; note: string | null } | null; staff: LockedMaster[] };
