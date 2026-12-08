---
name: kezek-client-design
description: Visual and interaction rules for everything a Kezek client sees — app Home/catalog, salon page and promotions, the booking flow, booking details, my bookings/cabinet, map, top, sign-in, and the same public pages on the website. Direction C «Ритм» (2026-12-08): ink actions, free time in violet, service first, thumb zone. Load before changing or reviewing client-facing UI in apps/mobile or apps/web (together with kezek-engineering).
---

# Kezek client design — direction C «Ритм»

The spec is `docs/design/CLIENT_DESIGN_DIRECTION.md` (tokens with exact values, components, every screen, routes,
motion). Work packages: `docs/design/CLIENT_REDESIGN_PLAN.md`, section «Направление C». Mobile primitives:
`docs/mobile/UI_GUIDE.md`. Quality bar: `kezek-award-design` (score every screen; below 8 is not done).
This file wins over the general design skills on client screens; the direction doc wins over this file.

## Character

Service first, time as the headline, actions in the thumb zone. The client picks *what* («Что сделаем?»), sees *when*
for every salon (nearest free time + the day strip), and presses one thing at the bottom of the screen. Dense and
exact, never decorative. App and website are one product: same order, same copy, same shapes.

## Colour has meaning

- **Ink** is the action and the selection: the one primary button, a chosen tile / segment / day / slot / chip
  (filled), a chosen service row (ink ring + ink ✓). Light `#0e1014` on `#f4f5f7`/`#fff`; dark `#f1f3f6` on
  `#0b0c0f`/`#15171c`. No indigo on client screens.
- The logo's three colours mean three things and nothing else: **violet = free time** (strip cells, slot text, day
  count bars), **orange = now** (the tick on a strip, the word «сегодня»), **magenta = offer** (promotions).
  Violet never means "selected"; orange never means "promo".
- The gradient (ribbon) stays on the logo, the booking progress line and the success ring only.
- Status pills keep the existing tones. App is dark-only for now (gate DC2); the web follows the OS.
- New colours go into the contrast tests (`themeContrast.test.ts`, the web contrast test) — pairs in direction §2.2.

## Shape and type

- Cards/rows/panels/buttons radius 12; chips, slots, 48 thumbs 8; sheets 16 (top). No shadows on cards; outline
  controls use a 1 px hairline-strong ring. Rows 8 apart, 12 inside, 24 between sections.
- Geist. display 28/34 · title 24/28 · time 20/24 · headline 17/22 · body 15/22 · caption 13/18 · label 12/16 ·
  micro 11/14, weights 400–600; tabular digits for every time, price, day number, count. Max three sizes per card.
- Targets ≥ 44. Names wrap to 2 lines; things the client must read (status, price, day state, buttons) never truncate.

## Components (see direction §3)

- `ServiceTiles` (specialties with salons), `DaySwitch` (Сегодня / Завтра / Другой день), `SalonRow` (48 thumb,
  name, ★ or «Новый салон», short address, «Акция», nearest time on the right, strip when free that day; the whole
  row is the link, no button), `AvailabilityStrip` (30-min cells, free = tall violet bar, busy = thin line, now tick,
  text alternative «Свободно 14:00–16:00, 17:00–19:00»), `SearchDock` (phones), service rows with +/✓ and the
  `SummaryBar` «1 услуга · 600–900 сом · Выбрать время», `ChoiceChips` + master/branch sheets, `DayRibbon` with
  counts, `SlotGrid` Утро / День / Вечер (one button per time for «Любой мастер»), `SalonThumb` (cover → logo →
  one-letter monogram, never an empty box).
- One primary (ink) per screen; others outline, ghost or text. Lists: skeleton → content → empty (meaning + next
  action) or error (retry); a failure is never shown as empty; «Загрузка…» text is not a loading state.
- Availability (nearest time, strip, counts) comes only from package S / the shared helpers, which reuse the flow's
  slot resolvers — never compute free time another way. If it fails, render without it; never block booking.

## Booking order

Services on the salon page → «Время» (master and branch as chips, days with counts, strip, slots) → «Проверка» (the
confirmation, no dialog) → «Вы записаны». No branch/service/master steps in the flow; a flow link without services
goes to the salon page; rebook opens «Время». Routes: direction §4.

## Motion (direction §6)

Press 0.98 (buttons 0.97, small targets 0.95), spring release; select 160 ms colour + haptic; strip fill ≤ 600 ms on
first appearance only; sheets slide up (app spring 300/0.8, web 240 ms); list enter 8 px / 220 ms / ≤ 6 items;
never ease-in, never animate scrolling, tab switches or text. Reduced motion: opacity and colour only, strips appear
filled, haptics stay.

## Copy

- «Вы», «ё», verbs on buttons, short sentences; «запись/записаться». Statuses only «В ожидании / Подтверждено /
  Выполнено / Отменено / Не пришёл». «Пн, 7 декабря» · «7 дек. • 15:00» · «15:00–16:00» · «300 сом».
- No counters that restate the obvious, no «CRM», «сессия», «авторизация», «вариант», «локации».
- ru, ky and en say the same thing naturally; check every screen in Kyrgyz (20–40 % longer) at 130 % font.

## Do / don't

- Do show the nearest free time wherever it is known. Don't show a time the flow would not offer.
- Do keep the action at the bottom (dock, summary bar). Don't put a second filled button on a screen.
- Do ship the same screen on app and site in the same package. Don't change booking RPCs or create logic while
  restyling.
- Don't use gradients, glows, stat tiles, emoji, stock imagery, colour-only meaning, or 16:9 covers on list rows.
