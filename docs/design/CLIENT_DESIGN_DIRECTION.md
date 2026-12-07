# Client design direction (app and website)

**Status:** current design direction, written 2026-12-07 by the product designer agent.
**Audience:** engineers and agents changing anything a client sees in `apps/mobile` or on the public website.
**Prerequisites:** [UI System Foundation](../UI_SYSTEM_FOUNDATION.md), [Mobile UI guide](../mobile/UI_GUIDE.md), [CONTRIBUTING.md](../../CONTRIBUTING.md).
**Short form for agents:** the skill `.claude/skills/kezek-client-design/SKILL.md` (load it before touching client UI).
**Work packages:** [Client redesign plan](CLIENT_REDESIGN_PLAN.md).
**Source of claims:** an emulator walk-through of build `kg.kezek.app` (Android 15, signed in as the test master, client screens from the Home and Cabinet tabs) and https://kezek.vercel.app at ~800 px and 375 px in dark and light colour schemes, both on 2026-12-07, plus the code named in each finding. Test data is «Тестовый бизнес 2» (two branches, three services, two masters, no promotions).

Scope: what a **client** sees. App: Home (catalog and search), Business and Promotions, the booking flow (`screens/booking/*`), BookingDetails, the client part of Cabinet / Profile, sign-in, and the loading, empty and error states of these screens. Website: `/`, `/b/[slug]`, `/b/[slug]/promotions`, `/b/[slug]/booking`, `/booking/[id]`, `/cabinet`, `/cabinet/bookings`, `/auth/sign-in`. Staff, owner, finance and admin screens are out of scope. Neither business logic nor API contracts change.

---

## 1. Audit — worst first

Each finding: **where → what we saw → why it hurts → fix**. Screenshots were taken on the emulator (1080×2400) and in the built-in browser; they are described here, not committed.

### P1. The app and the website book in two different orders

- **App** (`BookingStep1…6`): Филиал → Услуга → Мастер → Дата → Время → Подтверждение, 6 steps. The step-6 screen *is* the confirmation.
- **Website** (`app/b/[slug]/hooks/useBookingSteps.ts`): Филиал → День → Мастер → Услуга → Время, 5 steps, then a `BookingConfirmModal` dialog «Подтвердить запись».
- **Why it hurts:** a client who books once on the phone and once on the laptop meets two mental models. The website asks for the day before the client has chosen a service, which is the reverse of how people think («хочу стрижку → к кому → когда»). The extra modal is a second «are you sure» dialog, which the owner ruled out.
- **Fix:** one flow for both. Филиал (skipped when there is one) → Услуга → Мастер → Время (day strip and slots on one screen) → Проверка. See §4.4. The website loses the modal: its last step is the review page with «Записаться». *Needs the lead's sign-off: it changes the website's step order, not just its look.*

### P2. The brand gradient is spent everywhere, and that is what makes it look "AI-made"

- **App:** the indigo→pink gradient fills «Дальше» on every booking step, «Записаться», «Найти сервис» in an empty state, and the loudest block on Home is the B2B card «Подключить бизнес» (gradient button inside a gradient-tinted card with a glowing border). The business hero and the booking-details hero are gradient-tinted cards with a 1 px light border (`Card variant="accent"`).
- **Website:** the same idea in a different colour. In dark mode the gradient is lighter (`--accent-primary #7c78ff → --accent-secondary #f15ca8`) with **dark** text, in the app it is `#4f46e5 → #db2777` with **white** text. The header has a gradient «Кабинет сотрудника» button, the search has a gradient «Найти», each salon card a gradient «Записаться».
- **Template tells on `/`:** a pill «● Онлайн-запись без звонков», a numbered «01 / 02 / 03 — От поиска до записи — три шага» panel, «✓ Проверенные профили ✓ Запись доступна 24/7», counters «1 вариант» / «1 место» / «Найдено: 1». These are the stock pieces of generated landing pages; they add nothing a client in Osh needs.
- **Why it hurts:** when every action glows, nothing is primary, and the product reads as a template rather than a salon service. Two different gradients make the app and the site feel like two products.
- **Fix:** the primary action becomes a **solid** accent button (§2.2). The logo gradient appears in at most one small "brand moment" per flow: the booking progress line and the success check. No gradient cards, no glowing borders, no template blocks.

### P3. The business page is a dashboard, not a storefront

- **App `BusinessScreen`** (header «КАТАЛОГ / О бизнесе»): initials avatar «ТБ», then four `StatTile`s «Филиалы 2 · Услуги 3 · Команда 2 · Акции 0», then full branch cards with long addresses, phone pills and «На карте», and only after that the services. Services are plain rows; tapping one does nothing.
- **Website `/b/[slug]`:** the same three counters, «Записаться» twice on the first screen (hero and sidebar) plus «Выбрать филиал».
- «Новый» sits on the business, on each branch and on each master: on a two-branch, two-master salon that is five identical badges.
- **Why it hurts:** a client came to see *what* the salon does, *how much* and *when* they can come. Counters are owner metrics; «Акции 0» advertises an absence. Untappable services make the client go back to a generic «Записаться» and pick the service again.
- **Fix:** storefront order: identity (logo, name, rating or «Новый салон» once, short address, open/closed) → services grouped by category with price and duration, each row starting booking with that service preselected → masters (photos) → branches with address, route and call → promotions only if there are any. See §4.2.

### P4. Home does not show a salon on the first screen

