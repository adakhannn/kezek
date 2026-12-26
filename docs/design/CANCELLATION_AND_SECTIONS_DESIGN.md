# Design: (A) cancelling a client's booking, (B) switching sections off

Source read: main `37440a2f` (the worktree later moved to `9ce4e40c`, docs only). Static reading; no tests were run.
"Not verified" marks what I did not confirm in code. Sizes: S = small, M = medium, L = large, for one engineer.
The Telegram assistant migration `20261231150000` is not on this main. All migrations here must be numbered after it.

---

# A. Cancelling a booking

## A1. How it works today

| Who | Where | Allowed? | Asked |
| --- | --- | --- | --- |
| Owner, admin, manager | Site cabinet: list and day view | Yes. The browser calls SQL `cancel_booking` itself (`lib/bookingDashboardService.ts:38`) | One dialog, «Отменить эту запись?» (`QuickActions.tsx:141,207`) |
| Owner, admin, manager | App | Yes, `POST /api/bookings/{id}/cancel` | The same single question |
| Branch admin | No button checked | SQL allows it | Nothing |
| Master | Site and app staff screens | No cancel button, and the API answers 403. **SQL allows it**: a master's own session can call `cancel_booking` directly for their bookings (`20261226090600:54`, staff branch of `_assert_booking_transition_access`) | Nothing |
| Client | Site, app, WhatsApp reply «отмена» | Own booking, before it starts | Confirmation |
| Reception | Live queue "remove" | Cancels the queue booking | See `docs/WALK_IN_QUEUE.md` |
| System | Queue expiry, closing the day | Cancels queue bookings | None |
| Owner's assistant, client chats, Telegram messages | | Cannot cancel a real booking. They only cancel drafts | None |

So the "employee" the owner saw was most likely signed in with an owner, admin or manager role. A plain master has no button.

- **Reason:** never asked.
- **Client is told:** title «Бронь отменена», status «Отменено», booking details and a link. No reason, no "by the salon", no link to book again. The client and the team get the same text. WhatsApp uses an approved template with five fixed fields.
- **Owner sees:** the same message, without who or why.
- **Recorded:** nothing. `cancel_booking` only sets `status='cancelled'` (`20261125150000:42`). There is no actor, time, reason or booking history table. **Past cancellations cannot be traced.**

## A2. Other ways to the same result

| Way | Today | The rule must |
| --- | --- | --- |
| No-show | `mark_booking_attendance_command`: owner, admin or manager, only after the start. The actor is checked but not stored. The client is not told. The app says it cannot be undone | Record who, allow correction |
| Moving | Only the client can move (`reschedule_booking_request`). **The business has no move or change-master command**, so it must cancel | Add one |
| Status change through shift money | Closing a shift marks its visits paid and turns unconfirmed `hold` bookings into no-shows (`20261226090600:243-247`) | Record only |
| Deleting | Direct writes to `bookings` are closed to users. Dismissing a master is refused while future bookings exist. A branch or business with bookings cannot be deleted (`20261118230000`, `BRANCH_HAS_HISTORY`) | Nothing: already closed |
| Queue remove, skip, expiry | Cancelled or no-show | Record. Queue keeps its own messages |
| Days off | Refused while the master has bookings (`SCHEDULE_BOOKING_CONFLICT`) | This is why an ill master forces a series of cancellations. Needs a bulk path |

## A3. Proposal

### Rules
1. **The business must give a reason.** One tap from a list:
   - `master_unavailable` «Мастер не сможет принять»
   - `client_asked` «Клиент попросил»
   - `business_closed` «Салон не работает в это время»
   - `mistake` «Записали по ошибке»
   - `other` «Другое», text required, 5 to 200 characters, with the hint «Клиент увидит этот текст»

   The wording avoids illness on purpose: a named person's health must not reach clients.
2. **The client gets the reason and a link to book again.** For `client_asked` the text is «Запись отменена по вашей просьбе. Если вы не просили, напишите салону». This also exposes staff who cancel to take the client privately.
3. **The owner is told who and why.** The person who cancelled is not notified about their own action.
4. **Every status, time or master change is kept in a booking history**, whatever path made it.
5. **Cancel is not the first button.** The sheet offers «Перенести» and «Другой мастер» above «Отменить». After the start it offers «Не пришёл» instead.
6. **Illness:** «Мастер не выйдет» on the day view lists that master's bookings for the day or period. The manager picks another free master, another time or cancel per row, or for all, with one reason. The day off is set afterwards in the same flow.
7. **Master:** by default cannot cancel, but has «Не смогу принять» on their booking. It changes nothing for the client; the owner and managers get an urgent request and settle it. Until then the booking stays.
8. **Client** rules do not change. Their reason stays optional.

