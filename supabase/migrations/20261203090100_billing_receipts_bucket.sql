-- Private storage for payment receipts of tariffs (20261203090000_billing_tariffs.sql).
--
-- POST /api/dashboard/billing/invoices/{id}/report-payment uploads the receipt an owner or manager
-- attaches (JPEG, PNG, WebP or PDF, at most 5 MB) with the service role under {biz_id}/{invoice_id}/,
-- and the super admin opens it through a short-lived signed URL. No storage policy names the bucket,
-- so client sessions can neither read nor write it.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billing-receipts', 'billing-receipts', false, 5242880,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;