- **App:** a navigation title «Главная», then the full logo with its baked-in tagline «CRM СИСТЕМА», «Найдите свой сервис», a subtitle, the Женщинам/Мужчинам toggle, search, «Недавние места», a geolocation card and «Лучшие мастера». The first salon card appears after two scrolls.
- **Website at 375 px:** the Telegram banner, the hero pill, a 3-line display title, the search card. No salon in the first 812 px.
- The salon card leads with a phone number and a category chip, has no address and a full-width outline «Записаться →». On the website the phone is unformatted («+996500574029»).
- **Why it hurts:** the home screen is where a client decides whether there is anything for them. «CRM система» tells them it is software for businesses. The phone on a card invites calling, which is the thing Kezek exists to avoid.
- **Fix:** compact header (wordmark without tagline, search field, audience toggle as a small segmented control, category chips), then the salon list immediately. Card: logo, name, rating, nearest address, categories (max two), whole card tappable, no phone. See §4.1.

### P5. The booking flow costs too many taps and has rough edges

Seen on the emulator, step by step:

- Three ways back on every step: header «←», header «×» and a footer «Назад». Each choice needs a tap plus «Дальше»: 12 taps for 6 decisions.
- The screen title repeats the section title: «Выбор филиала» above «Филиал», «Выбор услуги» above «Услуга».
- Step 1 uses radio circles, step 2 a filled checkbox, step 3 avatar rows: three selection styles in three steps.
- Step 4: day chips are too narrow for «Выходной» — they read «Выходн…» (Kyrgyz «Дем алыш» is no better). «Сегодня» is outlined as if selected while «Дальше» stays disabled, so the client cannot tell whether a day is chosen. Two thirds of the screen is empty.
- Step 5: ten slots in a 4-column grid, again over an empty screen; date and time are separate steps although they are one decision.
- Exit dialog: «Отменить бронирование? Все выбранные данные будут потеряны. [Продолжить] [Отменить]». Nothing is booked yet, so «отменить бронирование» reads as cancelling a real booking, and «Продолжить» / «Отменить» are ambiguous.
- After «Записаться» the app jumps straight to «Детали записи». There is no moment that says «Вы записаны».
- **Fix:** one back control (header), single-choice steps advance on tap, one selection style, date and time together, readable day chips, a success state. See §4.4.

### Further findings (ranked)

| # | Where | Problem | Fix |
| --- | --- | --- | --- |
| 6 | Booking details (app) | Overline «ЗАПИСЬ» + title «Детали записи»; the service name is the 4-line hero title, the date sits under it with the year («7 декабря 2026»). Route, call and WhatsApp are at the very bottom under a long address. The status track says «Создано → Подтверждено → Выполнено»; «Создано» is not one of the owner's statuses. | Hero = date and time; quick actions right under it; track «В ожидании → Подтверждено → Выполнено». §4.5. |
| 7 | Cabinet (app) | The client cabinet ends with «У вас также есть доступ к: Кабинет сотрудника», «Для бизнеса и команды», «Подключить бизнес», «Присоединиться к команде». An empty «Предстоящие» shows the count «0». | B2B entry points move to one row at the end of Profile; counts show only when > 0. §4.6. |
| 8 | Cabinet (web) | «Мои записи» twice (tab and heading), «У вас 0 предстоящих записей», packages and «Записаться снова» above the client's own bookings, a text «Загрузка пакетов…» instead of a skeleton. App says «Найти сервис», web «Найти услугу». | Bookings first, then rebook and packages; skeletons; one copy set. §4.6. |
| 9 | Website header | At ~800 px the header overflows: a horizontal scrollbar, «Выйти» cut off. Role switcher «● Сотрудник» and a gradient «Кабинет сотрудника» sit in the client header. | Burger below 1024 px; staff and owner entries live in the account menu. §4.7. |
| 10 | Website colour scheme | The site follows the OS (light by default on many phones), the app is always dark. Light and dark variants were designed separately and diverge in the accent. | Keep both on the web, but from one token set with the same accent and the same component shapes (§2.2). |
| 11 | Sign-in (app) | Copy is technical: «Выберите удобный способ авторизации. Мы восстановим сессию автоматически после подтверждения.», «Быстрые способы входа». | Plain promise, methods, one legal line. §4.8. |
| 12 | Telegram banner (web) | «Не пропускайте изменения записи» is the first block of every page, including the catalog, and takes 280 px at 375 px. | Show it in the cabinet and on booking details only, as a compact row. |
| 13 | Branch addresses | Full geocoder strings («город республиканского подчинения Ош, Толойконский айылный аймак, село…») are repeated in lists. | Lists show the short line (street, house) with one-line truncation; the full address only on details. Display formatting only; data unchanged. |
| 14 | Loading states (web) | Text placeholders («Загрузка пакетов…», «Загрузка...») instead of skeletons on client pages. | Skeletons with the final layout's shape. |
| 15 | Day-off chips | The disabled day chips have dim text on a dim fill; the label is truncated. | See §4.4, Step «Время». |

### What already works (keep it)

- Statuses, dates and money follow the owner's formats almost everywhere («15:00–16:00», «100–300 сом»).
- The mobile design system is real: `Screen`, `Section`, `ListRow`, `EmptyState`, `ErrorState`, `SkeletonList`, tone tokens with contrast tests, `MotionPressable` with reduced-motion-aware skeletons. The redesign builds on it, it does not replace it.
- Empty states have an icon, a title, one line and an action.
- Touch targets in the flow are large; the bottom tab bar is clear.

---

## 2. Visual language