### Owner setting: «Кто может отменять записи клиентов»
`businesses.booking_cancel_by`: `admins` (owner, admins) / **`managers`** (adds managers and branch admins) / `masters` (adds masters, own bookings only).

**Default `managers` for new and existing businesses.** Nobody loses a button, because masters have none now. The only right removed is the hidden direct database call. The reason is mandatory in all modes and cannot be switched off.

### Alternatives considered
| Option | Why not |
| --- | --- |
| Forbid cancelling, owner approves each one | Blocks the salon when a master is ill and the owner is away; staff would leave dead bookings |
| Reason only, no history | Cheap, but the owner still cannot see who |
| Time limit (no cancelling less than N hours before) | Illness happens exactly then. A count in the report is better than a block |

## A4. Data and commands

**Migration 1 (additive, works with the old code)**
- Table `booking_events`: `id, biz_id, booking_id (cascade), kind (cancelled, no_show, attended, moved, staff_changed, confirmed, restored, cancel_requested), actor_id, actor_role (client, owner, admin, manager, branch_admin, master, system, platform), via (site, app, whatsapp, queue, shift, job, legacy), reason_code, reason_text, old/new status, start_at, staff_id, notification_revision, created_at`. RLS on, no rights for anon or authenticated; read through scoped server code.
- Trigger `after update of status, start_at, staff_id on bookings` writes the event. It reads the transaction settings `app.booking_actor`, `app.booking_reason` and so on, falls back to `auth.uid()`, then to `system`. One trigger guarantees that **no path can skip history**, including WhatsApp, queue and shift closing. Same pattern as `bookings_created_via` (`20261229100000`). Queue time shifts and unchanged values are not recorded.
- `businesses.booking_cancel_by`, protected by the existing server-only column guard.
- Service-only `cancel_booking_by_business(p_booking, p_biz, p_actor, p_reason_code, p_reason_text, p_request_id)`. It checks role, setting and business; locks staff, then booking, as today; keeps all money refusals of `cancel_booking`; returns the stored result on a repeated request id.
- WhatsApp inbox: set actor = client and via = whatsapp before its `cancel_booking` call (`20261110124000:211`).

**Migration 2 (only after the new site is live)**
- `cancel_booking(uuid)` for `authenticated`: the booking's client only. A team member gets a refusal asking to refresh the page. Service role stays. Do this inside `cancel_booking`, **not** in the shared `_assert_booking_transition_access`, which other commands use.
- Direct calls made between the two migrations are recorded as `via=legacy`, reason not stated.

**Migration 3**
- Service-only `move_booking_by_business(booking, biz, actor, new_staff, new_start, reason, request_id)`: same availability, absence, branch, "master performs this service" and overlap checks as creating a booking. Same limits as the client's move for bookings with a package, promotion or shift line.
- No-show correction: no-show back to confirmed within 24 hours, only without a ledger line and with the shift still open.

**Notifications.** Planner finds the event by `booking_id + notification_revision`, so a retry sends the same reason. Split client text from team text. Escape free text in e-mail and Telegram HTML. WhatsApp keeps its template without the reason; the linked booking page shows it. A new Meta template is a later owner step.

**Privacy.** Reason text is erased with the client's data and is never written to logs or Sentry.

## A5. Work per surface

| Surface | Work | Size |
| --- | --- | --- |
| API | Body `{reason_code, reason_text, request_id}` on the existing route; move; request; bulk sheet calls the same single commands row by row | M |
| Site cabinet | Reason sheet, history block on the booking, stop the direct RPC, setting under «Настройки → Записи» | M |
| App manager | Same sheet and history | M |
| Staff site and app | «Не смогу принять» | S |
| Client site and app | Reason and «Записаться снова» on a cancelled booking | S |
| Messages | Client and team versions, ru, ky, en; guests included | M |
| Reports | «Отменено салоном» by reason and by person, separate from client cancellations and no-shows | S |
| Admin | Salon cancellations in the business card, setting read-only | S |
| Pricing, billing | Available on every tariff; no change except a line on the features page | S |
| Legal | Terms s4: the business may cancel or move and states a reason; privacy: history and reason text; business offer: the duty to give a true reason. Lawyer check | S |
| Docs | Booking rules document, FAQ, help, `docs/BUGS.md` B-009 | S |

