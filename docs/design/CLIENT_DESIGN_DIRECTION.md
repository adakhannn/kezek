# Client design direction (app and website)

**Status:** current design direction — **direction C «Ритм»**, written 2026-12-08 by the product designer agent after the owner chose C from three prototypes (A, B, C). It **supersedes** the direction of 2026-12-07 (indigo accent, Филиал → Услуга → Мастер → Время → Проверка); that text is in git history at commit `5da70470`.
**Audience:** the web engineer and the mobile engineer who build C in parallel, and any agent changing what a client sees.
**Prerequisites:** [UI System Foundation](../UI_SYSTEM_FOUNDATION.md), [Mobile UI guide](../mobile/UI_GUIDE.md), [CONTRIBUTING.md](../../CONTRIBUTING.md).
**Short form for agents:** `.claude/skills/kezek-client-design/SKILL.md`. Quality bar: `.claude/skills/kezek-award-design/SKILL.md` (rubric).
**Work packages:** [Client redesign plan, «Направление C»](CLIENT_REDESIGN_PLAN.md#направление-c--ритм).
**Source of claims:** the phase-1 prototypes `proto/dirC.cjs` (home, salon, time step; 375 px and 1280 px, light and dark, ru and ky), the code on `main` at `5da70470` named in each section, and the slot SQL in `supabase/migrations/20261205090000_billing_over_limit_staff_offline.sql`.

Scope: every screen a **client** sees in the app (`apps/mobile`) and on the website (`apps/web`): home, salon page, promotions, the booking flow, «Вы записаны», booking details, «Мои записи», map, «Лучшие мастера», sign-in, 404, and the loading, empty and error states of all of them. Staff, owner and admin screens are out of scope except where a shared token or the shared `Button` changes them (gate DC1 in the plan).

---

## 1. What C is

**Service first, time as the headline, actions in the thumb zone.** The client in Osh does not want to browse salons; they want «стрижку сегодня после работы». C starts with *what* («Что сделаем?»), shows *when* for every salon (the nearest free time and a day-rhythm strip), and keeps the one action within reach of the thumb (docked search on home, the summary bar on the salon page and in the flow).

Principles:

1. **Show the nearest free time wherever it is known.** On a salon row, on the salon page, on the map card. Free time is the most valuable content in the product.
2. **The three logo colours carry meaning, and only that meaning.** The logo's dots (amber, magenta, violet) become the three things that matter on a time axis: **now** (amber/orange tick), **offer** (magenta, promotions), **free** (violet, free time). Nothing else is coloured, with one exception the owner chose on 17 December 2026: a quiet tint of the audience switch and the home question row ([AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md#оттенок-стороны-w-001)). Buttons and selection are **ink** (near-black on light, near-white on dark). The gradient itself stays on the logo, the booking progress line and the success ring only.
3. **One selection language: ink.** A chosen tile, segment, day, slot or chip fills with ink; a chosen service row gets an ink outline and an ink ✓. Violet never means "selected", it means "free".
4. **Dense and exact.** 12-radius cards on a quiet canvas, 8 between rows, tabular digits, real prices and durations. No decoration, no counters that restate the obvious, no stat tiles.
5. **App and website are one product.** Same order, same copy, same shapes; the website adds a two-column desktop layout, nothing else.

### 1.1 What changes against the previous direction

| Topic | Before (2026-12-07) | C |
| --- | --- | --- |
| Primary button | solid indigo `#4f46e5`, white text | **ink**: `#0e1014` (light) / `#f1f3f6` (dark) |
| Accent / selected | indigo fill, indigo-tinted rows | ink fill; services: ink outline + ink ✓ |
| Free time | not shown before the time step | violet `--free`: nearest time, strip, slots |
| Promotions tone | orange `#c2410c` / `#fdba74` | magenta `#b8135f` / `#ff7db8` (orange now means «now») |
| Dark surfaces | blue-black `#030712 / #0b1220 / #111827` | neutral graphite `#0b0c0f / #15171c / #1d2026` |
| Card radius | 16 | 12 (chips, slots, thumbs 8) |
| Home | hero line, search, audience, chips, salon cards with «Записаться» | «Что сделаем?», service tiles, Сегодня / Завтра / Другой день, rows with nearest time + strip, search docked at the bottom |
| Salon cards | 16:9 cover on top, outline «Записаться» | compact row: 48 thumb (cover crop / logo / monogram), whole row is the link, no button |
| Booking order | Филиал → Услуга → Мастер → Время → Проверка | **services on the salon page** → Время (master and branch as chips) → Проверка → «Вы записаны» |
| «Любой мастер» grid (app) | one button per master per time | one button per time, as on the website |

### 1.2 Rubric scores of the C prototypes (award rubric)

| Criterion | Home | Salon | Time | Evidence |
| --- | --- | --- | --- | --- |
| Clarity | 9 | 8 | 9 | One question, one list; one bar at the bottom; the time grid is the screen. |
| Speed to booking | 9 | 9 | 9 | Tile → row → ✓ → «Выбрать время» → slot → «Дальше» → «Записаться»: 6 taps from home with no branch/master steps. |
| Content | 9 | 8 | 9 | Nearest time and strip per salon; prices and durations on every row. Salon: needs the real opening hours (package S). |
| Craft | 8 | 8 | 8 | 4-pt rhythm, tabular digits, ky fits; to verify at 130 % font in the build. |
| Character | 9 | 8 | 9 | The rhythm strip and the three meaningful logo colours are recognisably Kelchi. |
| Motion | 8 | 8 | 8 | Strip fill, sheet slide-up, press; all ≤ 600 ms, reduced-motion fallback specified (§6). |
| Accessibility | 8 | 8 | 8 | Strip has a text alternative and a shape cue (§3.3); contrast pairs in §2.2 pass. |

Every package reports this table for the screens it built (plan, «Направление C»).

---

## 2. Tokens

### 2.1 Colour roles

The website follows the OS colour scheme (light default, dark under `prefers-color-scheme: dark`). The **app stays dark-only** in the C packages and uses the dark column; an app light theme is gate DC2 in the plan (the light column is the target for it).

Web variable names keep the existing names where the role is the same (so existing components follow automatically) and add new ones; the app keys are in `apps/mobile/src/constants/colors.ts`.

| Role | Light (web) | Dark (web, app) | Web variable | App key (`colors.*`) | Use |
| --- | --- | --- | --- | --- | --- |
| canvas | `#f4f5f7` | `#0b0c0f` | `--surface-canvas`, `--surface-page` | `surface.canvas`, `surface.page` | Behind everything; page background |
| surface | `#ffffff` | `#15171c` | `--surface-card` | `surface.card` | Rows, cards, panels, bars, dock |
| raised | `#eef0f3` | `#1d2026` | `--surface-raised`, `--surface-elevated` | `surface.elevated`, `surface.emphasis` | Pressed rows, segmented track, sheets, skeleton base |
| overlay | `rgba(14,16,20,0.48)` | `rgba(0,0,0,0.6)` | `--surface-overlay` | `surface.overlay` | Scrim under sheets and dialogs |
| ink (text.primary) | `#0e1014` | `#f1f3f6` | `--text-primary` | `text.primary` | Names, times, prices, headings |
| ink2 (text.secondary) | `#535965` | `#a6acb8` | `--text-secondary` | `text.secondary` | Meta lines, durations |
| ink3 (text.tertiary) | `#676d7a` | `#878d99` | `--text-muted` | `text.tertiary`, `text.muted` | Axis labels, captions next to readable text; never on `raised` in light |
| hairline | `#e2e5ea` | `#262a31` | `--border-subtle` | `border.subtle`, `separator.subtle` | Separators, the dock/bar top line |
| hairline strong | `#cfd4dc` | `#343943` | `--border-default` | `border.light`, `separator.default` | Outline controls (+ button, ghost button, segmented) |
| **ink button** | `#0e1014` | `#f1f3f6` | `--ink-fill` (and `--accent-fill` aliases it) | `accent.fill` | The one primary button; selected tile/segment/day/slot |
| ink button pressed | `#2a2e36` | `#d4d8df` | `--ink-fill-pressed` (`--accent-fill-pressed`) | `accent.fillPressed` | Pressed primary |
| on ink | `#ffffff` | `#0b0c0f` | `--on-ink` (`--accent-on-fill`) | `accent.onFill` | Text and icons on ink |
| text action | `#0e1014` | `#f1f3f6` | `--accent-text` | `accent.text` | «Изменить», «Все акции»: ink, weight 600 |
| selected | fill = ink, border = ink | fill = ink, border = ink | `--selected-fill`, `--selected-border`, new `--on-selected` | `selected.fill`, `selected.border`, new `selected.onFill` | Single choice filled; service row 1.5 px ink outline |
| **free** | `#6d35d0` | `#a888f2` | new `--free` | new `availability.free` | Free cells of the strip, slot text, day count bar |
| free soft | `#efe9fb` | `#221b33` | new `--free-soft` | new `availability.freeSoft` | Slot fill |
| busy | `#e2e5ea` | `#2a2e36` | new `--busy` | new `availability.busy` | Busy cells of the strip, empty part of the day bar |
| **now** | `#d46f00` | `#fc9619` | new `--now` | new `availability.now` | The «now» tick on a strip (non-text only) |
| now text | `#a45a06` | `#ffb457` | new `--now-text` | new `availability.nowText` | «сегодня» under the nearest time |
| **promo** | `#b8135f` | `#ff7db8` | `--promo-fg` | `tone.promo.fg` | «Акция», promo benefit lines, tag icon |
| promo soft | `#fbe7f0` | `#3a1627` | `--promo-bg` | `tone.promo.bg` (border `rgba(255,125,184,0.4)`) | Promo card icon square |
| focus ring | ink, 2 px, offset 2 px | ink, 2 px, offset 2 px | `--focus-ring` | — | Web `:focus-visible` |
| status tones | existing `--status-*` | existing `colors.tone.*` | unchanged | unchanged | Status pills only |
| audience: women (W-001) | `#f0e6cf`, edge `#85743f` | `#2b2a18`, edge `#948c5a` | `--audience-women`, `--audience-women-edge` | `audience.women.tint`, `.edge` | The home question row and the audience switch only, when that side is chosen |
| audience: men (W-001) | `#d5e5dc`, edge `#4f7a66` | `#15291f`, edge `#638f79` | `--audience-men`, `--audience-men-edge` | `audience.men.tint`, `.edge` | The same |
| brand violet (27.12.2026, instead of the three-colour ribbon) | `#6d35d0` | `#a888f2` | `--brand` | `brand.violet` | Booking progress line, success ring — nothing else. The mark itself: [brand](../brand/README.md) |

Retired on client screens: indigo `#4f46e5` / `#4338ca`, `#a5b4fc`, `colors.gradient.*`, `tone.accent`, the orange promo tone. Staff and owner screens follow whatever gate DC1 decides (plan).

**Monogram fills** (no-photo salons and people; first letter, picked deterministically by `monogram.ts`):

| Hue | Light bg / fg | Dark bg / fg (unchanged) |
| --- | --- | --- |
| indigo | `#e9eaf6` / `#3b3f8f` (7.7:1) | `#272f52` / `#c7d2fe` |
| rose | `#f6e8ec` / `#8a2846` (7.2:1) | `#3b2433` / `#fecdd3` |
| amber | `#f5eedf` / `#7a4b06` (6.4:1) | `#3a2f22` / `#fde68a` |
| teal | `#e3f1ef` / `#1f5e57` (6.5:1) | `#1d3a3c` / `#99f6e4` |
| violet | `#eee8f6` / `#5b2f8f` (7.8:1) | `#302a4d` / `#ddd6fe` |
| slate | `#eceef1` / `#3d4350` (8.5:1) | `#243047` / `#e2e8f0` |

### 2.2 Contrast pairs to test

App: add every dark pair to `apps/mobile/src/__tests__/themeContrast.test.ts`. Web: add the light and dark pairs to the web contrast test the W1 package creates next to the primitives tests (`apps/web/src/__tests__/components/`). Values computed with the WCAG 2.1 formula on 2026-12-08.

| Pair | Light | Dark | Need |
| --- | --- | --- | --- |
| ink on surface | 19.0 | 16.1 | 4.5 |
| ink on canvas | 17.5 | 17.6 | 4.5 |
| ink2 on surface / canvas | 7.0 / 6.5 | 7.9 / 8.6 | 4.5 |
| ink3 on surface / canvas | 5.2 / 4.8 | 5.4 / 5.9 | 4.5 |
| ink3 on raised | 4.55 (light only, avoid) | 4.9 | 4.5 |
| on-ink on ink button | 19.0 | 17.6 | 4.5 |
| free on free-soft (slot text) | 5.8 | 5.9 | 4.5 |
| on-selected on ink (selected slot) | 19.0 | 17.6 | 4.5 |
| free cell vs surface | 6.8 | 6.4 | 3.0 (non-text) |
| free cell vs busy cell | 5.4 | 4.8 | 3.0 (non-text) |
| now tick vs surface | 3.5 | 8.1 | 3.0 (non-text) |
| now text on surface | 5.2 | 10.2 | 4.5 |
| promo on surface / promo-soft | 6.4 / 5.4 | 7.6 / 6.7 | 4.5 |
| ink on audience tint, women / men (W-001) | 15.4 / 14.6 | 13.1 / 13.8 | 4.5 |
| ink2 on audience tint, women / men | 5.7 / 5.4 | 6.4 / 6.7 | 4.5 |
| audience edge vs its tint, women / men | 3.7 / 3.7 | 4.3 / 4.2 | 3.0 (non-text) |
| audience edge vs surface, women / men | 4.6 / 4.9 | 5.3 / 4.9 | 3.0 (non-text) |
| audience edge vs canvas, women / men | 4.2 / 4.5 | 5.7 / 5.3 | 3.0 (non-text) |
| hairline strong vs surface (outline controls) | 1.5 | 1.55 | decorative; the control's label carries the meaning |
| monogram fg on bg | ≥ 6.4 | ≥ 4.5 (existing tests) | 4.5 |

The busy cell against the surface is 1.3:1 on purpose: busy is the track, not information. Meaning never depends on it (§3.3).

### 2.3 Type

Geist on both platforms (web: the bundled variable `Geist.ttf`; app: the static 400/500/600/700 files from A0). Digits in times, prices, day numbers, counts and the strip axis use tabular figures (`font-variant-numeric: tabular-nums` / `fontVariant: ['tabular-nums']`).

| Token | Size / line | Weight | Tracking | Use |
| --- | --- | --- | --- | --- |
| `display` | 28 / 34 | 600 | −0.035em (−1.0 pt) | «Что сделаем?», «Вы записаны», the date on booking details |
| `title` | 24 / 28 | 600 | −0.03em (−0.7 pt) | Salon name on its page |
| `time` | 20 / 24 | 600, tabular | −0.02em (−0.4 pt) | The chosen time in the summary bar, the visit time on details |
| `headline` | 17 / 22 | 600 | −0.01em | Section titles, the nearest time on a row, day heading |
| `bodyStrong` | 15 / 22 | 600 | 0 | Salon names in rows, master names, prices |
| `bodyMedium` | 15 / 22 | 500 | 0 | Service names |
| `body` | 15 / 22 (web 15 / 1.45) | 400 | 0 | Text |
| `button` | 15 / 20 | 600 | 0 | Buttons |
| `callout` | 14 / 20 | 500 | 0 | Segmented labels, chip labels |
| `caption` | 13 / 18 | 400 | 0 | Meta lines, durations, «сегодня» |
| `label` | 12 / 16 | 500 | 0 | Weekday on day chips, slot-group labels on desktop |
| `micro` | 11 / 14 | 400, tabular | 0 | Strip axis |

Rules: at most three sizes on one card; never uppercase for Russian/Kyrgyz; names wrap to two lines, addresses truncate to one with the full text in the accessibility label; labels the client must read (status, price, day state, button text) never truncate — they wrap. App: these go into `typeScale` in `theme.ts` (replacing `display` 30/36/700 and `title` 22/28/700; adding `time`, `bodyMedium`, `button`, `label`, `micro`; `overline` and `metric` stay for staff/owner screens).

### 2.4 Spacing, density, radii, elevation

- 4-pt scale. Gutter 16 (phone), 24 (tablet), content max 1180 px on desktop.
- **Density (C is compact):** between rows/cards 8; inside a card/row 12 (service rows 10 vertical, 12 horizontal); between sections 24; header row of a section to its content 8; first-screen top bar 56.
- **Radii:** cards, rows, panels, tiles, buttons, inputs, segmented track **12**; chips, slots, day chips' count bar ends, 48 thumbs, toggle squares (**10** for the 40 px +/✓), small controls **8**; 72 thumb on the salon page 12; sheet top corners 16; people round. Web: `--radius-card` and `--radius-control` 0.75rem, new `--radius-chip` 0.5rem, `--radius-sheet` 1rem. App: new `radii.card = 12`, `radii.chip = 8`, `radii.sheet = 16` used by client components (`radii.lg` stays 16 for staff/owner until DC1 says otherwise).
- **Elevation:** none on cards. Depth = surface on canvas. Outline controls use a 1 px inset hairline-strong ring (web `box-shadow: inset 0 0 0 1px`; app `borderWidth: 1`). The dock and bars: surface fill + 1 px hairline top border, no shadow. Sheets: surface, 16 top radius, scrim behind.
- **Targets:** ≥ 44 × 44 for everything tappable (tiles 84 high, segments 44, day chips 56 × 72, slots 44, +/✓ 44 hit area around a 40 visual, chips 36 visual + `hitSlop`/padding to 44).

### 2.5 Imagery and icons

- **Salon visual, in priority order:** the cover photo (`businesses.cover_url`, centre crop) → the logo (`logo_url`) → the monogram (§3.8). Never an empty box.
- Sizes: 48 × 48 (radius 8) in rows and sheets; 72 × 72 (radius 12) on the salon page; 16:9 only on the desktop salon page (top of the side column) and the map card (existing 2.4 : 1 crop). The 16:9 cover on home cards from A1/W1 goes (C rows are compact).
- People: round avatars 40 (rows, sheets, master cards) and 32 (review step), monogram fallback.
- Icons: Ionicons outline (app `@expo/vector-icons`), the same outline shapes as inline SVG at 1.6–1.8 stroke on the web; 20 in rows/buttons, 22 in headers, 22 on tiles. Specialty glyphs (app Ionicons name / web: same shape): hair `cut-outline`, barber `man-outline`, nails `hand-left-outline`, brows_lashes `eye-outline`, cosmetology `flower-outline`, massage `body-outline`, makeup `color-palette-outline`. No emoji, no stock or AI imagery.

---

## 3. Components

Each component: anatomy, sizes, states, accessibility, motion. Names are the component names to create (app `apps/mobile/src/components/ui/`, web `apps/web/src/components/ui/`) unless an existing one is named.

### 3.1 `ServiceTiles` — «Что сделаем?»

- **Data:** specialties (`public.specialties`: hair, barber, nails, brows_lashes, cosmetology, massage, makeup; `other` never gets a tile) that have at least one bookable salon for the client's audience (package S, `GET /api/public/specialties`). Order by `sort`.
- **Layout:** grid of 4 equal columns, gap 8; wraps to a second row when there are 5–7 tiles. Tile: surface, radius 12, min-height 84, padding 12/6/10, icon 22 centred over the label (`caption` weight 500, centred, up to 2 lines).
- **Labels** (client words, not master titles; new keys `discovery.specialty.<slug>` app / `home.specialty.<slug>` web):

| slug | ru | ky | en |
| --- | --- | --- | --- |
| hair | Волосы | Чач | Hair |
| barber | Барбершоп | Барбершоп | Barbershop |
| nails | Ногти | Тырмак | Nails |
| brows_lashes | Брови и ресницы | Каш жана кирпик | Brows & lashes |
| cosmetology | Уход за лицом | Бетке кам көрүү | Facial care |
| massage | Массаж | Массаж | Massage |
| makeup | Макияж | Макияж | Makeup |

- **States:** default (surface, ink icon and label); pressed (scale 0.95); selected (ink fill, on-ink icon and label); disabled — not used (empty specialties are not shown). Zero or one tile selected; tapping the selected tile clears it (all salons).
- **Loading:** 4 tile skeletons. **Error** of the specialties read: tiles hidden, the rest of home works (tiles are a filter, not content).
- **A11y:** each tile is a toggle button (`aria-pressed` / `accessibilityRole="button"` + `accessibilityState.selected`), label = the tile text; the group is labelled «Что сделаем?».
- **Motion:** press 0.95 (§6); selection colour 160 ms; app selection haptic.

### 3.2 `DaySwitch` — Сегодня / Завтра / Другой день

- **Anatomy:** segmented control, full width on phones (desktop: full width of the left column), outer height 44, surface fill with a 1 px inset hairline, radius 12, padding 3; three equal segments radius 9. Selected segment: canvas fill + 1 px hairline-strong ring, ink text (`callout` 500); others ink2.
- **Copy:** «Сегодня / Завтра / Другой день» · ky «Бүгүн / Эртең / Башка күн» · en «Today / Tomorrow / Another day». After a date is picked via «Другой день», the third segment shows that date: «Пт, 11 дек.» / «Жм, 11-дек.» / «Fri, 11 Dec» (existing short-date helper).
- **«Другой день»** opens a sheet «Выберите день» / «Күндү тандаңыз» / «Choose a day» with the next 14 days as day chips (§3.6 without counts), today and tomorrow included; tap selects and closes.
- **Days** are Asia/Bishkek dates; «Сегодня» = today in Asia/Bishkek, not the device zone.
- **A11y:** `radiogroup` labelled «День» with three radios; the third radio's label includes the chosen date.
- **Motion:** selection colour 160 ms, no sliding pill (tab switches do not animate); app selection haptic.

### 3.3 `SalonRow` and `AvailabilityStrip`

**SalonRow** (home lists, search results, «Рядом со мной»):

```text
┌──────────────────────────────────────────────┐
│ [48]  Айгерим Бьюти                    14:00 │  name bodyStrong (2 lines max) · time headline tabular
│       ★ 4,8 · ул. Ленина, 205 · Акция сегодня│  meta caption ink2 · «сегодня» label now-text
│                                              │
│ ▮▮_▮▮_▮▮▮▮__▮▮▮_▮__▮▮__▮▮▮▮                    │  strip (only when there is free time that day)
│ 9      12       15       18       21         │  axis micro ink3
└──────────────────────────────────────────────┘
```

- Container: surface, radius 12, padding 12, whole row is one link (no inner button). Grid `48px 1fr auto`, gap 12, items centred.
- Thumb 48 (§2.5). Name `bodyStrong`, 2 lines. Meta line (`caption`, ink2, wraps): rating «★ 4,8» (star and number in ink) or «Новый салон» (ink2) · short address of the branch the time belongs to (one line, ellipsis) · «Акция» in promo when the salon has an active promotion. With several branches the address is the branch with the nearest time; no «2 филиала» on the row.
- **Nearest block** (right, min-width 64, right-aligned): time `headline` tabular ink; under it `label`: «сегодня» (now-text) / «завтра» / «пт, 11 дек.» (ink3). Nothing within 14 days: the block is replaced by caption ink3 «Нет мест на 2 недели» / «2 жумага орун жок» / «Fully booked for 2 weeks» (wraps, max 2 lines, 96 px).
- **Strip:** the small `AvailabilityStrip` of that branch for the selected day, 12 below the header grid. Shown only in the «Свободно …» section.
- **States:** pressed (scale 0.98, 100 ms); loading skeleton (same grid: 48 square, two lines, right block 48 × 32, a 10 px strip line); availability still loading or failed → the row renders without the nearest block and strip (no spinner per row, no error per row).
- **A11y:** one link; label = «{name}, {rating or Новый салон}, {address}, {Акция?}, ближайшее время {сегодня 14:00}, {strip text alternative}». The strip and the nearest block are hidden from screen readers (their content is in the label). Web: visually hidden `<span>` inside the link.

**AvailabilityStrip** (row, salon panel, time step):

- **Window:** the branch's working hours that day (package S `window`, whole hours), default 09:00–21:00; cell = 30 min; 8 cells at least, 48 for a branch open round the clock.
- **Small** (rows): bar height 10, gap 2, cell radius 2. **Big** (salon panel, time step): height 28, gap 3, radius 4.
- **Cells:** free = full height, `--free`. Busy (and past) = a centred line 4 px (small) / 6 px (big) high in `--busy`. The height difference is the non-colour cue: free reads as tall bars, busy as a baseline.
- **Now tick:** today only, when now is inside the window: 2 px wide, extends 3 px above and below the bar, radius 1, `--now`, positioned at (now − window start) / window length.
- **Axis** (`micro`, ink3, tabular): the window start and every full third hour after it, and the window end («9 12 15 18 21»); a third hour that would touch the end label is left out. Hidden on rows narrower than 280 px.
- **Text alternative** (shared helper `formatFreeRanges`, package S): consecutive free cells merge into ranges; «Свободно 14:00–16:00, 17:00–19:00» / «Бош: 14:00–16:00, 17:00–19:00» / «Free 14:00–16:00, 17:00–19:00»; more than 3 ranges → the first 3 + «и ещё 2» / «жана дагы 2» / «and 2 more»; none → «Свободного времени нет» / «Бош убакыт жок» / «No free time». The range end is the end of the last free cell (it describes when appointments can *start*). On the salon page this text is **visible** under the big strip; elsewhere it is the accessibility label.
- **Motion:** fill on first appearance (§6), colour cross-fade on refresh, no replay.

### 3.4 `SearchDock` (phones: app Home, website below 900 px)

- Fixed at the bottom: app above the floating tab bar (bottom = `layout.tabBarClearance` − 8, the list gets matching bottom padding); web `position: sticky; bottom: 0` with `env(safe-area-inset-bottom)`. Canvas fill, 1 px hairline top, padding 10/16.
- Content: a field-shaped button (flex 1, height 48, surface, inset hairline, radius 12, search icon 20 + placeholder «Салон, услуга или адрес» / «Салон, кызмат же дарек» / «Salon, service or address» in ink3) and a 48 × 48 icon button «Салоны на карте» / «Картадагы салондор» / «Salons on the map» (map icon).
- Tap on the field opens the **search sheet** (full height): the input at the top with autofocus, «Отмена» / «Жокко чыгаруу» / «Cancel» text button on the right; under it the last 5 searches (stored on the device) and the service tiles; typing runs the existing catalogue search (debounce 250 ms) and lists `SalonRow`s without strips; Enter / «Найти» applies the query to the home list and closes the sheet. Home then shows «По запросу «стрижка»» / «“стрижка” боюнча» / «Results for “стрижка”» with a clear «×» (44) instead of the section titles.
- Desktop (≥ 900 px): no dock; the same field sits inline in the left column under the day switch.
- **A11y:** the field-button is labelled «Поиск: салон, услуга или адрес»; the sheet is a modal dialog with focus trapped; «Отмена» returns focus to the dock.
- **Motion:** the sheet slides up (§6); the dock never hides or animates on scroll.

### 3.5 `ServicePicker` rows and `SummaryBar` (salon page)

**Service row** (one per service of the selected branch, grouped by specialty):

```text
┌──────────────────────────────────────────────┐
│ Женская стрижка                600–900 сом  [✓]│  name bodyMedium (2 lines) · price bodyStrong tabular
│ 1 ч                                          │  duration caption ink3
└──────────────────────────────────────────────┘
```

- Surface, radius 12, padding 10/12, gap 6 between rows; grid `1fr auto 44px`, gap 10. Group label above each group: `caption` ink3, 16 top / 6 bottom («Волосы», the §3.1 labels; services without a specialty under «Другое» / «Башка» / «Other», last).
- Toggle visual: 40 × 40, radius 10, inset hairline strong, «+» 20 ink. **Selected:** row gets a 1.5 px inset ink ring; the toggle fills with ink and shows ✓ in on-ink.
- **Not combinable** with the current choice (no master at this branch does all of them — the existing `bookingSelection` rules on both platforms): row at 50 % opacity, toggle hidden, caption «Нельзя совместить с выбранным» / «Тандалган менен айкалышпайт» / «Can't be combined with your choice». Not tappable.
- Price and duration use the existing formatters («600–900 сом», «от 2 500 сом», «1 ч 30 мин»).
- **A11y:** the whole row is a `checkbox` (`aria-checked` / `accessibilityState.checked`), label «{name}, {duration}, {price}»; disabled rows expose `disabled` and the caption.
- **Motion:** press 0.98; toggle «+» → «✓» cross-fade 120 ms with a scale pop 0.8 → 1 (spring, §6); app selection haptic.

**SummaryBar** (salon page; the same component in the flow, §3.7):

- Fixed bottom bar, appears when the first service is ticked, leaves when the last is unticked. Surface, 1 px hairline top, padding 10/16 + safe area; row with gap 12.
- Left (flex 1): `bodyStrong` tabular «1 услуга · 600–900 сом» (plural: «2 услуги», «5 услуг»; ky «2 кызмат»; en «2 services»; prices summed as from–to with the existing summary formatter); under it `caption` ink2 the service names joined by «, », one line, ellipsis.
- Right: ink button «Выбрать время» / «Убакыт тандоо» / «Choose a time», height 48, padding 0/18, never wraps; the left text shrinks first.
- Desktop (≥ 900 px): the bar becomes the sticky side card (360 px column): the 16:9 cover (if any), «Выбрано: 1 услуга» / «Тандалды: 1 кызмат» / «Selected: 1 service», the names and price, the button full width. With nothing selected the card shows «Выберите услуги слева» / «Сол жактан кызматтарды тандаңыз» / «Pick services on the left» and no button.
- **A11y:** a `region` labelled «Выбранные услуги»; the count/price line is a polite live region.
- **Motion:** sheet slide-up on appear, slide-down 180 ms on leave; text swap cross-fade 180 ms.

### 3.6 Time step parts: `ChoiceChips`, `DayRibbon`, strip, `SlotGrid`

**ChoiceChips** (under the header): wrap row, gap 6. Chip: height 36 (44 hit), radius 8, surface + inset hairline, `caption` with the first part in 600: «**Женская стрижка** 1 ч» (two services: «**2 услуги** 1 ч 40 мин»), «Любой мастер ▾» or «Гульнара Ташиева ▾», «Центр ▾» (only with ≥ 2 branches). Services chip → back to the salon page with the selection kept. Master chip → master sheet. Branch chip → branch sheet. Labels: «Любой мастер» / «Каалаган чебер» / «Any master».

- **Master sheet** «Мастер» / «Чебер» / «Master»: first row «Любой мастер» with «Покажем всё свободное время» / «Бардык бош убакытты көрсөтөбүз» / «We'll show every free time»; then the masters who do every chosen service at the branch (existing step-3 hooks/rules): avatar 40, name, rating. Selected = ink ✓ on the right. Tap selects, the sheet closes after 180 ms, days and slots reload.
- **Branch sheet** «Филиал» / «Филиал» / «Branch»: branches where every chosen service exists (same service group = same `name_ru`, the rule A1/W2 already use for «в 2 филиалах»), name + short address + ✓. Switching maps the chosen services to that branch's copies; a master who does not work there resets to «Любой мастер».

**DayRibbon** (14 days from today, package S `GET /api/public/availability/days`):

- Horizontal scroll, gap 6, bleeds to the screen edges on phones (padding 16). Above it a `caption` ink3 with the month(s) in view: «Декабрь» or «Декабрь – январь» (no month inside the chips).
- Chip 56 × 72, radius 12, surface: weekday `label` ink2 («Ср»), number 19/600 tabular ink, count bar 26 × 4 radius 2 (track `--busy`, fill `--free`, width = min(count / 12, 1)).
- **States:** selected = ink fill, weekday on-ink at 70 %, number on-ink, bar track on-ink at 30 % and fill on-ink. Day off or fully booked = transparent with inset hairline, number ink3 with a line through, no bar, not selectable. Counts loading = bars as skeleton; counts failed = no bars, days still selectable (counts are an enhancement, not a gate).
- The selected day's count is replaced by the live slot count once its slots load (so the ribbon never contradicts the grid).
- Opens on the day carried from home/salon page if it has free time, else the first day with count > 0; scrolled so the selected chip is in view (instant on open).
- **A11y:** `radiogroup` «День»; labels «Ср, 9 декабря, 12 свободных окон» / «Вс, 13 декабря, выходной» / «Чт, 10 декабря, нет свободного времени»; unavailable days `disabled`.

**Day heading and strip:** `headline` «Среда, 9 декабря» / «Шаршемби, 9-декабрь» / «Wednesday, 9 December», right-aligned `caption` ink3 count «12 окон» (окно / окна / окон; ky «12 бош орун»; en «12 free times» / «1 free time»). No strip under it since 22.12.2026 (audit U22): the client has just seen it on the home row and the salon page, and the ribbon already shows how free each day is.

**SlotGrid** (existing primitives `SlotGrid` on both, restyled):

- Groups «Утро / День / Вечер» (ky «Эртең менен / Күндүз / Кечинде», en «Morning / Afternoon / Evening»; boundaries 12:00 and 17:00 in the business zone, as today), only non-empty groups. Each group is a row: label column 86 px (`caption` 500 ink3, padding-top 12) + grid of 3 columns (phone) / 6 columns (≥ 700 px), gap 6; groups separated by a hairline, 10 vertical padding.
- Slot: height 44, radius 8, free-soft fill, free text `bodyStrong` tabular. **Selected:** ink fill, on-ink text. Pressed: scale 0.95.
- **«Любой мастер»: one button per time** (since 24 Dec 2026 the free master with the least booked time that day, `get_free_slots_any_master_v1`). The assigned master shows in the summary bar, not in the cell.
- More masters/times on the next page: «Показать ещё» / «Дагы көрсөтүү» / «Show more» outline button under the grid (existing `hasMore`/`loadMore`).
- **A11y:** one `radiogroup` per day labelled with the day; slot label «14:00» (any master: «14:00, мастер Гульнара Ташиева»).

### 3.7 `SummaryBar` in the flow

- Time step: appears when a slot is chosen. Row 1: `time` «9 дек. • 14:00–15:00» left, `caption` ink2 price right («600–900 сом»). Row 2: `caption` ink2 «Женская стрижка · Гульнара Ташиева» (any master: the assigned master). Below: ink button «Дальше» / «Улантуу» / «Next», full width, 48.
- Review step: no summary line; the ink button «Записаться» / «Жазылуу» / «Book» full width (the review card above is the summary).
- Desktop: the bar stays sticky at the bottom of the 760 px flow column (same component, radius 12 instead of the 16 top-only radius).
- Same a11y and motion as §3.5.

### 3.8 `SalonCover` / `SalonThumb` and the no-photo salon

- `SalonThumb` (new on both; wraps the existing `SalonCover` and `SalonLogo`): props `size` 48 | 72, `coverUrl`, `logoUrl`, `name`. Draws the cover (centre crop, fade-in 180 ms over the monogram), else the logo (contain on a surface square with 6 px padding), else the **monogram**.
- **Monogram:** the first letter of the salon name after stripping quotes and the words «салон», «красоты», «барбершоп», «студия» («Барбершоп «Тамерлан»» → «Т»), uppercase, `title` weight 600 at 20 (48) / 28 (72), on the monogram fill of §2.1. Never two letters, never a saturated colour, never an empty box.
- A load error falls back to the next source without a jump (the box is sized before the image loads).
- 16:9 `SalonCover` stays for the desktop side column of the salon page and the map card only; with no cover nothing is drawn there.
- **A11y:** decorative next to the salon name (`alt=""` / `accessible={false}`); the salon page's 72 thumb with a cover opens the photo full-screen on tap and is labelled «Фото салона» / «Салондун сүрөтү» / «Salon photo».

### 3.9 Supporting primitives

- **`Sheet`** (new app primitive `ui/Sheet.tsx` on `Modal` + Reanimated; web: the existing `Dialog` gets a `variant="sheet"` below 900 px, a centred dialog above): title `headline`, optional «×» (44), content scrolls, scrim `--surface-overlay`, drag-to-dismiss on the app (velocity > 800 or 30 % of height), Escape/scrim tap on the web; focus trapped and returned.
- **Button:** primary = ink (one per screen); outline = surface + inset hairline strong, ink text; ghost = ink text, no ring; danger text = `tone.danger.fg`. Height 48 (sheets and bars), 44 minimum elsewhere, radius 12, `button` type. Loading keeps label and width with a spinner in front.
- **EmptyState:** icon 24 in a 48 raised circle, `headline` title, one `body` ink2 line, one action (ink primary when it is the only action on the screen, else outline).
- **ErrorState:** «Не удалось загрузить» + «Проверьте интернет и попробуйте снова.» + «Повторить» (existing keys); in place of the failed block, the rest of the screen stays usable.
- **Skeleton:** raised fill blocks in the final shape; pulse 1.2 s opacity 0.6 ↔ 1 (still with reduced motion).
- **Status pill:** existing tones and copy (В ожидании / Подтверждено / Выполнено / Отменено / Не пришёл), radius 8 (not full).

---

## 4. The booking order and the routes

### 4.1 Order

```text
Home ──tile/day──► Salon page ──✓ services──► Время ──slot──► Проверка ──Записаться──► Вы записаны ──► Запись
                   (branch, master filter)    (master chip, branch chip, day, slot)
```

- **Services are chosen on the salon page** (multi-select rows + summary bar). There is no «Услуга» step in the flow any more.
- **Branch:** on the salon page (branch switch when ≥ 2 branches, §5.2), changeable in «Время» via the branch chip.
- **Master:** «Любой мастер» by default; chosen via the master chip in «Время», or preset from a master card on the salon page (which also filters the services to that master's), from «Лучшие мастера», or by rebook.
- **Время → Проверка → «Вы записаны»** as built in A2/W3 (the review step is the confirmation; no dialog; success screen; the exit dialog «Выйти из записи?» on «×» when something is chosen).
- Progress line: 3 steps — Услуги (the salon page, done when the client enters the flow) → Время → Проверка. «Время» shows 2/3, «Проверка» 3/3; a11y «Шаг 2 из 3: Время».

### 4.2 Website routes

| Route | C behaviour |
| --- | --- |
| `/` | Home. Query: `?s=<specialty>` (tile), `?d=today\|tomorrow\|YYYY-MM-DD` (day), `?q=` (search), existing audience param. Rows link to `/b/<slug>?branch=<id>&s=<specialty>&d=<day>`. |
| `/b/[slug]` | Salon page with the service picker. Reads `branch`, `s` (scrolls to and opens that specialty group first), `d` (panel day), `staff` (master filter chip), `service` (repeatable: preticked, e.g. back from «Время»). «Выбрать время» → `/b/[slug]/booking?branch=…&service=…&service=…[&staff=…][&day=…]`. |
| `/b/[slug]/booking` | The flow. **With ≥ 1 `service`:** opens at «Время» (existing `step` handling; `step=4` and old `step=5` both land on «Время»). **Without `service`** (old links, promotions «Записаться», bookmarks): `router.replace` to `/b/[slug]` with the same `branch`/`staff` and `#services`. `rebook=1` (existing) opens «Время» with services, master, branch and the nearest free day. The branch and master steps and the «Услуга» step are removed from the flow. |
| `/b/[slug]/promotions` | Primary action «Выбрать услуги» → `/b/[slug]#services`. |
| `/booking/[id]?created=1` | «Вы записаны» then details (unchanged mechanics). |

### 4.3 App routes (`apps/mobile/src/navigation/types.ts`)

| Route | C behaviour |
| --- | --- |
| `Home` | Home with tiles, day switch, rows, dock. In-memory state: specialty, day, query. |
| `Business` | Params gain `branch?`, `specialty?`, `day?`, `staff?`, `service?: string[]`. The salon page with the service picker and the summary bar. «Выбрать время» navigates to `Booking` with `{ slug, branch, service, staff?, day? }`. |
| `Booking` | The flow entry (existing params `branch`, `staff`, `service`, `rebook`, + `day`). **With services:** replaces itself with `BookingStep5Time` («Время»). **Without services:** `replace` with `Business` (same slug, branch, staff). |
| `BookingStep1Branch`, `BookingStep2Service`, `BookingStep3Staff` | No longer reachable from client entry points; their selection logic moves into the master/branch sheets of «Время». Removed in the M clean-up package after a grep for other users. |
| `BookingStep5Time` | «Время» per §5.3 (chips, sheets, ribbon, strip, grid, summary bar). Route name kept to avoid churn. |
| `BookingStep6Confirm` | «Проверка». «Изменить»: Когда → `BookingStep5Time`; Услуга → `Business` with the services preticked; Мастер → `BookingStep5Time` with the master sheet open; Где → `BookingStep5Time` with the branch sheet open. |
| `BookingDone`, `BookingDetails` | Unchanged mechanics, C styling. |

### 4.4 Entry points

| Entry | Lands on | Preselected |
| --- | --- | --- |
| Home row (with or without a tile) | Salon page | branch of the row's nearest time, specialty group first, day |
| Home → search result | Salon page | branch of the result |
| Salon page master card | Salon page itself: master filter chip «Мастер: Гульнара Ташиева ×» over the services | master (then «Время» with that master) |
| «Лучшие мастера» «Записаться» | Salon page | branch + master filter |
| Map card «Записаться» | Salon page | branch |
| Promotions «Выбрать услуги» | Salon page `#services` | — |
| «Записаться снова» / «Повторить» (cabinet, booking details) | «Время» | branch, services, master (if still bookable online), nearest free day — existing rebook rules |
| Deep link `/b/<slug>/booking?service=…` | «Время» | as given |
| Deep link without services | Salon page | branch/master as given |

«Любой мастер» is the default whenever no master was preset; the time step shows one button per time and assigns the least booked free master, named in the summary bar and on «Проверка».

---

## 5. Screens

Copy is ru / ky / en; existing strings are kept unless a new text is given. New keys go to the namespaces of the package that owns the screen (plan).

### 5.1 Home

**Phone (top to bottom):**

1. Top bar 56: wordmark (left); right: the language (a globe and the current language by its own name, e.g. «Кыргызча»; it opens the list «Кыргызча / Русский / English»; site and app, signed in and out, since 2026-12-15) and «Войти» ghost button when signed out (signed in: no account entry — it is in the tab bar / header menu). On the site the language is in the header on every page and at every width, never inside the burger; in the app it is also on the sign-in screen and is the first row of Profile. No flags, no KG / RU / EN codes.
2. Signed-in extras, only when present, as one compact row each above the question: the live queue ticket and the next visit «Ваша запись: ср, 9 дек. • 14:00 · Айгерим Бьюти ›» (existing data and components, restyled as a surface row).
3. `display` «Что сделаем?» / «Эмне кылабыз?» / «What would you like?», 12 top. On its right, the audience control as a small ghost dropdown «Женщинам ▾» / «Аялдарга ▾» / «For women ▾» (36 visual, 44 hit) opening a sheet with «Женщинам / Мужчинам / Всем» (existing audience values and the first-visit question stay). With a side chosen the row sits on the audience tint (radius 12; 8 wider on each side, 6 above and below, painted behind and out of the layout) and the dropdown becomes a surface pill with the audience edge; not chosen or «Всем» stays a ghost on the canvas.
4. `ServiceTiles` (§3.1), 14 top.
5. `DaySwitch` (§3.2), 12 top.
6. Section «Свободно сегодня» / «Бүгүн бош убакыт бар» / «Free today» (tomorrow: «Свободно завтра» / «Эртең бош убакыт бар» / «Free tomorrow»; another day: «Свободно {date}» / «{date} бош убакыт бар» / «Free on {date}») — salons with a free start on that day, sorted by the nearest start, rows with strips. No count next to the title.
7. Section «Позже» / «Кийинчерээк» / «Later» — the other salons, sorted by their nearest start (salons with nothing in 14 days last), rows without strips.
8. After the lists, one group of rows: «Рядом со мной», «Лучшие мастера», «Вы недавно смотрели» (when there are any) — existing entries restyled; then the business line «Вы владелец салона? **Подключить Kelchi**» (existing copy, ink2 with an ink 600 link).
9. Footer (web only), then the `SearchDock` (§3.4).

**Desktop (≥ 900 px):** two columns, gap 40. Left 360 px, sticky top 16: question + audience, tiles (4 per row), day switch, the inline search field. Right: the sections, rows in 2 columns (≥ 1100 px) or 1.

**Sorting and data:** the catalogue (existing `GET /api/mobile/businesses` / web home query, now with `specialty`) gives the salons; package S `GET /api/public/availability` gives nearest time, strip and promo flag for the loaded page (≤ 20). Sections are computed on the client from those. A salon whose availability failed goes to «Позже» without a time.

**States:**

- Loading: tiles skeleton, switch, 4 row skeletons.
- Empty for a tile: «Пока нет салонов с этой услугой» / «Азырынча бул кызматы бар салон жок» / «No salons offer this yet» + «Показать все салоны» / «Бардык салондорду көрсөтүү» / «Show all salons» (clears the tile). (Tiles only show specialties with salons, so this appears with the audience filter or search.)
- Everything booked on the chosen day (first section empty): the section title stays with one line «На этот день всё занято» / «Бул күнгө бош орун калган жок» / «Everything is booked that day» and the text action «Смотреть завтра» / «Эртеңкисин көрүү» / «See tomorrow» (on «Сегодня») — the «Позже» list follows.
- Search with no result: «Ничего не нашли» + «Попробуйте другое слово или уберите фильтр.» + «Сбросить» (existing keys).
- Error of the catalogue: `ErrorState` in place of the lists; tiles, switch and dock stay.
- Offline (app): existing `OfflineBanner` under the top bar.

### 5.2 Salon page

**Phone:**

1. Header: app native header with back and the salon name (fades in when the identity scrolls away, 160 ms); web site header.
2. Identity (no card): `SalonThumb` 72 + `title` name (2 lines) + meta line (`caption` ink2): «★ 4,8 · 37 отзывов» (or «Новый салон») · opening state from package S: «Открыто до 20:00» / «20:00гө чейин ачык» / «Open until 20:00»; «Закрыто · откроется в 9:00» / «Жабык · 9:00дө ачылат» / «Closed · opens at 9:00»; «Сегодня выходной» / «Бүгүн дем алыш» / «Closed today».
3. Branch switch (only ≥ 2 branches): `DaySwitch`-style segmented control with branch names (2–3 branches) or a chip row (4+), the short address of the selected branch under it (`caption` ink2). Default: `branch` param → nearest by location if the client allowed it → the first branch by name.
4. **Availability panel** (surface, radius 12, padding 12): header line «**Сегодня** · свободное время» / «**Бүгүн** · бош убакыт» / «**Today** · free time» (or the day carried from home), right `caption` ink3 «все мастера» / «бардык чеберлер» / «all masters» → after services are ticked «для выбранных услуг» / «тандалган кызматтарга» / «for your services» (the panel re-requests S with those services). Big strip with axis, then the visible text alternative (`body` ink). No free time that day: «Сегодня мест нет · ближайшее: завтра 10:00» / «Бүгүн орун жок · жакынкысы: эртең 10:00» / «No free time today · nearest: tomorrow 10:00». Under the panel, while nothing is ticked: `caption` ink3 «Выберите услуги — покажем точное время» / «Кызматтарды тандаңыз — так убакытты көрсөтөбүз» / «Pick services to see exact times».
5. Promotion line (if any): tag icon + the first promotion's benefit in promo, `callout`; tap → promotions page; «Все акции» text action when more than one.
6. Anchor tabs (sticky under the header, canvas fill, hairline bottom): «Услуги / Мастера / Филиалы» (+ «О салоне» / «Салон жөнүндө» / «About» when there is a description). Active tab: ink text + 2 px ink underline. Tap scrolls (instant with reduced motion, else smooth 240 ms); scrolling updates the active tab.
7. Services (§3.5) of the selected branch and audience, grouped by specialty; with `s` the group of that specialty comes first and is scrolled to. Master filter chip (when a master was preset): «Мастер: Гульнара Ташиева» with «×» «Убрать мастера» / «Чеберди алып салуу» / «Remove master» — only that master's services are listed.
8. Masters: horizontal row of cards 150 wide (surface, radius 12, padding 12): avatar 40, name (2 lines), rating or nothing. Tap → sets the master filter chip and scrolls to services.
9. Branches: rows (surface, radius 12) name `bodyStrong` + short address `caption`, the working hours by weekday in as few lines as the week has different days (today's line in ink) and the closed dates of the next two weeks (25.12.2026), then «Маршрут» and «Позвонить» icon buttons 44 (existing links and labels).
10. About (if a description): text, 4 lines + «Ещё».
11. `SummaryBar` (§3.5).

**Desktop:** content column + 360 px sticky side column (cover 16:9 if any, then the summary card).

**States:** loading = identity skeleton + panel skeleton + 4 service rows; error = `ErrorState`; not found / not ready = existing `BusinessPageState` / `BusinessNotReady` copy; availability failed = the panel shows «Не удалось загрузить свободное время» / «Бош убакыт жүктөлгөн жок» / «Couldn't load free time» with «Повторить», services still work.

### 5.3 Booking flow — «Время»

1. Header: back (to the salon page, selection kept), title «Время» / «Убакыт» / «Time», «×» (exit dialog when something is chosen). Ribbon progress 2/3 under it; context line «Айгерим Бьюти · Центр» (`caption` ink2).
2. `ChoiceChips` (§3.6).
3. `DayRibbon` with the month caption.
4. Day heading + count, big strip + text alternative.
5. `SlotGrid` groups.
6. `SummaryBar` once a slot is chosen.

**States:** slots loading = strip skeleton + 8 slot skeletons; slots error = `ErrorState` in place of the grid, ribbon and chips usable; empty day = «На этот день мест нет» + text action «Ближайшее: чт, 10 декабря» (first ribbon day with count > 0); nothing in 14 days = «На 2 недели вперёд мест нет» / «2 жума алдыга орун жок» / «No free time in the next 2 weeks» + outline «Выбрать другого мастера» / «Башка чебер тандоо» / «Choose another master» (when a master is chosen) or «Позвонить в салон» / «Салонго чалуу» / «Call the salon» (when the salon has a phone). The existing notices (the client's own bookings that day, a master working at another branch) stay under the chips as `caption` rows.

### 5.4 Booking flow — «Проверка»

As built in A2/W3 (one card Когда / Услуга / Мастер / Где with «Изменить», «Стоимость», «Оплата в салоне после визита», promotions, the sign-in note for guests), restyled: surface card radius 12, «Когда» value in `time`, «Изменить» ink 600 text actions (44 hit), the ink «Записаться» in the bar. «Изменить» targets per §4.3. Guest/auth modals on the web unchanged. A failed create keeps the client here with a danger banner above the bar.

### 5.5 «Вы записаны»

Centred column: `SuccessCheck` with the ribbon ring (unchanged motion), `display` «Вы записаны», the visit in `time` «Ср, 9 декабря • 14:00–15:00», `caption` ink2 «Айгерим Бьюти · Гульнара Ташиева», the status pill; pending line «Салон подтвердит запись — мы сообщим.»; ink «Открыть запись», ghost «На главную». Web: the same block on `/booking/[id]?created=1`.

### 5.6 Booking details («Запись»)

As built in A3/W4a with C tokens: status pill; date in `display`; time in `time` tabular; services `bodyMedium` (2 lines); «60 мин · 600–900 сом» ink2. Quick-action tiles «Маршрут / Позвонить / WhatsApp» 64 high on `raised`, radius 12, ink icons. Status track (ink for done steps, hairline for open). Details rows. Manage: outline «Перенести запись», danger text «Отменить запись». Completed: ink «Оставить отзыв», outline «Записаться снова» (→ «Время», §4.4). The reschedule sheet uses `DayRibbon` (with counts from package S for the booking's services and master) and the C `SlotGrid`.

### 5.7 «Мои записи»

As built in A3/W4b with C tokens: next-visit card (surface; date block day `display` + month genitive; time `headline` tabular; service; salon); `DaySwitch`-style segmented «Предстоящие | Прошедшие» (counts only when > 0); rows with the 48 date block on `raised`; pills only when they say something; «Повторить» → «Время». Empty upcoming: existing copy («Записей пока нет» / «Выберите салон — ближайший визит появится здесь.» / «Выбрать салон» → Home). Skeleton and per-block errors as built.

### 5.8 Map

Existing map screens with C tokens. The branch card: 2.4 : 1 cover (if any), `SalonThumb` 48 + name + rating, short address, and the **nearest block** of §3.3 for that branch (package S, today). Actions: outline «Записаться» → salon page with the branch; ghost «Маршрут». List view rows = `SalonRow` without strips. Map pins stay ink with a violet dot when the branch has free time today (pin a11y label includes «есть свободное время сегодня»).

### 5.9 «Лучшие мастера»

Existing list with C tokens: rows (avatar 40, name, salon, «★ 4,8», place number tabular ink3), outline «Записаться» per row (one primary rule) → salon page with the branch and master filter. Empty and loading states as built.

### 5.10 Promotions

Header «Акции», salon name + rating line. Cards: surface radius 12; 40 promo-soft square with a promo tag icon; title `headline`; benefit in promo `callout`; conditions ink2; period «до 31 декабря» ink3. Bottom bar: ink «Выбрать услуги» / «Кызматтарды тандоо» / «Choose services» → salon page services. Empty: existing «Сейчас акций нет» + the same button.

### 5.11 Sign-in (and Verify, WhatsApp, auth pages)

As built in A4/W5 with C tokens: canvas, Kelchi wordmark, `title` «Вход в Kelchi», ink2 subtitle; methods as 52-high **outline** buttons (surface + hairline-strong ring, ink label, brand icon colours only on icons; Apple's own button on iOS); no ink primary on this screen except «Подтвердить» on Verify; legal line ink3 with ink links; errors as the danger banner.

### 5.12 404, error, not found

Web `not-found.tsx`: centred 400 px column on canvas, 48 raised circle with a compass icon, `title` «Такой страницы нет» / «Мындай бет жок» / «This page doesn't exist», `body` ink2 «Возможно, ссылка устарела.» / «Шилтеме эскирип калышы мүмкүн.» / «The link may be out of date.», ink «На главную», outline «Мои записи». Route error screen: the same shape with `ErrorState` copy and «Повторить». App: salon not found / booking not found keep their existing copy in this shape.

### 5.13 Loading, empty and error — the shared rules

- Every list: skeleton in the final shape → content (cross-fade 180 ms) → `EmptyState` (what it means + one next action) or `ErrorState` (retry). A failure is never shown as empty; «Загрузка…» text is never a loading state.
- Availability is an enhancement: when package S fails or is slow, rows and panels render without times and strips; nothing blocks booking.
- Offline (app): `OfflineBanner` under the header; cached content stays visible.

---

## 6. Motion

Web: CSS transitions/keyframes on the `--motion-*` variables (so `prefers-reduced-motion` already collapses them). App: Reanimated 4 (`motion.ts`, `motionPresets.ts`), `expo-haptics` through `src/lib/haptics.ts`.

| What | Spec | Reduced motion |
| --- | --- | --- |
| **Press — rows, cards, buttons** | scale 0.98 (buttons 0.97); press-in 100 ms `cubic-bezier(0.23,1,0.32,1)`; release spring back (app `withSpring({ duration: 220, dampingRatio: 0.7 })`, web 220 ms `cubic-bezier(0.34,1.4,0.64,1)`) | no scale; opacity 0.85 while pressed |
| **Press — small targets** (tiles, slots, day chips, +/✓) | scale 0.95, same timings | opacity only |
| **Select** (tile, segment, day, slot, chip, row ring) | colour/border/background 160 ms ease-out; app `Haptics.selectionAsync()` | colour 160 ms kept; haptic kept |
| **+ → ✓** | icon cross-fade 120 ms, ✓ scale 0.8 → 1 spring `{ duration: 240, dampingRatio: 0.6 }` | cross-fade only |
| **Strip fill** (first appearance) | each free/busy cell `scaleX 0 → 1` from the left, 320 ms `cubic-bezier(0.2,0.8,0.2,1)`, stagger 10 ms per cell (total ≤ 600 ms); the now tick fades in 160 ms after the last cell. Only on the first render of rows in the first viewport (≤ 6 rows), on the salon panel and on a newly selected day in «Время». Data refresh: cell colours cross-fade 160 ms, no replay. | cells appear filled; whole strip fades in 120 ms; tick shown at once |
| **Day count bars** | width 0 → value, 240 ms ease-out when counts arrive | appear at value |
| **Sheet slide-up** (summary bar, master/branch/day/search sheets) | app spring `{ duration: 300, dampingRatio: 0.8 }` from `translateY: 100%`; web 240 ms `cubic-bezier(0.23,1,0.32,1)` from `translateY(100%)`; scrim fades 200 ms | opacity 0 → 1 in 120 ms, no translate |
| **Sheet / bar leave** | translate back 180 ms ease-out (never ease-in) | opacity 120 ms |
| **List enter** (first load) | opacity + translateY 8 → 0, 220 ms `cubic-bezier(0.23,1,0.32,1)`, stagger 30 ms, ≤ 6 items | opacity only, no stagger |
| **Swap** (skeleton → content, summary text, empty ↔ list) | cross-fade 180 ms | same (opacity) |
| **Progress line** | ribbon fill width 280 ms `cubic-bezier(0.77,0,0.175,1)` | final width at once |
| **Success** | ring draw 420 ms, check spring `{ duration: 400, dampingRatio: 0.7 }`, title at 200 ms; app `notificationAsync(Success)` | no draw; fade in; haptic kept |
| **Header title** (salon page, app) | fades in 160 ms when the identity scrolls out | instant |

Never animate: tab switches, segmented sliding, scrolling itself (programmatic «scroll into view» is instant on open, smooth 240 ms only after a tap), pull-to-refresh beyond the native control, text content, layout of a list on refresh. No ease-in anywhere. Nothing blocks input: a tap during any animation acts immediately.

---

## 7. Accessibility checklist

- Contrast: the pairs in §2.2, in tests on both platforms.
- No colour-only meaning: free vs busy differs in height; selected differs in fill *and* in `selected`/`checked` state; «сегодня» is a word, not only orange; day off is struck through *and* labelled.
- Targets ≥ 44 (§2.4), including chips, «×», «Изменить», the audience dropdown and the clear-search «×».
- Every row/card is one accessible element with a composed label (§3.3); strips and nearest blocks are hidden from screen readers, their text is in the label; the salon page shows the strip's text visibly.
- Roles: tiles = toggle buttons; day switch, day ribbon, slots = radio groups; service rows = checkboxes; summary bar = region with a polite live line; sheets = modal dialogs with focus trap; progress line = `progressbar` «Шаг 2 из 3: Время».
- Dynamic type: 130 % app font scale and 200 % browser zoom — rows grow, the nearest block keeps 64 px, the summary bar's left text shrinks before the button, slot labels never truncate.
- Kyrgyz: check every screen in ky; the long ones are «Эртең менен», «Каалаган чебер», «Тандалган менен айкалышпайт», «Кызматтарды тандаңыз — так убакытты көрсөтөбүз».
- Reduced motion per §6; haptics never the only feedback.
- Web focus: `:focus-visible` ink ring 2 px offset 2 px on every control; focus order = visual order; the dock is after the lists in DOM order on phones.