### 2.1 Character

**Calm, dark, content-first, one warm accent.** Kezek should feel like a well-run salon's front desk: quiet surfaces, the salon's name, services, prices and free times doing the talking, and one clear thing to press. Polish comes from rhythm, type and motion details, not from glow, gradients or badges.

Rules that follow from it:

1. One primary action per screen, solid accent. Everything else is outline, ghost or a row.
2. No gradient surfaces, no glowing borders, no "how it works" blocks, no checkmark trust lines, no counters that state the obvious.
3. Show content instead of describing it: a list of services beats «3 услуги».
4. One badge per entity at most; «Новый» appears once, on the salon.
5. The same component looks and behaves the same in the app and on the site.

### 2.2 Colour

One token set; the app is dark-only, the website keeps light and dark (it follows the OS) and maps both from the same roles.

| Role | Dark (app, web dark) | Light (web light) | Use |
| --- | --- | --- | --- |
| `canvas` | `#030712` | `#f7f8fc` | Behind everything |
| `page` | `#0b1220` | `#ffffff` | Screen background |
| `card` | `#111827` | `#ffffff` + `#e7eaf3` hairline | Grouped content |
| `raised` | `#1a2235` | `#f3f4f8` | Controls in a card, pressed rows, sheets |
| `hairline` | `#243047` | `#e7eaf3` | Separators; borders only on inputs and outline buttons |
| `text.primary` | `#f3f4f6` | `#141826` | Content |
| `text.secondary` | `#9ca3af` | `#4b5567` | Meta |
| `text.tertiary` | `#8692a6` | `#6b7280` | Meta next to readable text only |
| **`accent`** | `#4f46e5` fill, `#4338ca` pressed | same | Primary button, selected chip/slot/day fill, active tab |
| `accent.onFill` | `#ffffff` (6.3:1) | `#ffffff` | Text on accent |
| `accent.text` | `#a5b4fc` | `#4338ca` | Links, text actions, icons that mean "tap" |
| `selected` | fill `rgba(99,102,241,0.16)`, border `#818cf8` | fill `#eef2ff`, border `#6366f1` | Selected rows and cards |
| `promo` (new) | fg `#fdba74`, bg `rgba(249,115,22,0.14)` | fg `#c2410c`, bg `#fff7ed` | Promotions, «-20%», gift badges |
| Status tones | existing `colors.tone.*` | existing `--status-*` | Status pills only |

**The accent is the logo's indigo end** (sampled from `apps/mobile/assets/logo.png`: amber `#fc9619` → orange `#fb7d32` → magenta `#e32790` → violet `#873ad3` → indigo `#4227b9`). Using the end of the logo as the action colour ties actions to the brand without painting them with the whole gradient.

**The logo gradient (`brand.ribbon` = `#fc9619 → #e32790 → #6d35d0`) is used only for:**

- the logo itself;
- the 3 px progress line of the booking flow (app and web);
- the ring of the success check after a booking is created;
- the splash / sign-in mark.

Never on buttons, cards, borders, text or backgrounds. The current indigo→pink `colors.gradient.accent` stops being used on client screens; the pink `#db2777` survives only inside the ribbon.

The website's dark accent changes from `#7c78ff` (fill) with dark text to `#4f46e5` fill with white text, so a primary button looks identical on both platforms. `--accent-primary` for text and focus rings in dark stays light enough (`#a5b4fc` / `#7c78ff`).

### 2.3 Typography