**Old apps.** No forced-update mechanism was found. An old app sends no body: the server accepts it, records "reason not stated", and the owner's message says so. Refusing would break cancelling for installed apps. Revisit when old versions are gone.

## A6. Steps
1. **History, reason, messages, API, site, app sheet** (migration 1). Closes B-009. **L**
2. **Close the direct database path** (migration 2), after step 1 is live. **S**
3. **Owner setting and the master's request.** **M**
4. **Business move and change of master** (migration 3). **L**
5. **«Мастер не выйдет» bulk flow, no-show correction, report.** **M**

If step 4 waits, steps 1 to 3 still work during illness: one reason per booking is fast, though not bulk.

## A7. Tests
- SQL: role matrix × three settings × own/other business/other branch; direct call by a master refused; every path writes exactly one event (site, app, client, WhatsApp, queue remove/skip/expire, shift close); repeated request id; money refusals unchanged; two people cancelling at once; move versus a new client booking for the same slot.
- Web and app: the sheet cannot be sent without a reason; old body-less call; client and team texts in three languages; HTML in the reason; no reason in logs.
- Upgrade: old site code against migration 1, new code against migration 2.

## A8. Risks
- Trigger failure would block a booking change: keep it to one insert without lookups that can fail.
- People always choose the first reason. The owner's report and the `client_asked` message reduce this.
- Moving by the business changes the client's agreed time. The client is told at once and can cancel or choose another time free of charge.
- Free text can contain personal data. Limit length, show the hint, erase with the client.

---

# B. Switching sections off

## B1. Sections and what is safe

**Always on:** home, bookings, clients, staff, services, branches, settings, billing, access applications.

**New switches: only six.** These have no switch now.

| Key | Where it appears | Safe to switch off? |
| --- | --- | --- |
| `supplies` «Закупки» | Site menu, app menu, staff site and app, pushes and reminders, history | Yes, easiest |
| `visit_packages` «Пакеты» | Menu, client card, client cabinet, shift payment «пакет», cash report | Yes for sales. Sold packages must be served |
| `promotions` «Акции» | Branch pages, app, public salon page, client promotions, prices in the shift | Yes, with active promotions stopped |
| `assistant` «Помощник» | Menu on site and app | Yes |
| `reports` «Отчёты» | Menu, home cards | Yes. Data keeps being collected |
| `finance` «Финансы» | Menu, cash report, payouts, master's finance, statistics | Only with conditions; ship last |

**Features with their own switch already.** The new screen shows and changes the same value. **No second flag.**

| Feature | Existing value | Default now |
| --- | --- | --- |
| Live queue | `walk_in_queue_mode` off / staff / clients | off |
| Days off by request | `day_off_settings.enabled` | off |
| Client chat on the salon page | `client_assistant_enabled` | off |
| WhatsApp and Telegram assistants | `whatsapp_assistant_enabled`, later `telegram_assistant_enabled` | off |
| Review requests | `review_requests_enabled` | on |
| Return reminders | `return_reminders_enabled` | on |
| Weekly digest | `weekly_digest_email`, `weekly_digest_push` | on |
| Public rankings | `ranking_opt_out` | shown |

Client notes are part of the client card and stay. Booking confirmations, cancellations and visit reminders are never switchable here.

## B2. What "off" means

Common rule: hidden from menus, home cards, shortcuts and settings entries; nothing new can be created; **no data is deleted**; reads still answer; turning it on brings everything back.

| Section | Data | Jobs and messages | Public page | Open obligations |
| --- | --- | --- | --- | --- |
| Supplies | Kept | Supply pushes and reminders skipped, queued ones dropped | None | Dialog warns about an open purchase round; it stays and returns later |
| Visit packages | Kept | None of its own | Sales disappear | **Plans are set inactive, so sales stop through the existing check** (`PACKAGE_PLAN_INACTIVE`). While any sold package has visits left, the section stays visible as «Продажа выключена, осталось N пакетов»: redeem, view, refund all work. Clients always see their packages. It hides by itself when none are left. *Built differently: the types stay as they are and the sale is refused, see [BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)* |
| Promotions | Kept | None | Promotions disappear | Active promotions are stopped in the same transaction, after «Будут остановлены 2 акции». A discount already recorded on a visit stays. **But the discount is applied when the visit is marked paid, not when it is booked**, so a client with a future booking loses the promised price, as happens today when a promotion is stopped. The dialog must say how many future bookings there are in those branches. Turning the section on does not restart them. *Built differently: a client who booked before the switch keeps the discount, see [BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md)* |
| Assistant | Chats kept under current retention | None | Client chat is separate and unaffected | None. Unused quota is not refunded |
| Reports | Keeps collecting | Nightly jobs continue, so there is no gap later. The dialog offers to stop the weekly digest too | None | None |
| Finance | Ledger untouched | Shift auto-closing continues | None | **Refused** while a shift is open, masters are owed money, sold packages are active, or packages or promotions are on. The dialog lists what to finish, with links |

