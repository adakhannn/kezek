# Client design direction (app and website)

**Status:** current design direction — **direction C «Ритм»**, written 2026-12-08 by the product designer agent after the owner chose C from three prototypes (A, B, C). It **supersedes** the direction of 2026-12-07 (indigo accent, Филиал → Услуга → Мастер → Время → Проверка); that text is in git history at commit `5da70470`. **The home page is «Живые таблички» since 27 December 2026** (§5.1): the owner chose it from three drawings of the designer; the home of 8 December is in git history at `6e652b2f`.
**Audience:** the web engineer and the mobile engineer who build C in parallel, and any agent changing what a client sees.
**Prerequisites:** [UI System Foundation](../UI_SYSTEM_FOUNDATION.md), [Mobile UI guide](../mobile/UI_GUIDE.md), [CONTRIBUTING.md](../../CONTRIBUTING.md).
**Short form for agents:** `.claude/skills/kezek-client-design/SKILL.md`. Quality bar: `.claude/skills/kezek-award-design/SKILL.md` (rubric).
**Work packages:** [Client redesign plan, «Направление C»](CLIENT_REDESIGN_PLAN.md#направление-c--ритм).
**Source of claims:** the phase-1 prototypes `proto/dirC.cjs` (home, salon, time step; 375 px and 1280 px, light and dark, ru and ky), the code on `main` at `5da70470` named in each section, and the slot SQL in `supabase/migrations/20261205090000_billing_over_limit_staff_offline.sql`.

Scope: every screen a **client** sees in the app (`apps/mobile`) and on the website (`apps/web`): home, salon page, promotions, the booking flow, «Вы записаны», booking details, «Мои записи», map, «Лучшие мастера», sign-in, 404, and the loading, empty and error states of all of them. Staff, owner and admin screens are out of scope except where a shared token or the shared `Button` changes them (gate DC1 in the plan).

---

## 1. What C is

**Service first, time as the headline, actions in the thumb zone.** The client in Osh does not want to browse salons; they want «стрижку сегодня после работы». C shows *when* for every salon before anything else (the nearest free time on every plate, the day-rhythm strip on its page), lets the client say *what* in one field, and keeps the one action within reach of the thumb (the summary bar on the salon page and in the flow).

Principles:

1. **Show the nearest free time wherever it is known.** On a salon row, on the salon page, on the map card. Free time is the most valuable content in the product.
2. **The three logo colours carry meaning, and only that meaning.** The logo's dots (amber, magenta, violet) become the three things that matter on a time axis: **now** (amber/orange tick), **offer** (magenta, promotions), **free** (violet, free time). Nothing else is coloured, with two exceptions the owner chose: a quiet tint of the audience switch on the map and the salon page (17 December 2026, [AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md#оттенок-стороны-w-001)), and the home page (27 December 2026, §5.1), whose front and signs wear the colours of the mark. On the home page violet is the wall and amber is a sign; everywhere else violet still means «free» only. Buttons and selection are **ink** (near-black on light, near-white on dark). The gradient itself stays on the logo, the booking progress line and the success ring only.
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
| Home | hero line, search, audience, chips, salon cards with «Записаться» | «Живые таблички» (27.12.2026): a violet front with one search field, the amber day sign, places as plates with their nearest time |
| Salon cards | 16:9 cover on top, outline «Записаться» | home: a plate with the time as a dark button (§3.3); map: a compact row; the whole of it is the link |
| Booking order | Филиал → Услуга → Мастер → Время → Проверка | **services on the salon page** → Время (master and branch as chips) → Проверка → «Вы записаны» |
| «Любой мастер» grid (app) | one button per master per time | one button per time, as on the website |

### 1.2 Rubric scores of the C prototypes (award rubric)

Scores of 8 December 2026. The «Home» column is about the home page before «Живые таблички».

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
| audience: women (W-001) | `#f0e6cf`, edge `#85743f` | `#2b2a18`, edge `#948c5a` | `--audience-women`, `--audience-women-edge` | `audience.women.tint`, `.edge` | The audience switch of the map and the salon page only, when that side is chosen |
| audience: men (W-001) | `#d5e5dc`, edge `#4f7a66` | `#15291f`, edge `#638f79` | `--audience-men`, `--audience-men-edge` | `audience.men.tint`, `.edge` | The same |
| brand violet (27.12.2026, instead of the three-colour ribbon) | `#6d35d0` | `#a888f2` | `--brand` | `brand.violet` | Booking progress line, success ring — nothing else. The mark itself: [brand](../brand/README.md) |
| **home: front** | `#6d35d0` | `#3f1a8f` | `--facade` | `home.front` | The front of the home page with its header, nowhere else |
| home: text on the front | `#ffffff`, second `#ece3ff` | the same | `--facade-text`, `--facade-text-2` | `home.onFront`, `home.onFront2` | Heading, buttons; the line under it |
| home: buttons on the front | white 14 % over the front (the map 16 %, under a mouse 19 %) | white 14 % | in `home.module.css` | `home.veil` | Kinds, «Кому», the map; a chosen one is white with the deep violet of the sign |
| home: search field | `#ffffff`, text `#0e1014`, second `#676d7a` | `#15171c`, `#f1f3f6`, `#a6acb8` | `--field`, `--field-text`, `--field-text-2` | `home.field`, `text.primary`, `text.secondary` | The field on the front |
| home: ropes | `#6d35d0` | `#7a5bc4` | `--rope` | `home.rope` | The two lines every column of plates hangs on; decoration |
| **home: amber sign** | `#ffb547`, text `#2c1166`, deep `#3f1a8f` | the same | `--sign`, `--sign-text`, `--sign-deep` | `home.sign`, `home.onSign`, `home.signDeep` | The day sign, the client's own visit, the invitation for a business |
| home: button on the sign | `#0e1014`, white text | the same | in `home.module.css` | `home.signButton` | «Открыть запись», «Подключить бизнес»; the second button is a deep violet outline |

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
| home: white / second text on the front | 6.8 / 5.5 | 12.0 / 9.7 | 4.5 |
| home: white on a button of the front (white 14–19 % over it) | ≥ 4.6 | ≥ 7.2 | 4.5 |
| home: second text of the search field | 5.2 | 7.9 | 4.5 |
| home: text on the amber sign | 8.7 | 8.7 | 4.5 |
| home: chosen day (white on deep violet) / its edge vs the sign | 12.0 / 6.8 | 12.0 / 6.8 | 4.5 / 3.0 |
| hairline strong vs surface (outline controls) | 1.5 | 1.55 | decorative; the control's label carries the meaning |
| monogram fg on bg | ≥ 6.4 | ≥ 4.5 (existing tests) | 4.5 |

The busy cell against the surface is 1.3:1 on purpose: busy is the track, not information. Meaning never depends on it (§3.3).

### 2.3 Type

Geist on both platforms (web: the bundled variable `Geist.ttf`; app: the static 400/500/600/700 files from A0). Digits in times, prices, day numbers, counts and the strip axis use tabular figures (`font-variant-numeric: tabular-nums` / `fontVariant: ['tabular-nums']`).

| Token | Size / line | Weight | Tracking | Use |
| --- | --- | --- | --- | --- |
| `display` | 28 / 34 | 600 | −0.035em (−1.0 pt) | «Вы записаны» after booking, the date on booking details |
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

The home page has three sizes of its own: the heading 34–42 by the width of the phone (64 on desktop, 24 / 44 when the client's own visit stands above it), the time of that visit 25–30, and a time on a plate 18 / 22 semibold tabular.

Rules: at most three sizes on one card; never uppercase for Russian/Kyrgyz; names wrap to two lines, addresses truncate to one with the full text in the accessibility label; labels the client must read (status, price, day state, button text) never truncate — they wrap. App: these go into `typeScale` in `theme.ts` (replacing `display` 30/36/700 and `title` 22/28/700; adding `time`, `bodyMedium`, `button`, `label`, `micro`; `overline` and `metric` stay for staff/owner screens).

### 2.4 Spacing, density, radii, elevation

- 4-pt scale. Gutter 16 (phone), 24 (tablet), content max 1180 px on desktop.
- **Density (C is compact):** between rows/cards 8; inside a card/row 12 (service rows 10 vertical, 12 horizontal); between sections 24; header row of a section to its content 8; first-screen top bar 56.
- **Radii:** cards, rows, panels, tiles, buttons, inputs, segmented track **12**; chips, slots, day chips' count bar ends, 48 thumbs, toggle squares (**10** for the 40 px +/✓), small controls **8**; 72 thumb on the salon page 12; sheet top corners 16; people round. The home page is rounder: plates and signs **18**, the search field and the map button 14, the own visit 22. Web: `--radius-card` and `--radius-control` 0.75rem, new `--radius-chip` 0.5rem, `--radius-sheet` 1rem. App: new `radii.card = 12`, `radii.chip = 8`, `radii.sheet = 16` used by client components (`radii.lg` stays 16 for staff/owner until DC1 says otherwise).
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

### 3.1 Kinds of service and «Кому» — the filters of home

One row of buttons under the search (`HomeFront`), 44 high, radius 12, white 14 % on the front, white text; a chosen one is white with deep violet text. On a phone the row scrolls sideways, on desktop it wraps.

- **Kinds:** the categories of the catalogue that have a bookable place for the client's side, the most common first, at most 12, named by `categoryName` in the client's language. One kind is no choice: with a single one the buttons are not shown. Pressing the chosen one takes it off. A kind chosen by a link is shown even when nobody has it.
- **«Кому: всем»** is the last button and opens a sheet «Женщинам / Мужчинам / Всем» ([AUDIENCE_SPLIT](../AUDIENCE_SPLIT.md)). Nobody is asked first: everybody is shown until a side is chosen.
- **A specialty** from an old link (`?s=nails`) is one more pressed button with a «×»; pressing takes it off. The specialties keep their names for the tabs of a salon page (`home.specialty.<slug>` web / `discovery.specialty.<slug>` app):

| slug | ru | ky | en |
| --- | --- | --- | --- |
| hair | Волосы | Чач | Hair |
| barber | Барбершоп | Барбершоп | Barbershop |
| nails | Ногти | Тырмак | Nails |
| brows_lashes | Брови и ресницы | Каш жана кирпик | Brows & lashes |
| cosmetology | Уход за лицом | Бетке кам көрүү | Facial care |
| massage | Массаж | Массаж | Massage |
| makeup | Макияж | Макияж | Makeup |

- **Loading:** two waiting buttons; «Кому» works at once. **Error:** no kinds, the rest of home works.
- **A11y:** the group is labelled «Вид услуги»; kinds are toggle buttons (`aria-pressed`), «Кому» opens a dialog with radios.

### 3.2 `DaySwitch` — Сегодня / Завтра / Другой день

- **Anatomy:** the amber sign the plates hang under, half over the edge of the front (28 up), radius 18, padding 6; three buttons 44 high, radius 13, 15 / 600; the chosen one is deep violet with white text. Phones: full width; two or three columns of plates: as wide as the first column.
- **Copy:** «Сегодня / Завтра / Другой день» · ky «Бүгүн / Эртең / Башка күн» · en «Today / Tomorrow / Another day». After a date is picked via «Другой день», the third button shows that date: «Пт, 11 дек.» / «Жм, 11-дек.» / «Fri, 11 Dec», without the year over the New Year too.
- **«Другой день»** opens a sheet «Выберите день» / «Күндү тандаңыз» / «Choose a day» with the next 14 days as day chips (§3.6 without counts), today and tomorrow included; tap selects and closes.
- **Days** are Asia/Bishkek dates; «Сегодня» = today in Asia/Bishkek, not the device zone.
- **The page's own day.** Until somebody presses a day, the page stands on today; when today is over everywhere and tomorrow is not, on tomorrow, and says so. A day pressed by hand is written into the address, «Сегодня» too; the logo and «Главная» forget it.
- **A11y:** a group labelled «День» with three toggle buttons; the third says its date. The days of the sheet are radios.
- **Motion:** selection colour 160 ms, no sliding (tab switches do not animate); app selection haptic.

### 3.3 `SalonPlate`, the map row and `AvailabilityStrip`

**SalonPlate** (home):

```text
┌──────────────────────────────────────────────┐
│ [44]  Маникюр и педикюр · ★ 4.8 · Акция  ┌──────────┐
│       Айгерим Бьюти                      │ с 14:00  │
│       улица Ленина, 205                  │Записаться│
│       Живая очередь                      └──────────┘
└──────────────────────────────────────────────┘
```

- Container: surface, radius 18, padding 14, min-height 88; the whole plate is one link, there is no button inside. Grid `44px 1fr auto`, gap 12. At 320 px: picture 36, padding 12.
- **Picture 44** (radius 12): the place's logo, else the outline icon of its kind on free-soft (`categoryIcon`, shared by site and app: scissors, eye, hand, …; an unknown kind is a shop).
- **First line** (`caption`, ink2): the kind · «★ 4.8» in ink (only with reviews; a new place says nothing) · «Акция» in promo when the shown branch has one. **Name** 17 / 22 semibold, 2 lines. **Address** (`caption`, 2 lines): street and house of the branch the time belongs to (`shortAddress`). **«Живая очередь»** (now-text) while somebody takes people from it, and only on the present day.
- **Time** (right, min 98 × 56, radius 12): free on the day of the list → ink button «с 14:00» over «Записаться»; free on another day → outlined «09:00» over «завтра» / «пт, 11 дек.»; not known → outlined «Записаться»; nothing in 14 days → plain ink3 «Нет мест на 2 недели».
- **States:** pressed (scale 0.98); the times still on their way → the plate with a waiting time; a time that failed → «Записаться» (no spinner, no error per plate).
- **A11y:** one link; the label is one sentence: name, kind, rating, «Акция», address, «Живая очередь», «ближайшее время сегодня 14:00». The parts are hidden from screen readers.

**The map row** (map's list, «Рядом»): surface, radius 12, padding 12; 48 thumb (§2.5), name `bodyStrong`, meta line «★ 4,8 · address · Акция», on the right the nearest block: time `headline` tabular, under it `label` «сегодня» (now-text) / «завтра» / «пт, 11 дек.» (ink3). One link with the same kind of label.

**AvailabilityStrip** (salon panel, time step):

- **Window:** the branch's working hours that day (package S `window`, whole hours), default 09:00–21:00; cell = 30 min; 8 cells at least, 48 for a branch open round the clock.
- **Big** (salon panel, time step): height 28, gap 3, radius 4. **Small** (kept in the component, no screen of the site uses it now): height 10, gap 2, cell radius 2.
- **Cells:** free = full height, `--free`. Busy (and past) = a centred line 4 px (small) / 6 px (big) high in `--busy`. The height difference is the non-colour cue: free reads as tall bars, busy as a baseline.
- **Now tick:** today only, when now is inside the window: 2 px wide, extends 3 px above and below the bar, radius 1, `--now`, positioned at (now − window start) / window length.
- **Axis** (`micro`, ink3, tabular): the window start and every full third hour after it, and the window end («9 12 15 18 21»); a third hour that would touch the end label is left out. Hidden on rows narrower than 280 px.
- **Text alternative** (shared helper `formatFreeRanges`, package S): consecutive free cells merge into ranges; «Свободно 14:00–16:00, 17:00–19:00» / «Бош: 14:00–16:00, 17:00–19:00» / «Free 14:00–16:00, 17:00–19:00»; more than 3 ranges → the first 3 + «и ещё 2» / «жана дагы 2» / «and 2 more»; none → «Свободного времени нет» / «Бош убакыт жок» / «No free time». The range end is the end of the last free cell (it describes when appointments can *start*). On the salon page this text is **visible** under the strip.
- **Motion:** fill on first appearance (§6), colour cross-fade on refresh, no replay.

### 3.4 The search of home

One field for everything: a service, a name, a street, or a whole phrase.

- **Anatomy:** on the front under the heading, 52 high (58 on desktop), radius 14, icon, placeholder «Услуга или название» / «Кызмат же аталыш» / «Service or name»; on the right the microphone (only while voice is on), or «×» once something is typed. Beside it a 52 × 52 button «Заведения на карте»; on desktop it says «На карте».
- **The list under it answers while somebody types**, 350 ms after the last letter; one letter is not asked, Enter answers at once. The words live in the address (`?q=`, up to 200), Back returns to the previous list, not to the previous letter. There is no search screen and no list of past searches.
- **Nobody fits the words:** «По запросу «…» никого нет» + what is chosen («Сейчас выбрано: Барбершоп, женщинам.») + «Искать среди всех» (the same words without the filters) and «Показать все».
- **A phrase** (two words and more) that finds nobody becomes «Подобрать место по этой фразе?»: the booking chat ([ASSISTANT §v6](../assistant/ASSISTANT.md)) offers up to 5 places, and the chosen place's chat goes on from the same words. While the chat is off, the ordinary message stands there.
- **Before the page works** (a slow phone): the field is a plain form, Enter opens `/?q=…` with the other filters.
- **A11y:** `role="search"`, the field is labelled «Поиск услуги или заведения»; the number of plates is not announced, the «nobody» message is a status.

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
Home ──time/day───► Salon page ──✓ services──► Время ──slot──► Проверка ──Записаться──► Вы записаны ──► Запись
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
| `/` | Home. Query: `?cat=<category>` (kind of service), `?q=` (search), `?d=today\|tomorrow\|YYYY-MM-DD` (a day chosen by hand; without it the page chooses, §3.2), `?page=N` (pages 1…N together), `?s=<specialty>` (old links). The side is not in the address. Plates link to `/b/<slug>?branch=<id>[&s=<specialty>]&d=<day>`. |
| `/b/[slug]` | Salon page with the service picker. Reads `branch`, `s` (scrolls to and opens that specialty group first), `d` (panel day), `staff` (master filter chip), `service` (repeatable: preticked, e.g. back from «Время»). `branch` and `staff` may be the last eight characters of the id, as on posters ([links](../SHARE_WITH_CLIENTS.md#ссылки)); `staff` without `branch` and without services opens the branch where the master works now. «Выбрать время» → `/b/[slug]/booking?branch=…&service=…&service=…[&staff=…][&day=…]`. |
| `/b/[slug]/booking` | The flow. **With ≥ 1 `service`:** opens at «Время» (existing `step` handling; `step=4` and old `step=5` both land on «Время»). **Without `service`** (old links, bookmarks): `next.config.ts` sends to `/b/[slug]` with the same query before anything loads; `router.replace` stays for a service that is gone. `rebook=1` (existing) opens «Время» with services, master, branch and the nearest free day. The branch and master steps and the «Услуга» step are removed from the flow. |
| `/b/[slug]/promotions` | Primary action «Выбрать услуги» → `/b/[slug]#services`. |
| `/booking/[id]?created=1` | «Вы записаны» then details (unchanged mechanics). |

### 4.3 App routes (`apps/mobile/src/navigation/types.ts`)

| Route | C behaviour |
| --- | --- |
| `Home` | Home «Живые таблички» (§5.1). In-memory state: kind, day, words. |
| `Business` | Params gain `branch?`, `specialty?`, `day?`, `staff?`, `service?: string[]`. The salon page with the service picker and the summary bar. «Выбрать время» navigates to `Booking` with `{ slug, branch, service, staff?, day? }`. |
| `Booking` | The flow entry (existing params `branch`, `staff`, `service`, `rebook`, + `day`). **With services:** replaces itself with `BookingStep5Time` («Время»). **Without services:** `replace` with `Business` (same slug, branch, staff). |
| `BookingStep1Branch`, `BookingStep2Service`, `BookingStep3Staff` | No longer reachable from client entry points; their selection logic moves into the master/branch sheets of «Время». Removed in the M clean-up package after a grep for other users. |
| `BookingStep5Time` | «Время» per §5.3 (chips, sheets, ribbon, strip, grid, summary bar). Route name kept to avoid churn. |
| `BookingStep6Confirm` | «Проверка». «Изменить»: Когда → `BookingStep5Time`; Услуга → `Business` with the services preticked; Мастер → `BookingStep5Time` with the master sheet open; Где → `BookingStep5Time` with the branch sheet open. |
| `BookingDone`, `BookingDetails` | Unchanged mechanics, C styling. |

### 4.4 Entry points

| Entry | Lands on | Preselected |
| --- | --- | --- |
| Home plate | Salon page | branch of the plate's nearest time and its day; the specialty group first when an old link chose one |
| Home → a place found for a phrase | Salon page with its chat open | the client's words as the first message |
| Salon page master card | Salon page itself: master filter chip «Мастер: Гульнара Ташиева ×» over the services | master (then «Время» with that master) |
| «Лучшие мастера» «Записаться» | Salon page | branch + master filter |
| Map card «Записаться» | Salon page | branch |
| Promotions «Выбрать услуги» | Salon page `#services` | — |
| «Записаться снова» / «Повторить» (cabinet, booking details) | «Время» | branch, services, master (if still bookable online), nearest free day — existing rebook rules |
| Deep link `/b/<slug>/booking?service=…` | «Время» | as given |
| Deep link without services | Salon page | branch/master as given; only the master: the branch where they work now |

«Любой мастер» is the default whenever no master was preset; the time step shows one button per time and assigns the least booked free master, named in the summary bar and on «Проверка».

---

## 5. Screens

Copy is ru / ky / en; existing strings are kept unless a new text is given. New keys go to the namespaces of the package that owns the screen (plan).

### 5.1 Home

**«Живые таблички».** The logo is a signboard on a nail, so the home page is a wall of signboards: a violet front, two ropes, and every place hangs there with the time it can take you. A stranger must understand three things without scrolling: what this is («Выберите время и приходите»), that it is for their town, and that real times are free right now.

**Phone (top to bottom):**

1. Header 64 on the violet front: the logo; on the right the language (a globe and the current language by its own name, e.g. «Кыргызча»; it opens the list «Кыргызча / Русский / English»; site and app, signed in and out, since 2026-12-15) and «Войти» when signed out, else the menu of the account. On the site the language is in the header on every page and at every width, never inside the burger; in the app it is also on the sign-in screen and is the first row of Profile. No flags, no KG / RU / EN codes. On `/` the header scrolls away with the front.
2. **The client's own visit**, when there is one, as an amber sign on a string: «Вы записаны», «Сегодня в 16:30», the place and the master, the short address, «Открыть запись» and «Маршрут». A place in a live queue comes first («Перед вами 2 человека», «Подойти примерно в 14:20», «Моё место», kept fresh). Until the salon confirms, or while it decides about a closed day, the sign says that state instead of «Вы записаны». Somebody without an account sees a visit booked in this browser and can take it off («Убрать с главной»).
3. Heading «Выберите время и приходите» / «Убакыт тандап, келе бериңиз» / «Pick a time and come along» and one line: «Запись к мастерам и в заведения Оша. Без звонков, регистрация не нужна.» Under an own visit: only «Записаться ещё раз», smaller.
4. The search with the map (§3.4), the filters (§3.1).
5. The amber day sign over the edge of the front (§3.2).
6. The plates on two ropes (§3.3), 14 apart: the client's favourites first, then by the nearest free start, then places whose time is not known, then those with nothing in 14 days. Up to 12 are simply all shown; of more, the first 7 and «Показать ещё · 7 из 45», 7 at a time.
7. The last plate, «Вашего мастера ещё нет? Позовите его»: sends the link of the page for businesses.
8. The amber invitation «Повесьте сюда свою табличку»: «Подключить бизнес» → `/business/apply`, «Подробнее» → `/business`. «В период запуска бесплатно.» only while the tariffs have not started. Not for those who have a workspace.
9. «Как записаться», three steps. «Можно и без записи» beside it, only while some place lets clients join its live queue themselves.
10. Footer in three columns (web only). At the bottom of a phone **the bar** «Главная / Мои записи / Для бизнеса» (web; the app has its own tabs). Who works in Kelchi gets «Бизнес» or «Работа» as the third place. The bar stands on the home page, `/business` and `/cabinet/**` only, where no other button is at that place; below 1024 px.

**Desktop:** from 700 px two columns of plates, from 1180 px three, every column on its own two ropes; the day sign is as wide as the first column. From 1024 px the front has two columns: words and search on the left, on the right the signboard of the mark, or the client's own visit in its place; «Мои записи» and «Для бизнеса» are in the header instead of the bar.

**In the app** ([HomeScreen](../../apps/mobile/src/screens/HomeScreen.tsx)) the same page in the dark colours, always one column. What differs:

- The header of the tab stays in place while the page scrolls, in the colour of the front. No footer and no bar: the app has its own tabs.
- A booking needs an account (since 2 December 2026), so the line under the heading is «Запись к мастерам и в заведения Оша. Без звонков и переписки.», the second step of «Как записаться» is «Войдите или создайте аккаунт», and there is no visit of a guest.
- The kind, the day and the words live while the app is open; there is no address to write them into. A pull down reads everything again.
- «Позовите его» opens the phone's share sheet; «Подробнее» opens the page for businesses on the website, in the language of the app.
- The list comes with one answer, [`GET /api/mobile/home`](../api/CLIENT_AND_AUTH_FLOWS.md), the free times with another, a page of 20 at a time.
- The places of last time are kept on the phone ([lastHome](../../apps/mobile/src/screens/home/lastHome.ts)): they hang from the first moment, and their free times are asked beside the list. A start without a connection says so and shows none.

The rules both homes follow are one code: days, order of the plates, the note under the day sign, how many plates are shown at first ([homePlates](../../packages/shared-client/src/homePlates.ts)); the icons of the kinds are [categoryIcons](../../packages/shared-client/src/categoryIcons.ts).

**What stays off the page:** the strip of free hours and the heart (both are on the salon page), «Новое» on a place without reviews, tiles of services, sections «Свободно сегодня» / «Позже», «Рядом», «Лучшие мастера», «Вы недавно смотрели». The map button leads to «Рядом».

**Data:** the server sends the front at once and the rest as it becomes known: kinds, list, free times, facts ([homeCatalog](../../apps/web/src/lib/homeCatalog.ts), kept for one or two minutes for everybody), the own visit and the favourites of this person ([homeViewer](../../apps/web/src/lib/homeViewer.ts), at most 2 s after the header). So the plates hang before their times do. The first visitor after a quiet while does not wait for a new list either: the places of last time (at most a day old) hang at once in the order of their last times, and the favourites go up as soon as they are known. The time and «Акция» are shown when they were told at most five minutes ago; otherwise the plate has a waiting time and leads to the first branch, on the day of the sign. «Живая очередь» comes with the present answer only. The present places take their place in one go, with their times (W-005). Another day is asked by the browser (`GET /api/public/availability`), other words or filters by the server. Every catalogue page of 20 is ordered by itself, so «Показать ещё» moves nothing above.

**States:**

- Loading: the front works at once; the places of last time with waiting times, or up to 6 waiting plates in the final shape when nothing is kept; another list → the present one stays and is dimmed.
- The day is over: the page stands on tomorrow by itself with «Сегодня свободного времени уже нет. Показываем завтра.»; the day was chosen by hand → «… Ниже ближайшее.» / «На этот день свободного времени нет. Ниже ближайшее.», and the plates show their next day.
- Nobody: §3.4 for words; «Пока никого нет» + what is chosen + «Показать все»; for a side alone «Для мужчин здесь пока ничего нет».
- The list failed: «Не удалось загрузить список» + «Повторить» in place of the plates; the day sign, the call and the invitation stay. The times failed: plates in the order of the catalogue with «Записаться».
- Offline (app): the `OfflineBanner` first on the front, on the colour of the page (amber letters on violet are hard to read); the kept list stays. Without a kept list, «Не удалось загрузить список».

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

Existing map screens with C tokens. The branch card: 2.4 : 1 cover (if any), `SalonThumb` 48 + name + rating, short address, and the **nearest block** of §3.3 for that branch (package S, today). Actions: outline «Записаться» → salon page with the branch; ghost «Маршрут». List view rows: the map row of §3.3. Map pins stay ink with a violet dot when the branch has free time today (pin a11y label includes «есть свободное время сегодня»).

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
- Availability is an enhancement: when package S fails or is slow, plates, rows and panels render without times and strips; nothing blocks booking.
- A page being opened (web, every page and cabinet): the present page stays, a 3 px line runs along the top of the window (`--brand` on its 20 % tint), over sheets and dialogs; in a menu the icon of the pressed section becomes a turning ring, and the sheet of a menu stays until the section is on the screen. The app opens a screen at once with its skeleton, so it has no line.
- Offline (app): `OfflineBanner` under the header; cached content stays visible.

---

## 6. Motion

Web: CSS transitions/keyframes on the `--motion-*` variables (so `prefers-reduced-motion` already collapses them). App: Reanimated 4 (`motion.ts`, `motionPresets.ts`), `expo-haptics` through `src/lib/haptics.ts`.

| What | Spec | Reduced motion |
| --- | --- | --- |
| **Press — rows, cards, buttons** | scale 0.98 (buttons 0.97); press-in 100 ms `cubic-bezier(0.23,1,0.32,1)`; release spring back (app `withSpring({ duration: 220, dampingRatio: 0.7 })`, web 220 ms `cubic-bezier(0.34,1.4,0.64,1)`) | no scale; opacity 0.85 while pressed |
| **Press — small targets** (slots, day chips, +/✓) | scale 0.95, same timings | opacity only |
| **Select** (segment, day, slot, chip, row ring) | colour/border/background 160 ms ease-out; app `Haptics.selectionAsync()` | colour 160 ms kept; haptic kept |
| **+ → ✓** | icon cross-fade 120 ms, ✓ scale 0.8 → 1 spring `{ duration: 240, dampingRatio: 0.6 }` | cross-fade only |
| **Strip fill** (first appearance) | each free/busy cell `scaleX 0 → 1` from the left, 320 ms `cubic-bezier(0.2,0.8,0.2,1)`, stagger 10 ms per cell (total ≤ 600 ms); the now tick fades in 160 ms after the last cell. Only on the first render of the salon panel and on a newly selected day in «Время». Data refresh: cell colours cross-fade 160 ms, no replay. | cells appear filled; whole strip fades in 120 ms; tick shown at once |
| **Day count bars** | width 0 → value, 240 ms ease-out when counts arrive | appear at value |
| **Sheet slide-up** (summary bar, master/branch/day/«Кому» sheets) | app spring `{ duration: 300, dampingRatio: 0.8 }` from `translateY: 100%`; web 240 ms `cubic-bezier(0.23,1,0.32,1)` from `translateY(100%)`; scrim fades 200 ms | opacity 0 → 1 in 120 ms, no translate |
| **Sheet / bar leave** | translate back 180 ms ease-out (never ease-in) | opacity 120 ms |
| **List enter** (first load) | opacity + translateY 8 → 0, 220 ms `cubic-bezier(0.23,1,0.32,1)`, stagger 30 ms, ≤ 6 items | opacity only, no stagger |
| **Swap** (skeleton → content, summary text, empty ↔ list) | cross-fade 180 ms | same (opacity) |
| **Home plates** | waiting parts breathe (opacity 1 → 0.5, 1.4 s); another list or day dims the present plates to 0.6; the signboard of the front sways once for 1.8 s | all still |
| **Progress line** | ribbon fill width 280 ms `cubic-bezier(0.77,0,0.175,1)` | final width at once |
| **Success** | ring draw 420 ms, check spring `{ duration: 400, dampingRatio: 0.7 }`, title at 200 ms; app `notificationAsync(Success)` | no draw; fade in; haptic kept |
| **Opening line** (web) | appears 150 ms after the tap (a quick page shows none), fade 120 ms; a 40 % part runs across in 1.1 s; leaves with the new page | the whole line breathes like a skeleton; the ring stands still |
| **Header title** (salon page, app) | fades in 160 ms when the identity scrolls out | instant |

Never animate: tab switches, segmented sliding, scrolling itself (programmatic «scroll into view» is instant on open, smooth 240 ms only after a tap), pull-to-refresh beyond the native control, text content, layout of a list on refresh. No ease-in anywhere. Nothing blocks input: a tap during any animation acts immediately.

---

## 7. Accessibility checklist

- Contrast: the pairs in §2.2, in tests on both platforms.
- No colour-only meaning: free vs busy differs in height; selected differs in fill *and* in `selected`/`checked` state; «сегодня» is a word, not only orange; day off is struck through *and* labelled.
- Targets ≥ 44 (§2.4), including chips, «×», «Изменить», «Кому» and the clear-search «×».
- Every plate/row/card is one accessible element with a composed label (§3.3); its parts are hidden from screen readers; the salon page shows the strip's text visibly.
- Roles: kinds of service and the day sign of home = toggle buttons; day ribbon, days of a sheet, slots = radio groups; service rows = checkboxes; summary bar = region with a polite live line; sheets = modal dialogs with focus trap; progress line = `progressbar` «Шаг 2 из 3: Время».
- Dynamic type: 130 % app font scale and 200 % browser zoom — rows grow, the nearest block keeps 64 px, the summary bar's left text shrinks before the button, slot labels never truncate.
- Kyrgyz: check every screen in ky; the long ones are «Эртең менен», «Каалаган чебер», «Тандалган менен айкалышпайт», «Кызматтарды тандаңыз — так убакытты көрсөтөбүз».
- Reduced motion per §6; haptics never the only feedback.
- Web focus: `:focus-visible` ink ring 2 px offset 2 px on every control, white on the front of home and deep violet on its signs; focus order = visual order; after «Показать ещё» the focus goes to the first added plate; the phone bar is last in DOM order.