- **Family:** Geist on both. The website already ships `apps/web/src/app/fonts/Geist.ttf` (v1.800, OFL); it covers Russian and Kyrgyz (ң ө ү Ң Ө Ү, ё, en dash, bullet — checked in the font's cmap). The app uses the system font today; it gets static Geist Regular / Medium / SemiBold / Bold (Android ignores weight axes of a variable font).
- **Numbers:** `tabular-nums` (`fontVariant: ['tabular-nums']`) for times, prices, dates in strips and slot grids, so «10:00» and «11:15» line up.
- **Scale** (app pt = web px; web may scale the two largest up with `clamp` on desktop):

| Token | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `display` | 30 / 36 (web up to 44) | 700, −0.02em | Home hero line, the success title, the date on booking details |
| `title` | 22 / 28 | 700, −0.01em | Salon name on its page, sheet titles |
| `headline` | 17 / 22 | 600 | Section titles, card titles |
| `body` | 15 / 22 | 400 | Content (web body 16 / 24) |
| `bodyStrong` | 15 / 22 | 600 | Names in rows, prices |
| `callout` | 14 / 20 | 500 | Buttons, chips |
| `caption` | 13 / 18 | 400 | Meta lines |
| `overline` | 12 / 16 | 600, +0.04em, caps | Group labels inside forms only; **not** above screen titles |

- At most three sizes on one card. Never all-caps for Russian or Kyrgyz body text.
- Text never truncates a label the client must read (day state, status, price). Names and addresses truncate to one or two lines with an ellipsis and keep the full text in the accessibility label.

### 2.4 Spacing, radii, elevation

- Spacing stays on the existing 4-pt scale (`space` in `theme.ts`, `--space-*` on the web). Gutter 16 (app and web below 640 px), 24 on tablets, content max-width 1120 px on desktop.
- Rhythm: 32 between sections on client screens (more air than workspace screens), 12 between items, 16 inside cards.
- **Radii:** cards 16, buttons and inputs 12, chips and pills full, sheets 24 (top corners), salon logos 14 (a soft square), people round. The website's 24 px cards become 16 px.
- **Elevation:** depth from lighter fills. Shadows only on things that float: tab bar, sticky booking footer, sheets, toasts. No shadows on cards.

### 2.5 Imagery

- Data available today: `businesses.logo_url` (one image) and `description`, `staff.avatar_url`. No cover photos, no service photos.
- Salon: the logo in a 14-radius square (56 on cards, 72 on the salon page). Without a logo: a **monogram** — the first letter of the salon's name (not two initials) in `title` weight on a muted fill picked deterministically from six hues (`#1e293b`-based tints of indigo, rose, amber, teal, violet, slate; text ≥ 4.5:1). Today's saturated teal/orange initials discs go.
- Masters: round avatars (40 in rows, 56 on cards); initials fallback as today, using the same muted palette.
- Images fade in over 180 ms on load; the monogram stays underneath as the placeholder, so nothing jumps.
- No stock photos, no AI-generated illustrations, no emoji. Empty states use one outline icon in a tinted circle (existing `EmptyState`).
- Salon cover photo (16:9), shown on the salon page and as the card header in the catalog: available since 2026-12-08 (`businesses.cover_url`, the owner uploads it in settings). Fields per payload and rendering rules: [plan, «Обложка салона»](CLIENT_REDESIGN_PLAN.md#обложка-салона). The layouts in §4 reserve a place for it.

### 2.6 Iconography

- Ionicons outline, 20 in rows and buttons, 24 in headers and the tab bar; filled only for the active tab. On the web, the same glyphs (the site already mixes inline SVG; new icons follow the Ionicons outline shapes at 1.5 px stroke).
- One icon per row, on the left. No icon in front of every section title, no icon inside a primary button except a trailing arrow on «Записаться» when it opens the flow.
- Icon-only controls carry an accessibility label and a 44×44 target.

### 2.7 Motion

Motion explains what changed and confirms what the client did. It never decorates.

| Token | App | Web | Use |
| --- | --- | --- | --- |
| `press` | scale 0.97, 120 ms, ease-out | `transform: scale(.98)`, 120 ms | Any pressable: buttons, cards, rows, slots |
| `select` | 160 ms colour/border; check icon scale 0.9→1 + fade | 160 ms | Chips, slots, day chips, rows, segmented controls |
| `enter` | opacity 0→1 + translateY 8→0, 220 ms, `bezier(0.23,1,0.32,1)`; stagger 30 ms, max 6 items | same via CSS keyframes | First appearance of a list after loading, step content |
| `swap` | cross-fade 180 ms | 180 ms | Skeleton → content, tab content, empty ↔ list |
| `progress` | width of the ribbon fill, 280 ms, `bezier(0.77,0,0.175,1)` | same | Booking progress line |
| `sheet` | spring `{ duration: 300, dampingRatio: 0.8 }` | 240 ms ease-out from 16 px | Bottom sheets, dialogs |
| `success` | ring draws 420 ms, check scales 0.9→1 with spring `{ duration: 400, dampingRatio: 0.7 }`, title fades in at 200 ms; haptic success | same without haptic | Booking created (once per booking) |

Easing: ease-out for entering and exiting (`bezier(0.23,1,0.32,1)`, the web's `--ease-standard` `cubic-bezier(0.22,1,0.36,1)` is close enough and stays), ease-in-out for things moving on screen, linear only for spinners. Never ease-in.

What does **not** animate: tab switches (bottom tabs, segmented controls change instantly apart from the 160 ms colour), scrolling, pull to refresh beyond the native control, lists on refresh (only on first load), text. Navigation between screens uses the native stack transition; the website does not animate page changes.

**Reduced motion** (OS setting in the app, `prefers-reduced-motion` on the web): keep opacity and colour changes, drop translation, scale, stagger and overshoot; the success check appears without drawing. The web already shortens `--motion-*` to 1 ms; new keyframes must use those variables.

**Haptics** (app, `expo-haptics`): `selectionAsync` when a slot, day or chip is chosen; `notificationAsync(Success)` when the booking is created; `notificationAsync(Error)` when creation fails. Never on scroll, never as the only feedback.

### 2.8 Microinteractions

- **Press:** every card and row that navigates scales on press-in, commits on press-out. Cards are fully tappable; an inner «Записаться» is a shortcut, not the only target.
- **Selection:** a chosen slot/day/chip fills with `accent` and shows a check (chips) or bold text (slots); the previous one returns in the same 160 ms. One style for all single choices: filled accent. Multi-choice (services) uses a row with a checkbox on the right.
- **Auto-advance:** on single-choice steps (branch, master) the choice shows selected for 180 ms, then the flow moves on. With reduced motion it moves on immediately.
- **Sticky summary:** in the flow the footer shows what is chosen so far («Стрижка · 60 мин · 300 сом») above the button, updating with a 180 ms cross-fade.
- **Loading button:** the label stays, a spinner appears in front of it, the button keeps its width.
- **Errors:** a failed slot fetch shows `ErrorState` in place of the grid with «Повторить»; a failed creation keeps the client on the review step with a danger banner above the button and the choices intact.
- **Pull to refresh** on Home, Cabinet and booking details (native control).

---

## 3. Copy

- «Вы», «ё», verbs on buttons, sentences under 12 words. No «бронирование» for the client's action — «запись» / «записаться».
- Statuses only: «В ожидании / Подтверждено / Выполнено / Отменено / Не пришёл».
- Dates: «Пн, 7 декабря» in headings, «7 дек. • 15:00» in lists, ranges «15:00–16:00». No year unless the date is not in the current year.
- Phone: «+996 500 574 029» everywhere.
- No developer or B2B words on client screens: «сессия», «авторизация», «CRM», «вариант», «локации».
- Kyrgyz and English say the same thing naturally; layouts are checked with the Kyrgyz strings, which run 20–40% longer.
- New strings go to the dictionaries in all three languages; ru, ky and en values in this document are the intended texts, the engineer adds them under the keys named in the plan.

---

## 4. Screen specs

Keys: existing keys are named as they are; **new** keys are proposed in the namespace of the package that owns the screen (see the plan). «ru / ky / en» triples are the intended texts.

### 4.1 Home — catalog and search

**App** `screens/HomeScreen.tsx`, `screens/home/*`. **Web** `app/page.tsx`, `app/_components/HomeClientComponents.tsx`, `app/_components/AudienceControls.tsx`.

Layout, top to bottom:

1. **No navigation title** on the Home tab (the header bar is hidden). A 56 pt top row: the Kezek **wordmark without the tagline** (left, 24 pt high) and, when signed out, a text button «Войти» (right).
2. **Hero line** (`display`): «Запишитесь в салон» / «Салонго жазылыңыз» / «Book a salon». Under it one `body` secondary line: «Ош · онлайн, без звонков» / «Ош · онлайн, чалбай эле» / «Osh · online, no calls». (`discovery.home.title`, `discovery.home.subtitle`.)
3. **Search field** (48 high, radius 12, `raised` fill, search icon left, clear «×» right). Placeholder «Салон, услуга или адрес» / «Салон, кызмат же дарек» / «Salon, service or address». Web: the field submits on Enter; the gradient «Найти» button is removed (a small «Найти» ghost button appears only on desktop inside the field's right edge).
4. **Audience toggle** as a compact segmented control (36 high, inline, not full width): «Женщинам | Мужчинам». The selected segment fills with `accent`. Web: the same control, with the selected state shown (today the website shows no selected state).
5. **Category chips** on one scrolling line («Все», then categories). Selected chip = accent fill + check.
6. **Recent places** (only when there are any): one row of small cards (logo 32 + name), horizontally scrolling. Section title «Вы недавно смотрели» / «Жакында көргөнүңүз» / «Recently viewed».
7. **Salon list** — the main content. Section title «Салоны» with the count only when filtered («Салоны · 12»).
8. Secondary entry points as one `ListGroup` after the list: «Рядом со мной» (geolocation; asks permission on tap), «Салоны на карте», «Лучшие мастера». The full-width geolocation card at the top goes.
9. **For business:** one neutral row at the very end: «Вы владелец салона? Подключить Kezek» → existing flow. No gradient, no card.

**Salon card** (app `DiscoverySections`, web catalog card):

```
┌──────────────────────────────────────────┐
│ [logo 56]  Тестовый бизнес 2        ★4,8 │
│            Женская парикмахерская · 2 ф. │
│            ул. Алымбека датки, 212       │
│                                          │
│  [ Записаться ]                          │   ← outline/ghost, left-aligned, auto width
└──────────────────────────────────────────┘
```

- Whole card opens the salon page; «Записаться» opens the flow. Rating: `RatingBadge` when there are ≥ 3 reviews, otherwise «Новый салон» in `text.tertiary`, no pill.
- Address: the first branch's short address, one line. «2 ф.» = «2 филиала» / «2 филиал» / «2 branches» only when > 1.
- No phone on the card.
- Desktop web: 3 cards per row at ≥ 1024 px, 2 at ≥ 640 px.

**States**

- Loading: 3 skeleton cards with the card's exact shape (logo square, two lines, button).
- Empty (filters): `EmptyState` «Ничего не нашли» / «Эч нерсе табылган жок» / «Nothing found», message «Попробуйте другую категорию или уберите фильтр.» / «Башка категорияны тандап көрүңүз же чыпканы алып салыңыз.» / «Try another category or clear the filter.», action «Сбросить фильтры» / «Чыпкаларды тазалоо» / «Clear filters».
- Empty (no salons for the audience): existing `AudienceCatalogEmpty` copy, same component.
- Error: `ErrorState` with retry, in place of the list; the header and search stay usable.
- Offline: existing compact `OfflineBanner` under the search.

**Motion:** salon cards `enter` with stagger on first load only; chips and the segmented control `select`; no motion on refresh.

### 4.2 Business page

**App** `screens/business/BusinessScreen.tsx` (+ `businessPageModel.ts`, `businessScreenStyles.ts`). **Web** `app/b/[slug]/BusinessInfo.tsx`, `page.tsx`.

Header: back arrow and the salon name as the header title (no «КАТАЛОГ / О бизнесе» overline pair); share is out of scope.

1. **Identity block** (no card, on the page): logo 72 (or monogram), name (`title`, up to 2 lines), one meta line: rating («★ 4,8 · 23 отзыва») or «Новый салон»; second line: category · «2 филиала». `description` (if set) in `body` secondary, 3 lines with «Ещё» to expand. Badges «Проверенный бизнес» and «Онлайн-запись доступна» go: every bookable salon in the catalog is both.
2. **Services** — the first section. Title «Услуги». The audience toggle above the list only when the salon has services for both audiences. Group by category when there are ≥ 2 categories (sticky small group labels). Row: name (`bodyStrong`, up to 2 lines) / duration («60 мин») in caption / price right-aligned («300 сом», ranges «100–300 сом»). Tapping a row starts booking with this service selected (and the branch, when the service exists in one branch only). A service offered in several branches shows «в 2 филиалах» in the caption instead of repeating the row per branch.
3. **Masters** — horizontal row of cards (avatar 56, name, 2 lines max, rating or nothing). Tap → booking with the master preselected (the flow then shows only that master's services). «Новый» is not shown per master.
4. **Branches** — one `ListGroup`: name, short address, «Маршрут» and «Позвонить» as two icon buttons on the right (44×44). The full address appears in the route sheet.
5. **Promotions** — a section only when there are active promotions: up to 2 promo rows (warm `promo` tone icon, title, the condition in one line), «Все акции» text action → Promotions. No «Акции 0» anywhere.
6. **Sticky footer** (app `ActionBar`, web sticky bottom bar below 1024 px and a sticky side card on desktop): one primary «Записаться». On desktop the side card holds the salon's hours and the button; the hero no longer has its own «Записаться» and «Выбрать филиал».

States: skeleton of identity + 4 service rows; `ErrorState` with retry; not found → existing `EmptyState`; salon not ready for booking → existing `BusinessNotReady` (copy unchanged), footer hidden.

Motion: the header title fades in when the identity block scrolls out (app, 160 ms; optional); service rows `press`; masters row `enter` on first load.

Copy (new keys in `discovery.business.*` / web `business.*`): «Услуги / Кызматтар / Services», «Мастера / Чеберлер / Masters», «Филиалы / Филиалдар / Branches», «Акции / Акциялар / Promotions», «Все акции / Бардык акциялар / All promotions», «Новый салон / Жаңы салон / New salon», «Ещё / Дагы / More», «в {count} филиалах» (plural keys) / «{count} филиалда» / «in {count} branches».

### 4.3 Promotions

**App** `screens/business/PromotionsScreen.tsx`. **Web** `app/b/[slug]/promotions/*`, `components/PromotionsList.tsx`.

- Header title «Акции»; first line: salon name (`headline`) and rating; no address block.
- Each promotion is a card: `promo`-tone icon in a 40 square, title (`headline`), the benefit in `promo` fg («−20% на первую стрижку»), conditions in `body` secondary, period «до 31 декабря» in caption.
- Footer: primary «Записаться», no secondary «Вернуться к бизнесу» (the header back does it).
- Empty: «Сейчас акций нет» / «Азыр акциялар жок» / «No promotions right now», message «Загляните позже или запишитесь по обычной цене.» / «Кийинчерээк кириңиз же кадимки баада жазылыңыз.» / «Check back later or book at the regular price.», action «Записаться».
- Loading: 2 skeleton cards. Error: `ErrorState`.

### 4.4 Booking flow

**App** `screens/BookingScreen.tsx`, `screens/booking/*`, `components/BookingProgressIndicator.tsx`. **Web** `app/b/[slug]/booking/*`, `app/b/[slug]/view.tsx`, `app/b/[slug]/components/Booking*`, `BranchSelector`, `ServiceSelector`, `StaffSelector`, `SlotPicker`, `hooks/useBookingSteps.ts`.

**Target flow (both platforms, after sign-off on P1):** Филиал → Услуга → Мастер → Время → Проверка. The branch step is skipped when the salon has one branch, the master step when the choice was made on the salon page, so most bookings are 3–4 screens. Until the sign-off, packages restyle the current steps without reordering (see the plan).

**Frame (every step):**

- Header: back arrow (previous step; on the first step it leaves the flow), the step title, a close «×» on the right that leaves the flow (with the exit dialog only if something is selected). **No footer «Назад».**
- Under the header: the 3 px **ribbon progress line** (logo gradient on the filled part, `hairline` on the rest), animating with `progress`. No step chips row, no «1 / 6» overline. Accessibility: `progressbar` with «Шаг 2 из 5: Услуга».
- Context line under the progress line: the salon name · the chosen branch (one line, caption, secondary). Not repeated as a section title.
- Footer (only on steps that need it: Услуга, Время, Проверка): the **summary** line and one primary button.

**Step titles** (`booking.step.*` new keys; replace `nav.booking.*` values in the app): «Филиал / Филиал / Branch», «Услуга / Кызмат / Service», «Мастер / Чебер / Master», «Время / Убакыт / Time», «Проверка / Текшерүү / Review». The section title under the header goes.

**Step Филиал:** `ListGroup` of branches: name, short address, distance when known. Tap → selected (accent check on the right) → auto-advance after 180 ms.

**Step Услуга:** audience toggle on top only when needed. Grouped rows as on the salon page; multi-select with a checkbox on the right (complex services stay as today). Footer summary: «2 услуги · 90 мин · 600 сом» / «2 кызмат · 90 мүн · 600 сом» / «2 services · 90 min · 600 som»; button «Дальше / Улантуу / Next», disabled until one service is chosen.

**Step Мастер:** first row «Любой мастер» with the hint «Покажем всё свободное время» / «Бардык бош убакытты көрсөтөбүз» / «We'll show every free time» (replaces «Время у разных мастеров»); then masters with avatar 40, name, rating. Tap → auto-advance.

**Step Время** (merges Дата and Время):

- **Day strip** on top: chips 56 wide × 64 high showing weekday («Пн») and day number («7»), the month under the number only on the 1st of a month and on the first chip («дек.»). Selected = accent fill. A day without slots is **disabled**: number in `text.tertiary`, a 1 px line through the number, no word inside the chip (fixes «Выходн…»); its accessibility label says «Вт, 8 декабря, нет свободного времени». The strip opens on the nearest day with free time (existing `useNearestSlotDay`), which is selected, not just outlined.
- **Slots** below, grouped «Утро / Эртең менен / Morning», «День / Күндүз / Afternoon», «Вечер / Кечинде / Evening» (only non-empty groups), 4 per row on phones, 6 on desktop, 44 high, `tabular-nums`.
- Selecting a slot fills it; the footer summary becomes «Пн, 7 декабря • 15:00–16:00» and the button «Дальше» enables.
- No free time on the chosen day: inline «На этот день мест нет» / «Бул күнгө орун жок» / «No free time on this day» + a text button «Ближайшее: чт, 10 декабря» / «Жакынкысы: бш, 10-декабрь» / «Nearest: Thu, 10 December».
- Loading: a skeleton strip and 8 skeleton slots. Error: `ErrorState` in place of the slots, the strip stays.

**Step Проверка** (the confirmation, no dialog after it):

- A single card with four rows (icon 20 on the left, label caption above value): «Когда» — «Пн, 7 декабря • 15:00–16:00» (value in `headline`); «Услуга» — names, «60 мин»; «Мастер» — avatar 32 + name; «Где» — salon · branch, short address. Each row has a text action «Изменить / Өзгөртүү / Change» that jumps back to that step with the other choices kept.
- Price row under the card: «Стоимость» … «100–300 сом» (`bodyStrong`), and one caption line: «Оплата в салоне после визита» / «Төлөм салондо, кызматтан кийин» / «You pay at the salon after the visit».
- Footer: primary «Записаться / Жазылуу / Book», full width, the summary line is hidden on this step.
- Web guests: the existing `AuthChoiceModal` / `GuestBookingModal` stay where they are in the flow; only `BookingConfirmModal` is removed.

**Success state** (new; rendered by the review step after a successful create, before the details screen):

- Centered: the success check with the ribbon ring (`success` motion, haptic), title «Вы записаны» / «Сиз жазылдыңыз» / «You're booked» (`display`), the when line «Пн, 7 декабря • 15:00–16:00», salon and master in secondary, the status pill from the created booking («В ожидании» or «Подтверждено»).
- If the status is pending, one caption line: «Салон подтвердит запись — мы сообщим.» / «Салон жазылууну ырастайт — биз кабарлайбыз.» / «The salon will confirm — we'll let you know.»
- Actions: primary «Открыть запись / Жазылууну ачуу / Open booking» (replaces the screen with booking details), ghost «На главную / Башкы бетке / Go home».
- Web: the same block on the booking page, then the Telegram nudge as a compact row if Telegram is not linked.

**Exit dialog** (new keys `booking.exit.*`, replacing the use of `cabinet.flowCancel.*` in the flow): title «Выйти из записи?» / «Жазылуудан чыгасызбы?» / «Leave booking?», message «Выбранное не сохранится.» / «Тандалгандар сакталбайт.» / «Your choices won't be saved.», buttons «Остаться / Калуу / Stay» (default) and «Выйти / Чыгуу / Leave».

**Motion:** step content `enter` (8 px, 220 ms); progress `progress`; slots/days `select` + selection haptic; footer summary `swap`; success as specified. Screen-to-screen uses the native stack push (app) and an in-place content swap (web).

### 4.5 Booking details

**App** `screens/BookingDetailsScreen.tsx`, `screens/bookingDetails/*`. **Web** `app/booking/[id]/*`.

Header title «Запись» / «Жазылуу» / «Booking» (no overline).

1. **Hero** (no gradient card; on the page): status pill on top; date «Пн, 7 декабря» (`display`), time «15:00–16:00» (`title`, `tabular-nums`); then service names (`headline`, 2 lines max), «60 мин · 100–300 сом» in secondary.
2. **Quick actions** right under the hero: three equal 64-high tiles with icon and label — «Маршрут / Маршрут / Directions», «Позвонить / Чалуу / Call», «WhatsApp». Tiles are `raised` fill, no colour per tile.
3. **Status track** (existing component): «В ожидании → Подтверждено → Выполнено». A cancelled or no-show booking shows a single danger/neutral line instead of the track: «Запись отменена» / «Клиент не пришёл» wording stays as in the existing dictionaries.
4. **Details** `KeyValueRow`s: «Салон», «Мастер» (avatar 32), «Филиал» (short address, tap → map).
5. **Manage:** «Перенести запись» (outline button) and «Отменить запись» (danger text button) at the end, both only when allowed (existing `clientBookingActions`). Cancel keeps its confirm dialog: «Отменить запись? Салон получит уведомление.» / «Жазылууну жокко чыгарасызбы? Салонго билдирүү барат.» / «Cancel this booking? The salon will be notified.», buttons «Не отменять / Жокко чыгарбоо / Keep» and «Отменить запись / Жазылууну жокко чыгаруу / Cancel booking».
6. Completed bookings: «Оставить отзыв» (primary, existing review sheet) and «Записаться снова» (outline, existing rebook).

States: skeleton hero + 3 tiles; `ErrorState`; not found → existing message.

### 4.6 Cabinet — my bookings (client part of Cabinet / Profile)

**App** `screens/CabinetScreen.tsx`, `screens/cabinet/*`, `screens/ProfileScreen.tsx`, `screens/profile/*`. **Web** `app/cabinet/*`, `app/cabinet/bookings/*`, `app/cabinet/components/*`.

Header title «Мои записи» on the tab (the tab label stays «Кабинет» per the navigation dictionary). Order:

1. **Next visit** (when there is an upcoming booking): a card with a date block on the left (day number in `display`, month in genitive under it — «7 / декабря»), right: time, service, salon; whole card → details. A pending one carries the «В ожидании» pill.
2. **Segmented control** «Предстоящие | Прошедшие» (counts only when > 0). «История» becomes «Прошедшие» / «Өткөндөр» / «Past».
3. **List rows**: date block 48 (day + short month), service (1 line), salon · time (caption), status pill on the right only when it is not the default for the tab (upcoming: show «В ожидании»; past: show «Отменено» / «Не пришёл», not «Выполнено»). Past completed rows carry a small «Повторить» / «Кайталоо» / «Book again» text action.
4. **Записаться снова** (existing rebook block) and **Мои пакеты** (existing packages block) come after the list, collapsed to one row each when empty.
5. Profile row at the top of the screen stays (avatar + name → Profile). Staff/owner access and B2B entry points move to the end of Profile as one `ListGroup` «Для бизнеса»: «Кабинет сотрудника», «Подключить бизнес», «Присоединиться к команде». The web «У вас также есть доступ к…» banner becomes the same single group on `/cabinet/profile`.

Empty upcoming: icon calendar, «Записей пока нет» / «Азырынча жазылуулар жок» / «No bookings yet», «Выберите салон — ближайший визит появится здесь.» / «Салон тандаңыз — жакынкы визит ушул жерде чыгат.» / «Pick a salon — your next visit will show up here.», action «Выбрать салон» / «Салон тандоо» / «Find a salon». The same copy on the web (today «Найти услугу» vs «Найти сервис»).

Loading: skeleton of the next-visit card and 3 rows (web: replace «Загрузка пакетов…» and «Загрузка...» texts). Error: `ErrorState` per block, so a failed packages read does not hide bookings.

Web specifics: the duplicated «Мои записи» heading goes (the tab names the page); «У вас 0 предстоящих записей» goes.

### 4.7 Website shell (header, footer, banners) on client pages

- Header height 64; wordmark without tagline left; on ≥ 1024 px: language switcher (KG/RU/EN), «Мои записи» (signed in) or «Войти», account menu. Below 1024 px: wordmark + burger; the menu holds everything. This fixes the overflow at ~800 px.
- Staff/owner entries («Кабинет сотрудника», role switcher) move into the account menu as plain items; no gradient button in the header.
- Header background: `page` with a hairline bottom border; no rounded floating "pill" header with a gradient edge.
- Telegram reminder: only on `/cabinet*` and `/booking/[id]`, as a compact one-line row with «Подключить» and «×».
- Footer unchanged in structure; links in `text.secondary`.

### 4.8 Sign-in

**App** `screens/auth/SignInScreen.tsx`, `screens/auth/components/*`, `screens/auth/styles/*`. **Web** `app/auth/sign-in/*`.

- Page background `canvas`, no diagonal gradient; content centered in a 400 max-width column (web) / full width with gutters (app); no card around it on phones.
- Top: the Kezek **mark** (people icon, 56) and the wordmark; language switcher top-right (small segmented KG/RU/EN).
- Title «Вход в Kezek» / «Kezek'ке кирүү» / «Sign in to Kezek» (`title`); subtitle «Без пароля — через аккаунт, который у вас уже есть.» / «Сырсөзсүз — бар аккаунтуңуз аркылуу.» / «No password — use an account you already have.»
- Methods as full-width 52-high outline buttons with brand icons, in this order: Apple (iOS, Apple's own button), Google, Telegram, WhatsApp. None is gradient; Telegram and WhatsApp keep only their icon colour. Labels «Продолжить с Google» / «Google менен улантуу» / «Continue with Google» (same pattern for Telegram, WhatsApp).
- Remove the «Быстрые способы входа» divider and the «Мы восстановим сессию…» helper.
- Pending Telegram/WhatsApp state: the pressed button shows a spinner and «Ждём подтверждения в Telegram…» / «Telegram'дан ырастоону күтүп жатабыз…» / «Waiting for confirmation in Telegram…», with «Отмена» as a text button under it.
- Bottom: one caption line «Продолжая, вы соглашаетесь с условиями и политикой конфиденциальности.» with the two links (existing legal routes).
- Errors: a danger banner above the methods, the method buttons stay enabled.

---

## 5. Accessibility checklist (both platforms)

- Contrast: body text ≥ 4.5:1, large text and non-text UI ≥ 3:1. Checked values: white on `#4f46e5` 6.3:1; `#8692a6` on `#111827` 5.6:1; `#a5b4fc` on `#111827` ≥ 8:1. New tokens (`promo`, monogram fills, disabled day number) must be added to `apps/mobile/src/__tests__/themeContrast.test.ts` and pass.
- Touch targets ≥ 44×44 pt/px, including chips, day chips, slot buttons, icon buttons, the «×» close and «Изменить» text actions (use `hitSlop` / padding, not larger visuals).
- Every icon-only control has a label; status pills are read as text; the progress line is a `progressbar` with the step name; selected chips/slots expose `selected` state.
- Focus order follows the visual order; on the web every control has the existing visible `:focus-visible` ring.
- Reduced motion as in §2.7.
- Dynamic type: the layouts above use no fixed heights for text containers; chips and slots grow; check at 130% (app font scale) and 200% browser zoom.
- Kyrgyz: run every redesigned screen in ky before calling it done.
