# Application anti-abuse policy

Date: `2026-07-17`; limits and e-mail recipients reviewed `2026-12-02` (security package 3A, source inspection and unit tests).

## Scope

This policy covers:

- applications to register a new business (POST /api/business-applications; the route requires a signed-in account; the database rules below also handle rows without one);
- authenticated applications to become an owner of an existing business;
- authenticated applications to become a staff member of an existing business.

## Enforcement layers

1. Route limits ([applicationSubmissionLimits.ts](../apps/web/src/lib/applicationSubmissionLimits.ts)) reduce automated request volume before any database work. Both submission routes require a signed-in account and charge, in one atomic step of the shared Upstash limiter ([rateLimitShared.ts](../apps/web/src/lib/rateLimitShared.ts)):
   - per account: business registration 3 per hour and 5 per 24 hours; owner/staff applications 10 per hour and 20 per 24 hours (a cancelled and re-submitted application counts again, so the open-application cap below cannot be cycled);
   - per client address (`RATE_LIMIT_TRUSTED_IP_HEADER`), both routes together: 30 per hour and 100 per 24 hours, generous because carrier NAT puts many subscribers behind one address.

   An exhausted account does not spend its address allowance. Production without Redis or without a trusted client address answers 503 (fail closed). A refusal is 429 `rate_limited` with `Retry-After` and a localized (ru/ky/en) message giving the wait in minutes.
   The request body is limited to 16 KiB (413 `payload_too_large`, localized). Text fields are cut to fixed sizes before they are stored: business registration contact name 120, business name 180, phone 40, e-mail 254, category 120, comment 2000 (3000 with the directory notes), each directory link 500 characters; role applications message 2000 and each evidence link 500 characters; the business id must be a UUID.
2. PostgreSQL insert triggers enforce durable limits, duplicates, cooldowns, ownership conflicts, and moderator blocks under an advisory transaction lock.
3. Partial uniqueness for pending role applications prevents concurrent duplicates for the same user, business, and role.
4. Moderation rejection and applicant cancellation use transactional RPC functions and append an audit event.

The database is authoritative. UI validation exists only to provide earlier feedback.

## Limits

### New business registration

- Maximum two active applications (`new` or `contacted`) per user/phone.
- Maximum three submissions per user/phone in 30 days.
- Same business name plus the same user/phone cannot be active twice.
- A rejected applicant has a 24-hour cooldown.
- Guest applications are marked with `guest_submission` for moderation.

### Owner applications

- Authentication is mandatory.
- Maximum three pending owner applications across businesses.
- One pending application per user, business, and role.
- Reapplication to the same business has a seven-day cooldown after rejection.
- A meaningful explanation (20+ characters) or a valid Instagram/2GIS/Google Maps/Yandex Maps URL is mandatory.

### Staff applications

- Authentication is mandatory.
- Maximum five pending staff applications across businesses.
- One pending application per user, business, and role.
- Reapplication to the same business has a three-day cooldown after rejection.
- An existing owner cannot apply as staff to the same business.

## Moderation and blocks

Reviewers may reject normally or reject and block submissions for 30 days. Blocks are stored separately in `application_submission_blocks`; decisions are appended to `application_moderation_actions`. Applicant cancellation also creates an audit action.

The contacts, the comment and the review note of an application are erased a year after the last decision, or at once with the applicant's account; decisions are deleted after a year, ended blocks after 30 days ([DATA_RETENTION](../DATA_RETENTION.md)).

Risk badges are snapshots created on submission:

- `guest_submission`;
- `repeat_applicant`;
- `prior_rejection`;
- `multiple_rejections`;
- `high_submission_volume`.

## Database objects

- migrations `20260717040000_application_abuse_protection.sql`, `20260717050000_cancel_business_role_application.sql`, and `20260717060000_version_role_application_policy.sql`;
- trigger functions `enforce_business_registration_application_policy()` and `enforce_business_role_application_policy()`;
- RPC functions `reject_application_with_policy(...)` and `cancel_business_role_application(...)`;
- tables `application_submission_blocks` and `application_moderation_actions`.

All new tables and RPC functions are restricted to `service_role`; public and authenticated clients cannot bypass the server routes.

## Notification e-mail

Application notifications are e-mailed only to addresses proven to belong to the recipient account: the verified, enabled rows of `user_notification_emails`, otherwise the sign-in e-mail when it is confirmed (`email_confirmed_at`). The e-mail typed into the business registration form is a contact for the reviewer and never a recipient: otherwise any account could make Kelchi mail arbitrary inboxes with a business name of its choice ([businessRoleApplicationNotificationService.ts](../apps/web/src/lib/businessRoleApplicationNotificationService.ts), [OPERATIONS](OPERATIONS.md#письма-только-на-подтверждённые-адреса)).

Role submissions carry `policy_version`. Version `0` keeps the pre-deployment production client compatible during rollout; the new client sends version `1`, enabling mandatory structured owner-proof enforcement without a database/UI deployment race.

## Remaining operational enhancement

The existing honeypot and IP/user rate limits are active. Adaptive CAPTCHA can be added later after a provider and production keys are selected; it is intentionally not a hard dependency that could block legitimate submissions when the external provider is unavailable. Since December 2026 the public guest booking has a Cloudflare Turnstile gate with that fail-open property (`apps/web/src/lib/turnstile.ts`, see [OPERATIONS](OPERATIONS.md#капча-turnstile-на-гостевой-записи)); role applications do not use it yet, and the same verifier could be reused for them.
