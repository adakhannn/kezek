-- WhatsApp sign-in codes are stored only as an HMAC (security package 1, 1 Dec 2026).
--
-- whatsapp_otp_codes.code kept every sign-in OTP in plain text next to its HMAC (otp_hash), so a read
-- of the table (a backup, a support query, a leaked service key) handed out live codes. The API now
-- writes and verifies otp_hash only (lib/whatsAppMobileStartRouteService.ts,
-- lib/whatsAppMobileVerifyRouteService.ts). The column was NOT NULL in the prod baseline, so it is
-- made nullable and every stored code is erased. The column itself stays for one release: an older
-- deployment still running during the rollout selects it; a later migration may drop it.
--
-- Rollout order: apply this migration BEFORE deploying the web code that stops writing `code`,
-- otherwise every new sign-in attempt fails the NOT NULL constraint.
begin;

alter table public.whatsapp_otp_codes alter column code drop not null;
update public.whatsapp_otp_codes set code = null where code is not null;
comment on column public.whatsapp_otp_codes.code is
 'Deprecated (20261201090100): always NULL. The OTP is stored only as otp_hash (HMAC).';

commit;