Stopping plans and promotions by their own `is_active` means the public page, price calculation and sales code need no extra check. This is the main simplification.

Finance needs a separate look before building: the queue may require an open shift (`walk_in_requires_shift`), while a visit can be marked attended without a shift (`mark_booking_attendance_command` sets `paid`). So a salon can work without finance in principle. Master shifts, review requests and reports in that mode are **not verified**. *Verified on 16 December 2026, see [B10](#b10-finance-option-1-built-on-16-december-2026).*

## B3. Tariffs, existing switches, roles
- Visible = the deployment has it **and** the tariff allows it **and** the owner has not switched it off.
- Tariff lacks the feature: the screen shows the tariff lock, as now. Switched off: no lock and no upsell.
- Off does not change the price. The screen says so. `billing_plans.features` is not touched, and after an upgrade an off section stays off.
- Only the owner changes sections (platform admin for support). Admins, managers and masters see the result.
- Role limits still apply on top; a section never gives anyone more access.

## B4. Data model and the one check

**Migration**
```
business_sections(biz_id, section, is_on boolean, changed_by, changed_at, primary key(biz_id, section))
  section in ('supplies','visit_packages','promotions','assistant','reports','finance')
private.business_section_on(biz, section) = coalesce(is_on, true)
set_business_section(biz, section, on, actor, confirm)  -- service only, owner; locks the business row
```
**A missing row means on.** Existing businesses therefore change nothing, and a section added later is visible. The row keeps who changed it last and when. A `text[]` column on `businesses` would be slightly smaller but has no author and sits on a publicly read table.

**One resolver** in the shared package, pure and tested: `resolveSections({deployment, plan, rows, obligations})` gives each key `on | closing | off | locked | unavailable`. The server calls it; site and app only draw the answer.

- **Server:** `sectionDenial(biz, key)` next to `planFeatureDenial` on **create commands only**. Answer 409 `section_off` with a readable translated message. Not 403 `plan_feature_required`, which would open the tariff screen. Plans and promotions also need **their own trigger**: the existing `enforce_plan_feature` ignores server (service role) writes (`20261207090100:18`). The new one must cover them and lock the section row, so a create racing with switch-off is refused.
- **Site:** resolve once in the dashboard and staff layouts, beside `suppliesEnabled()` and `assistantEnabled()`, and pass to both sidebars.
- **App:** one field `sections` in the overview response plus one hook; filter `manageMenu.ts`, home cards and deep links. It replaces nothing in `useSuppliesEntry` or `useAssistantEntry`; they stay as the deployment check.
- **Failure to read:** show everything. A hidden menu after a network error is worse than an extra item. The server still refuses creation.
- **Jobs:** supplies enqueue and send call the SQL helper.

**Old apps** ignore the field and keep showing the section. Reading works; creating gives the readable refusal (check that every old create screen shows the server message).

**Defaults**

| | Existing | New |
| --- | --- | --- |
| Supplies | on | **off** |
| Visit packages | on | **off** |
| Promotions, assistant, reports, finance | on | on |
| Own switches | unchanged | as now (queue, days off, chats off) |

Rows for a new business are written by the command that creates it, not by an insert trigger, so fixtures and imports do not change. The exact creation path was not verified.

Do not hide unused sections automatically. A one-time suggestion on the home screen, «Вы не пользуетесь закупками. Убрать из меню?», is a fair later addition.

## B5. Where it lives
- Site and app: **«Настройки → Разделы»**, first block in settings. Two groups: «Разделы меню» and «Автоматические функции». Each row: name, one line of meaning, switch, and a tariff lock when relevant.
- Found again: last menu line for the owner «Ещё разделы» with the number hidden, only when something is off. The home launch checklist has a card «Что ещё умеет Kelchi» for a new business.
- Direct link, old push or bookmark to a hidden section: «Раздел выключен» with «Включить» for the owner, or «Попросите владельца включить» for others. Existing data is one tap away.

## B6. Work per surface

| Surface | Work | Size |
| --- | --- | --- |
| SQL, resolver, API | Table, commands, obligations check, new trigger | M |
| Site | Settings screen, two menus, home, hidden page, dialogs | M |
| App | Settings screen, menu, home, deep links, staff screens | M |
| Public page | None beyond stopped plans and promotions | S |
| Notifications and jobs | Supplies; digest without links to hidden reports | S |
| Pricing and billing | «Ненужные разделы можно скрыть; цена не меняется» on pricing and the plan page | S |
| Admin | Section states and who changed them in the business card; support may change | S |
| Legal | Offer: hiding a section does not change the price or cancel duties to clients; packages already sold must be honoured. Lawyer check | S |
| Docs | Help, `docs/billing/TARIFFS.md`, new sections document, W-002 in `docs/BUGS.md` | S |

## B7. Steps
1. **Frame plus supplies, assistant, reports**; settings screen shows the existing switches too; site and app. **L**
2. **Promotions and visit packages** with stopping and the "closing" state. **M**
3. **Defaults for new businesses, home card, «Ещё разделы».** **S**
4. **Finance**, after the separate check. **M to L**. *Built, option 1: [B10](#b10-finance-option-1-built-on-16-december-2026)*

## B8. Tests
- Resolver: every combination of deployment, tariff, row and obligations.
- SQL: only the owner of this business; missing row means on; switch-off racing with a sale and with a new promotion; active package still redeems and refunds; finance refused for each reason; off and on again leaves data identical.
- Site and app: no hidden entry in menu, home, search or deep link for each role; read failure shows all; old app create gets the message.
- Upgrade: an existing business has the same menu before and after.
- A list test: every menu item is either "always on" or has a section key, so a new section cannot be forgotten.

## B9. Risks
- Two sources of truth if someone adds a second flag for queue, days off or digest. The resolver test should forbid those keys.
- Owners forget the switch and report a missing section. Covered by «Ещё разделы» and the hidden page.
- Hiding sold packages would harm clients. Covered by the closing state.
- Paid features are seen less. Covered by the home card; measure with the section states in admin.

## B10. Finance: option 1, built on 16 December 2026

**Status: the owner chose option 1 on 16 December 2026; built in `20261231250000_sections_finance.sql`, rules in [BUSINESS_SECTIONS](../BUSINESS_SECTIONS.md#финансы-выключены).** The analysis below is the one the choice was made on.
The approved rules are: off hides finance from the owner and the staff; nothing new can be created there; data is kept and
comes back; the price does not change; switching off is refused while a shift is open or the business owes a master.
Taken literally, they lose money data that cannot be entered later. Checked by reading the SQL and by running it on a clean
local database.

### The cases

The visit amount, the payment method, the tip and the master's share exist **only in a shift line**. «Пришёл» without a
shift sets the status `paid` and writes no money (`mark_booking_attendance_command`).

**Case 1. An ordinary visit.** Shifts cannot be opened, so a day's visits are only marked «Пришёл». After switching on
again the report shows the visits with no money, the master has earned nothing, and the cash report lacks the cash. The day cannot be
entered later: a new shift is allowed only for today (`SHIFT_DATE_REQUIRES_EXISTING_SHIFT`), and the mark cannot be undone
once a package paid the visit (`BOOKING_FINANCIAL_REVIEW_REQUIRED`).

**Case 2. A visit from a prepaid package.** «Пришёл» takes the visit from the package, so the client's advance goes down. The
same amount never becomes turnover or the master's share. Money already taken from the client disappears from both sides.

Result for two visits of 500 som (one in cash, one from a package of 5 visits for 2500 som, master's share 50%):

| | Through a shift | Marked «Пришёл» without a shift |
| --- | --- | --- |
| Visits done in «Отчёты» | 2 | 2 |
| Turnover | 1000 | **0** |
| Master's share | 500 | **0** |
| Advance on the package | 2500, then 2000 after closing | 2000 |

**Case 3. Masters cannot mark visits.** A master finishes visits only through the shift; «Пришёл» needs the owner, an admin or
a manager. With shifts closed and nobody marking, visits stay «Подтверждено»: no package visit is taken and no review request is sent.

**Case 4. The opposite reading.** If shifts go on working behind a hidden section, the owner pays masters by hand and does not
record it. On switching on, Kelchi shows a debt for all those weeks that has in fact been paid.

### Two options

**Option 1 (recommended). Off means Kelchi does not count money, and says so.** Follows the owner's words.
- No new shifts, no reopening, no payouts, no hour corrections. Visits are finished by «Пришёл», and the master gets that action
  for his own visits.
- Each off period is stored. Reports, payouts, the cash report, the master's earnings and the export show «С 3 по 17 января
  финансы были выключены: 12 визитов без сумм». Never a zero that looks like a real figure. Averages and comparisons skip those days.
- Switching off is also refused while a **prepaid** package has visits left (case 2). The client finishes it or gets a refund.
  Discount cards and promotions do not block: no money was taken in advance.
- The dialog says before switching off: «Суммы, чаевые и заработок мастеров за это время не сохранятся, внести их позже нельзя».
- Size L. Cost: the money of the off period does not exist, by the owner's own choice.

**Option 2. Off hides the money screens only; shifts go on.** No figure is lost.
- Masters open and close shifts and enter amounts as now; the cron closes forgotten ones. Hidden: the finance section, cash report, payouts,
  statistics and the master's earnings. Prepaid packages work without limits.
- Against the approved words: new records are created, and staff still see amounts in the shift.
- Needs an answer for case 4: on switching on, a step «Рассчитались, пока финансы были выключены» that records one correction per master.
- Size M.

Option 1 is recommended: an owner who switches finance off wants no shifts and no sums in his day, and option 2 leaves exactly
that work in place while hiding its result.

### Where the design and the approval differ or are silent

| Point | Proposal |
| --- | --- |
| The design refuses while packages or promotions are on or any package is sold; the approval names only an open shift and a debt | Option 1: prepaid packages with visits left only. Option 2: none |
| `walk_in_requires_shift` is on by default, so with no shifts the live queue finds no master (`shift_not_open`) | Ignore the rule while finance is off; the setting itself stays |
| «Debt» counts all time, dismissed masters too. A salon that never recorded payouts owes everything by the figures | Refuse as approved; each master in the dialog leads to his payout form with the sum filled in |
| The master owes the business (an advance) | Not a refusal. The dialog names the sum; it returns unchanged |
| Hourly rate, guaranteed minimum | Paid per hours of a shift, so days without a shift give nothing. Covered by the marked period |
| A day with a closed shift and visits after the switch | The day belongs to the off period from the moment of the switch; the closed shift keeps its figures |
| Closed shifts: reopening, changing hours | Refused with `section_off`: they can create a debt again. Possible after switching on, for past days too |
| Races | One advisory lock `section:<biz>:finance` taken by the switch, a new or reopened shift, an hour correction and a payout, as for packages |
| A shift in the app without a network | Opening is never queued. Saves and the close are. If the owner closes that shift and switches off, the phone gets a conflict and keeps the lines «на проверке»; after switching on the owner can reopen the shift. The dialog warns about phones without a network |
| Old app versions | The shift and finance screens stay; commands answer 409 `section_off` with the text |
| Undoing a package visit taken by mistake | The command works without a shift, but its button is only in Finance. Move it to «Пакеты» |
| Refund of a sold package | Works now from «Пакеты», finance not needed. The refund stays in the ledger |
| Rating | A day without a shift gets a full score for discipline, so everyone rises. Leave discipline out of such days. **Decided at the review of 16 December 2026: not in this release, it lowered the score of the same data from 50.00 to 27.78; ratings stay as they are** |
| Weekly letter, assistant on the site, in the app and in Telegram | No turnover line and no advice from it; the assistant answers that finance is off and gives no zero |
| Percent and rate in the master's card | Stay editable: they are terms of work, not operations |
| Reviewing old figures while off | The owner may open past periods from «Раздел выключен», read only |
| Closing cron and shift mail | Go on: no open shift is left, queued mail about closed ones is sent |

---

# Owner decisions

| | Question | Recommendation |
| --- | --- | --- |
| A | Who may cancel clients' bookings by default? | Owner, admins and managers. Masters only send a request |
| A | May the client see the reason? | Yes, always, including the typed text |
| A | May the salon move a booking itself? | Yes; the client is told at once and may cancel or choose another time |
| A | Message to the client about a no-show? | No message; show it in the booking only |
| B | Which sections are off for a new business? | Supplies and visit packages |
| B | May finance be switched off? | Yes, but last and only with nothing unpaid or open |
| B | Who may switch sections? | Only the owner |

The team can decide the rest. **Order: A step 1, A step 2, B step 1, A step 3, B steps 2 and 3, A steps 4 and 5, B step 4.** A and B do not depend on each other.
Migrations go first, then the site, then one app build at the end of the batch.
