---
name: kezek-client-design
description: Visual and interaction rules for everything a Kezek client sees — app Home/catalog, business and promotions, the booking flow, booking details, my bookings/cabinet, sign-in, and the same public pages on the website. Tokens, component rules, motion, copy, do/don't. Load before changing or reviewing client-facing UI in apps/mobile or apps/web (together with kezek-engineering).
---

# Kezek client design

Full rationale and per-screen specs: `docs/design/CLIENT_DESIGN_DIRECTION.md`. Work packages and file ownership:
`docs/design/CLIENT_REDESIGN_PLAN.md`. Mobile primitives: `docs/mobile/UI_GUIDE.md`. This file wins on client screens.

## Character

Calm, dark, content-first, one accent. The salon's name, services, prices and free times are the hero; there is
one obvious thing to press. Polish comes from rhythm, type and small motion — never from glow, gradients or badges.
App and website must look and behave the same (same step order, same copy, same component shapes).

## Tokens (app `constants/colors.ts` + `theme.ts`, web `globals.css` variables)

- Surfaces dark: canvas `#030712` · page `#0b1220` · card `#111827` · raised `#1a2235` · hairline `#243047`.
  Web light mirrors the roles (canvas `#f7f8fc`, card `#fff` + hairline `#e7eaf3`). Depth = lighter fill, not borders.
- Text: primary `#f3f4f6` · secondary `#9ca3af` · tertiary `#8692a6` (meta only).
- **Accent** `#4f46e5` (pressed `#4338ca`), text on it `#fff`. Accent as text/link on dark `#a5b4fc`.
  Selected row: fill `rgba(99,102,241,.16)` + border `#818cf8`.
- `promo` tone (promotions only): fg `#fdba74`, bg `rgba(249,115,22,.14)`.
- **Brand ribbon** (logo gradient) `#fc9619 → #e32790 → #6d35d0`: ONLY the logo, the 3px booking progress line,
  the success-check ring, the sign-in/splash mark. Never buttons, cards, borders, text, backgrounds.
- Type: Geist (app: static weights). display 30/36 · title 22/28 · headline 17/22 · body 15/22 (web 16/24) ·
  callout 14/20 · caption 13/18. `tabular-nums` for times, prices, day numbers. Max three sizes per card.
- Space: 4-pt scale; gutter 16; 32 between sections on client screens; 12 between items; 16 inside cards.
- Radii: cards 16 · buttons/inputs 12 · chips full · sheets 24 · salon logo 14 · people round.
- Shadows only on floating things (tab bar, sticky footer, sheet, toast).

## Components

- **One primary per screen**, solid accent (not gradient). Others: outline, ghost, `ListRow`, text action.
- Salon = `SalonLogo` (logo or one-letter monogram on a muted fill). People = `Avatar`. No stock or AI imagery, no emoji.
- Salon card: logo, name, rating or «Новый салон» (muted text, once), short address, ≤ 2 categories; whole card
  tappable; no phone on cards.
- Lists: skeleton in the final shape while loading → `EmptyState` (what it means + next action) → `ErrorState` with
  retry. A failure is never shown as empty. Text placeholders like «Загрузка…» are not a loading state.
- Single choice (branch, master, day, slot, chip): filled accent + check; branch/master auto-advance after 180 ms.
  Multi choice (services): row with a checkbox on the right.
- Booking flow frame: header back + «×» only (no footer «Назад»), ribbon progress line, context line, footer =
  summary + one button. The review step is the confirmation — no extra dialog. Success state after create.
- Day chips never truncate: no words inside; unavailable day = tertiary number with a line through, full label for
  screen readers.
- Booking details: date/time is the hero; route / call / WhatsApp right under it; reschedule and cancel at the end.
- One badge per entity at most. No counters that restate the obvious («1 вариант», «Найдено: 1», «Акции 0»).

## Motion

| What | How |
| --- | --- |
| press | scale 0.97, 120 ms, ease-out (feedback on press-in) |
| select | 160 ms colour/border; check 0.9→1 + fade; app: `Haptics.selectionAsync()` |
| enter (first load only) | opacity + translateY 8→0, 220 ms, `bezier(0.23,1,0.32,1)`, stagger 30 ms, ≤ 6 items |
| swap | cross-fade 180 ms (skeleton → content, summary text) |
| progress | ribbon fill width, 280 ms, `bezier(0.77,0,0.175,1)` |
| sheet | spring `{ duration: 300, dampingRatio: 0.8 }` (web 240 ms ease-out, 16 px) |
| success | ring draw 420 ms + check spring `{ duration: 400, dampingRatio: 0.7 }`; app haptic Success |

- App: Reanimated 4 (CSS transitions for state changes, layout animations for enter/exit, shared values only for
  gestures). Not core `Animated` for new work. Web: CSS transitions/keyframes using `--motion-*` and `--ease-standard`.
- Never animate: tab switches, scrolling, refreshes, text. Navigation = native stack (app), none (web). Never ease-in.
- Reduced motion (OS / `prefers-reduced-motion`): keep opacity and colour, drop translate/scale/stagger/overshoot.

## Copy

- «Вы», «ё», verbs on buttons, short sentences; «запись/записаться», not «бронирование».
- Statuses only «В ожидании / Подтверждено / Выполнено / Отменено / Не пришёл». No «Оплачено».
- «Пн, 7 декабря» · «7 дек. • 15:00» · «15:00–16:00» · no year for the current year · «+996 500 574 029» · «300 сом».
- No «сессия», «авторизация», «CRM», «вариант», «локации» on client screens. The tagline «CRM система» never appears
  to clients (use the wordmark/mark assets without it).
- ru, ky and en say the same thing naturally; check every screen in Kyrgyz (20–40 % longer).

## Accessibility

Text ≥ 4.5:1 (non-text ≥ 3:1) — add new colours to `apps/mobile/src/__tests__/themeContrast.test.ts`; targets
≥ 44×44 (hitSlop, not bigger visuals); labels on icon-only controls; selected state exposed; progress line is a
`progressbar` with the step name; layouts survive 130 % font scale and 200 % browser zoom.

## Do / don't

- Do show services, prices and times instead of describing them. Don't put stat tiles on client screens.
- Do reserve the ribbon for the four places above. Don't use gradient buttons, gradient-tinted cards or glowing borders.
- Do keep one back control. Don't stack «←», «×» and «Назад».
- Do align app and web in the same change set or a paired package. Don't ship a flow change on one platform only.
- Don't add «how it works» steps, trust checkmark lines, status-dot pills or decorative blobs.
- Don't change booking logic or API contracts while restyling.
