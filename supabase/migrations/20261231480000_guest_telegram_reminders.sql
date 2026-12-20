-- A guest who booked without signing in can get the confirmation and the reminders in Telegram (audit P10a).
--
-- The receipt («Вы записаны», /booking/[id]) offers «Напоминания в Telegram». The website keeps here a one-time
-- link token (its SHA-256 only) for the booking; the guest opens t.me/<bot>?start=gr_<token>, the bot webhook
-- stores the private chat's id. The notification worker then treats that chat as the guest's verified Telegram
-- (lib/notifications/ParticipantDataService.ts), so the confirmation, the reminders and a cancellation reach it.
-- One chat per booking: a new link replaces the old one. The row goes with the booking.
-- Service role only: the website reaches it through its server routes.
-- Rollback: drop table public.booking_guest_telegram;
begin;

create table public.booking_guest_telegram (
    booking_id uuid primary key references public.bookings(id) on delete cascade,
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    token_expires_at timestamptz not null,
    chat_id bigint check (chat_id is null or chat_id > 0),
    created_at timestamptz not null default now(),
    linked_at timestamptz
);

alter table public.booking_guest_telegram enable row level security;
revoke all on table public.booking_guest_telegram from public, anon, authenticated;
grant select, insert, update, delete on table public.booking_guest_telegram to service_role;

comment on table public.booking_guest_telegram is
    'A guest booking''s Telegram chat for its confirmation and reminders: a one-time link token (sha256) and the chat the bot saw. Service role only (20261231480000).';

commit;
