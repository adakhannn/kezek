# Client redesign plan — work packages

**Status:** current plan, written 2026-12-07. **Since 2026-12-08 the work to do is [«Направление C — «Ритм»»](#направление-c--ритм) at the end of this file**; the packages A0–A9 / W0–W9 above it are done and stay as the record of the first redesign (indigo direction).
**Audience:** the lead and the engineers (agents) who build the client redesign.
**Prerequisites:** [Client design direction](CLIENT_DESIGN_DIRECTION.md) (the what and why), the skill `.claude/skills/kezek-client-design/SKILL.md` (the rules while coding), `kezek-engineering` (repo rules).
**Outcome:** the client screens of the app and the website are redesigned in parallel packages that never edit the same file.

## How the packages fit together

```
A0 app foundation ──► A1 discovery ┐
   (native build)  ├► A2 booking   ├─ any order, in parallel
                   ├► A3 visit+cabinet
                   └► A4 sign-in   ┘
W0 web foundation ──► W1 shell+home ┐
                   ├► W2 salon page  ├─ any order, in parallel
                   ├► W3 booking     │
                   ├► W4 visit+cabinet
                   └► W5 sign-in     ┘
```

- A0 and W0 go first and in parallel with each other (they share no files). Every other package starts after its foundation is on `main`.
- **Decision gate D1 (lead, before A2b/W3b):** adopt the unified step order Филиал → Услуга → Мастер → Время → Проверка on both platforms (direction §4.4, finding P1). It changes flow order and the website's confirm modal, not the API. Until D1, A2a and W3a restyle the current steps only.
- **Decision gate D2 (lead):** the solid primary button in A0/W0 changes the shared `Button` / `buttonStyles` for every screen, staff and owner screens included. That is intended (one button language), but the lead confirms it because it touches out-of-scope screens visually. Fallback if declined: a `variant="brand"` used only by client screens.

## File ownership rules

1. A package edits only the files listed under it. Shared files (`components/ui/*`, tokens, `globals.css`, navigation) belong to the foundations.
2. Dictionaries: each package adds **new keys only in its own namespace files** (listed per package) in ru, ky and en. It does not edit another package's dictionary file, even to change one value; it adds a new key in its own file and stops using the old one. A2, A3 etc. never touch `ru.ts` / `ky.ts` / `en.ts` aggregators; if a new namespace file is truly needed, A0/W0 registers it.
3. Dead keys left behind are removed in the clean-up package (A9 / W9) at the end, so parallel packages never race on deletions.
4. Tests that assert old copy are updated in the package that changes the copy. Visual baselines (`apps/web/e2e/visual-regressions.spec.ts-snapshots/*-linux.png`) are re-shot by the package that changes that page (Linux container or CI `*-actual.png`, looked at before committing).
5. No business logic or API change in any package. Booking creation, slot loading, cancel/reschedule rules stay where they are; packages change presentation and, after D1, the order of the existing steps.

---

## App packages

### A0 — App foundation (motion, type, tokens, primitives) — **needs new dependencies and a native build**

- **Dependencies** (`npx expo install`): `react-native-reanimated` + `react-native-worklets` (Reanimated 4; SDK 54 runs the New Architecture), `expo-haptics`. Fonts: static Geist Regular/Medium/SemiBold/Bold TTFs (OFL, from the same upstream as `apps/web/src/app/fonts/provenance.json`, with a provenance file) embedded with the `expo-font` config plugin. No `moti`: Reanimated's CSS transitions and layout animations cover everything in the direction.
- **Files:** `apps/mobile/package.json`, `pnpm-lock.yaml`, `apps/mobile/app.json` (plugins), `apps/mobile/assets/fonts/*` (new), `apps/mobile/assets/logo-wordmark.png` and `logo-mark.png` (new: the existing `logo.png` cropped without «CRM СИСТЕМА», and the people mark alone, at 1x/2x/3x), `src/components/Logo.tsx` (variants `wordmark` / `mark`), `src/constants/colors.ts` (`brand.ribbon`, `tone.promo`, monogram palette, primary button solid), `src/constants/theme.ts` (type scale with `fontFamily`, `tabular` helper), `src/constants/motion.ts` (tokens from direction §2.7, Reanimated easings), `src/components/ui/Button.tsx` (solid primary, loading keeps width), `MotionPressable.tsx` (Reanimated, scale 0.97 / 120 ms), `Skeleton.tsx` (Reanimated, reduced motion), `ChipGroup.tsx`, `SelectionRow.tsx` (one selection style, `select` motion, selection haptic), `Avatar.tsx` (muted palette, image fade-in), new `ui/EnterView.tsx` (staggered `enter`), new `ui/RibbonProgress.tsx`, new `ui/SuccessCheck.tsx`, new `ui/SalonLogo.tsx` (logo/monogram), new `ui/DayStrip.tsx` + `ui/SlotGrid.tsx` (used by A2), `src/components/ui/index.ts`, Jest setup (Reanimated mock, haptics mock), `src/__tests__/components/designSystem.test.tsx`, `src/__tests__/themeContrast.test.ts`, `docs/mobile/UI_GUIDE.md` (tokens, new components, motion section).
- **Done:** new primitives exist with tests; contrast tests cover new tokens; existing screens still render (primary buttons are now solid); reduced motion respected by every new animated primitive; UI_GUIDE updated.
- **Verify:** `npx tsc --noEmit -p .`, `npx jest --silent`, lint; an EAS `preview` build from `main` installed on the emulator; check press, a chip selection, a skeleton with "Remove animations" on and off in Android settings.

### A1 — Discovery: Home, business page, promotions

- **Files:** `src/screens/HomeScreen.tsx`, `src/screens/home/*`, `src/screens/business/*`, `src/screens/map/*` only if the entry row needs a param (no logic change), their tests in `src/__tests__/screens/` (home, business, promotions). Dictionaries: `src/i18n/dictionaries/discovery.{ru,ky,en}.ts`, `parity.{ru,ky,en}.ts` (promotions keys).
- **Spec:** direction §4.1, §4.2, §4.3. Service row and master card navigate to the booking flow with existing params (`serviceId` / `staffId` preselect if the flow already supports them; if not, pass the business only and leave preselect to A2 — do not add flow logic here).
- **Done:** first screen shows salons; no stat tiles, no «Акции 0», no B2B card above the list; salon card per spec with loading/empty/error states; Kyrgyz checked.
- **Verify:** tsc, jest (update tests asserting old copy and stat tiles), emulator screenshots of Home (top, list), business page, promotions empty state in ru and ky.

### A2 — Booking flow (A2a restyle, A2b after D1)

- **Files:** `src/screens/BookingScreen.tsx`, `src/screens/booking/*`, `src/screens/bookingFlow/*`, `src/components/BookingProgressIndicator.tsx`, tests `src/__tests__/screens/booking*`. Dictionaries: `booking.{ru,ky,en}.ts` and `nav.{ru,ky,en}.ts` (step titles).
- **A2a (no reorder):** frame per direction §4.4 — header back + close only, `RibbonProgress`, context line, footer summary, one selection style, auto-advance on branch and master, day strip without truncation, slots grouped, review card with «Изменить», new exit dialog keys `booking.exit.*`, success state rendered in the review step then `replace` to BookingDetails (no new route).
- **A2b (after D1):** merge date and time into one «Время» step; step order per D1; preselected service/master from the salon page skip their steps.
- **Done:** ≤ 1 primary per step, no footer «Назад», no truncated labels in ru/ky/en at 130 % font scale, success state with haptic; booking creation and slot logic untouched (same hooks, same calls).
- **Verify:** tsc, jest (booking step tests), emulator walk to the review step **without** pressing «Записаться» on prod; the success state is checked in a render test with a mocked create (never create real bookings for this).

### A3 — Visit and cabinet: booking details, my bookings, profile

- **Files:** `src/screens/BookingDetailsScreen.tsx`, `src/screens/bookingDetails/*`, `src/screens/CabinetScreen.tsx`, `src/screens/cabinet/*`, `src/screens/ProfileScreen.tsx`, `src/screens/profile/*`, `src/components/BookingStatusBadge.tsx`, `src/components/BookingCancelButton.tsx`, related tests. Dictionaries: `cabinet.{ru,ky,en}.ts`.
- **Spec:** direction §4.5, §4.6.
- **Done:** hero = date/time, quick actions under it, status track with «В ожидании», next-visit card, «Прошедшие» tab, B2B entries moved to Profile, skeletons and per-block errors.
- **Verify:** tsc, jest, emulator screenshots of an upcoming and a cancelled booking (use existing test bookings; cancel any you create), cabinet empty and filled.

### A4 — Sign-in

- **Files:** `src/screens/auth/SignInScreen.tsx`, `src/screens/auth/components/*`, `src/screens/auth/styles/*`, `src/screens/auth/VerifyScreen.tsx` and `WhatsAppScreen.tsx` (visual only), tests. Dictionaries: `auth.{ru,ky,en}.ts`.
- **Spec:** direction §4.8. Auth hooks and flows are not touched.
- **Done:** new layout and copy; every method still triggers its existing hook; pending/error states per spec.
- **Verify:** tsc, jest; a screenshot needs a signed-out emulator — sign out only if the lead agrees (re-sign-in is by picking the Google account, never typing a password); otherwise render tests and a Storybook-free screenshot test.

### A9 — App clean-up (last)

Remove dead dictionary keys and unused styles left by A1–A4 (e.g. `booking.home.*`, `cabinet.flowCancel.*` if unused, the old `gradient.accent` uses), run the i18n gate, update `docs/mobile/UI_GUIDE.md` screenshots list if any. Files: dictionaries and the screens' style files only.

---

## Website packages

### W0 — Web foundation (tokens, motion, primitives)

- **Files:** `apps/web/src/app/globals.css` (tokens per direction §2.2–2.4: dark accent fill `#4f46e5`, `--brand-ribbon`, `--promo-*`, radii 16/12, keyframes `kz-enter`, `kz-pop`, `kz-check-draw` using `--motion-*` so reduced motion already applies), `apps/web/src/components/ui/{Button,buttonStyles,Badge,StatusChip,Skeleton,Card,EmptyState,Tabs,Dialog,ProgressBar}.tsx`, new `components/ui/{SalonLogo,DayStrip,SlotGrid,RibbonProgress,SuccessCheck,SegmentedControl}.tsx`, their tests in `apps/web/src/__tests__/components/`. No motion library: CSS transitions and keyframes are enough for everything specified.
- **Done:** primary button solid accent with white text in light and dark; new primitives with tests; reduced motion verified via the existing media query.
- **Verify:** `npx tsc --noEmit -p .`, `npx jest --silent`, `pnpm -C apps/web lint`; visual baselines that change because of the button are re-shot in this package.

### W1 — Shell and home

- **Files:** `apps/web/src/app/_components/{AppShellHeader,AppShellHeaderFrame,MobileHeaderMenu,Logo,PersonalCabinetButton,StaffCabinetButton,RoleAndBusinessSwitcher,SignInButton,ReminderBanners,TelegramReminderBanner,Footer,HomeClientComponents,AudienceControls}.tsx`, `apps/web/src/app/page.tsx`, `apps/web/public/` logo assets (wordmark without tagline, mark), dictionaries `apps/web/src/app/_components/i18n/dictionaries/{home,header,footer}.{ru,ky,en}.ts`, related tests and baselines.
- **Spec:** direction §4.1 (web), §4.7.
- **Done:** no overflow at 768–1024 px; no template blocks on `/`; a salon is visible in the first viewport at 375 px; phone formatted where shown; Telegram banner only on cabinet/booking pages.
- **Verify:** tsc, jest, lint; built-in browser at 375, 800 and 1280 px in light and dark; e2e baselines re-shot.

### W2 — Salon page and promotions

- **Files:** `apps/web/src/app/b/[slug]/{page,BusinessInfo,BusinessPageState,BusinessNotReady,BookingEmptyState}.tsx`, `apps/web/src/app/b/[slug]/promotions/*`, `apps/web/src/app/b/[slug]/components/PromotionsList.tsx`, dictionary `business.{ru,ky,en}.ts`, tests and baselines.
- **Spec:** direction §4.2, §4.3. Service rows link to `/b/[slug]/booking` with the query params the flow already reads (no new params; preselect support, if missing, belongs to W3).
- **Verify:** as W1, on `/b/testovyy-biznes-2` and its promotions page.

### W3 — Booking flow (W3a restyle, W3b after D1)

- **Files:** `apps/web/src/app/b/[slug]/booking/*`, `apps/web/src/app/b/[slug]/view.tsx`, `apps/web/src/app/b/[slug]/components/{BookingSteps,BookingHeader,BookingSummary,BookingFormSections,BranchSelector,ServiceSelector,StaffSelector,SlotPicker,BookingDateCalendar,BookingConfirmModal,AuthChoiceModal,GuestBookingModal}.tsx`, `apps/web/src/app/b/[slug]/hooks/useBookingSteps.ts` (and, in W3b only, the flow-order parts of `useBookingFlowDerived.ts` / `useBookingSelectionState.ts`), dictionaries `booking.{ru,ky,en}.ts` and `bookingFlow.ts`, tests, `apps/web/e2e/booking-flow.spec.ts` selectors, baselines.
- **W3a:** frame, ribbon progress, sticky summary (bottom bar on mobile, side card on desktop), one selection style, day strip and grouped slots, review section with «Изменить», success block, exit confirmation copy.
- **W3b (after D1):** step order Филиал → Услуга → Мастер → Время → Проверка; remove `BookingConfirmModal` (the review step is the confirmation); guest/auth modals unchanged.
- **Verify:** tsc, jest, lint, e2e locally against a local stack only (never prod); browser walk on prod up to the review step without submitting.

### W4 — Visit and cabinet

- **Files:** `apps/web/src/app/booking/[id]/*`, `apps/web/src/app/cabinet/{page,layout,ClientCabinet}.tsx`, `apps/web/src/app/cabinet/bookings/*`, `apps/web/src/app/cabinet/profile/*`, `apps/web/src/app/cabinet/components/*`, dictionaries `cabinet.{ru,ky,en}.ts`, `bookings.{ru,ky,en}.ts`, tests and baselines.
- **Spec:** direction §4.5, §4.6.
- **Verify:** as W1 on `/cabinet/bookings` (empty and with history) and one `/booking/[id]`.

### W5 — Sign-in

- **Files:** `apps/web/src/app/auth/sign-in/*`, `apps/web/src/app/auth/_components/*`, `apps/web/src/app/auth/layout.tsx`, `apps/web/src/components/auth/*` (visual only), dictionary `auth.{ru,ky,en}.ts`, tests.
- **Spec:** direction §4.8.
- **Verify:** tsc, jest, lint; `/auth/sign-in` in a signed-out browser tab (a private tab of the built-in browser, never typing credentials).
- **Also (owner, 2026-12-08):** the other auth pages with W5: `/auth/verify`, `/auth/verify-otp`, `/auth/verify-email`, `/auth/whatsapp`, `/auth/reset-password`, `/auth/update-password`, `/auth/post-signup`.

### W6 — Остальные клиентские страницы (owner, 2026-12-08)

Every client page in the new design. `/map`, `/top`; `/cabinet/queue` and `/cabinet/profile` (unless W4 covers them); `/r/[token]`; `/pricing`, `/legal/*`, `/privacy`, `/terms`, `/data-deletion`; `/business/apply`, `/business/owner-apply`, `/business/role-apply`, `/business/staff-apply`; `/select-business`, `/select-cabinet`; `/network-check`; `not-found.tsx`, `error.tsx` and loading states on client routes; footer and the cookie/Telegram banners. W0 tokens and primitives; where the direction has no spec, the `kezek-client-design` rules. Salon cards on `/map` use `SalonCover` like home.

**Sweep before W9:** grep client routes for gradients (`bg-gradient`, `radial-gradient`), old card styles and hard-coded colours, fix them, then check every client route at 375 px and desktop, light and dark. The status below records «осталось по-старому: ничего» or the list.

### W9 — Web clean-up (last)

Dead keys, unused CSS utilities, the old gradient classes on client pages; files: dictionaries and the touched pages' class names only.

---

## Summary table

| Package | Platform | Depends on | New deps / native build | Main risk |
| --- | --- | --- | --- | --- |
| A0 | app | — | **yes**: reanimated + worklets, expo-haptics, Geist fonts (config plugin) → EAS build | Jest mocks for Reanimated; primary button change visible on staff/owner screens (D2) |
| A1 | app | A0 | no (JS only, but any change still needs a build to be seen on device) | Kyrgyz lengths on cards |
| A2 | app | A0 (A2b: D1) | no | Must not touch create/slot logic |
| A3 | app | A0 | no | Status wording must stay the owner's set |
| A4 | app | A0 | no | Auth hooks untouched |
| W0 | web | — | no (CSS only) | Baselines re-shoot |
| W1 | web | W0 | no | Header for multi-role users |
| W2 | web | W0 | no | — |
| W3 | web | W0 (W3b: D1) | no | Step reorder touches hook order (W3b) |
| W4 | web | W0 | no | — |
| W5 | web | W0 | no | — |
| W6 | web | W0 | no | Many small pages; the sweep finds what is left |
| A9 / W9 | both | all above | no | — |

App and website pairs (A1↔W1/W2, A2↔W3, A3↔W4, A4↔W5) should be reviewed side by side before each pair is called done: same order, same copy, same component shapes.

---

## Обложка салона

**Status:** on `main` and on prod since 2026-12-08 (migration `20261221090000_business_cover` applied; the API and the owner upload on the website and in the app are live). One cover per **business** (not per branch): the catalog card, the salon page and the map pin are business entities.

**Field per payload** (all additive; `null` = no cover; an older server or an old app build simply has no field):

| Where the client screen reads | Field | Notes |
| --- | --- | --- |
| App Home list: `GET /api/mobile/businesses` (`PublicBusinessDto`) | `cover_url: string \| null` | Map it in `useHomeScreenData.mapBusinessDto` (it maps fields explicitly). |
| App salon page: direct Supabase select in `useBusinessPageData` | `businesses.cover_url` | Add `cover_url` to the select list; anon and authenticated have column SELECT on prod now. |
| Website home: the `businesses` query in `apps/web/src/app/page.tsx` | `cover_url` (on `Business`) | Already selected. |
| Website salon page: `loadPublicBusinessPage` → `biz` (`PublicBusiness`) | `biz.cover_url: string \| null` | Always present, normalised to `null`. |
| Map and «Рядом со мной», app and site: `GET /api/branches/map`, `GET /api/branches/nearby` | `businessCoverUrl: string \| null` | The salon's cover on each branch item (camelCase like the other fields there). |
| Direct Supabase reads anywhere else | `businesses.cover_url` | Public URL in the public `business-covers` bucket. |

**Rendering (app and site the same):**

- Box 16:9 (`aspectRatio: 16/9` / `aspect-video`), `resizeMode="cover"` / `object-fit: cover; object-position: center`. The file is stored **uncropped** in any orientation (a portrait photo is accepted), so the centre is what survives the crop; the owner is told to keep the main subject in the centre.
- `null` or a load error → no box at all: the existing `SalonLogo` / monogram layout (never an empty grey rectangle). The logo stays in the identity block when there is a cover.
- Lazy: web `<img loading="lazy" decoding="async">` (or `next/image` with the storage host) below the first viewport; the first card / the salon page hero may load eagerly. App: fade in over 180 ms with the monogram/fill underneath (`SalonCover` already does), no layout jump because the 16:9 box is sized before the image loads.
- Alt / accessibility label: the salon name («Тестовый бизнес 2»), or hide the image from screen readers when the name is right next to it.
- Web URLs go through `displayAvatarUrl(url)` (the optional same-origin proxy), app URLs through `displayStorageUrl(url)`, like logos and avatars.
- Image limits (server): JPEG/PNG/WebP, ≤ 5 MB, ≥ 640 × 360, ≤ 10 000 px per side; the website scales a large photo to 2560 px on its long side before the upload. Recommended upload: 1920 × 1080.

**Test data:** «Тестовый бизнес 2» (`/b/testovyy-biznes-2`) has a cover on prod: «Hair salon - Arlington, MA» by Daderot, [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Hair_salon_-_Arlington,_MA.jpg), **CC0 1.0** (public domain dedication, no attribution required), the 1920 × 1080 Commons thumbnail (592 499 bytes) uploaded as `business-covers/c28c8109-bedc-4f9e-bbc2-30f4b549131e/1765150000000-cc0demo1.jpg`. Remove it with «Удалить обложку» in that salon's settings.

## Status — app packages (resumed 2026-12-08)

Lead decisions already made: **D1 = yes** (one 5-step order on both platforms, the review step is the confirmation, then «Вы записаны»), **D2 = yes** (the shared primary `Button` is solid accent `#4f46e5` with white text everywhere, staff and owner screens included).

**Owner rules (2026-12-08):** no EAS builds until the whole app redesign is done (monthly build quota): packages are verified with tests only, and the lead makes one build at the end and works through «Проверка на устройстве» below. Every screen a client sees gets the new design (package A5 below). Salon cover photos («Обложка салона» above): client screens show a 16:9 cover when the salon has one and fall back to the logo/monogram.

**Order:** A0 → A1 → A2a/A2b → A3 → A4 (+ auth Verify/WhatsApp) → A5 → sweep → A9.

**A0 — done** (slice 1 `d798087e`, slice 2 `f2f62544`).

- Slice 1: `react-native-reanimated` ~4.1.7 + `react-native-worklets` 0.5.1, `expo-haptics`, `expo-font` with static Geist 400–700 (one family `Geist`), `assets/logo-wordmark*.png` and `logo-mark*.png`.
- Slice 2: Jest mocks for Reanimated (hand-written, `useReducedMotion` is a `jest.fn`) and expo-haptics in `jest.setup.js`; `src/lib/haptics.ts` (guarded lazy require: a no-op on a build without the module); tokens `colors.brand.ribbon`, `colors.accent.fill/fillPressed/onFill/text`, `colors.selected`, `colors.tone.promo`, `colors.monogram` (all pairs in `themeContrast.test.ts`); `typeScale` per direction §2.3 with `fontFamily: 'Geist'` and a `tabular` helper; `typography.ts` and the components with raw sizes (Button, Badge, ChipGroup, EmptyState, FeedbackBanner, Input, ConfirmDialog, SegmentedTabs, navigation header/tab labels) use Geist; `motion.ts` tokens + `reEasing` / `cssEasing`. Primitives: `Button` primary solid (pressed `#4338ca`, loading keeps its label and width, disabled grey, no shadow); `MotionPressable` on Reanimated (0.97 / 120 ms, opacity-only with reduced motion, `animateColors`); `Skeleton` on Reanimated (still with reduced motion); `ChipGroup` select motion + haptic; `RadioRow`/`CheckboxRow` one accent selection style + haptic; new `OptionRow`; `Avatar` muted palette + image fade-in; new `EnterView`, `RibbonProgress`, `SuccessCheck`, `SalonLogo`, `DayStrip`, `SlotGrid`, `motionPresets.ts`, `monogram.ts`; `Logo` `variant` `full | wordmark | mark`. Tests: `src/__tests__/components/clientDesignPrimitives.test.tsx`; `docs/mobile/UI_GUIDE.md` §2, §3, §3a.

**A1 — done** (`5f742b83`; covers wired in `39d1c51f`).

- Home: the header is the wordmark (no «Главная», no «CRM СИСТЕМА»), «Войти» on the right while signed out; hero «Запишитесь в салон» + «Ош · онлайн, без звонков»; search «Салон, услуга или адрес»; compact audience toggle (`SegmentedTabs compact`); category chips without a section title; a signed-in client's queue ticket, next visits and «Вы недавно смотрели» (small cards with a monogram); «Салоны» (with the count only when filtered); salon cards per §4.1 (`SalonLogo`, name, `SalonRating` or «Новый салон», ≤ 2 categories, short address, promotions in the promo tone, outline «Записаться», no phone, first six `enter`); card-shaped skeletons; after the list one group «Рядом со мной» / «Салоны на карте» / «Лучшие мастера» (nearby results under it) and one neutral row «Вы владелец салона? Подключить Kezek». The B2B gradient card, the geolocation card and `TopMastersEntry` are gone.
- Business page: the salon's name is the header title (no overline); identity on the page (cover when present, logo 72 or monogram, rating line or «Новый салон», «2 филиала», description with «Ещё»); «Услуги» first (a service in several branches is one row «в 2 филиалах»; a row starts booking with its branch when it is offered in one); «Мастера» as a scrolling row of cards (a card starts booking with that master and branch); «Филиалы» as one group with «Маршрут» (the branch's own 2ГИС/Google/Яндекс link, else the app map) and «Позвонить» icon buttons and the directory links; «Акции» only when there are any (two rows + «Все акции»); «Контакты» for WhatsApp/e-mail/site; one «Записаться». Stat tiles, «Проверенный бизнес», «Онлайн-запись доступна» and the counters are gone. A service row passes its service, preselected on «Услуга» (since A2).
- Promotions: name + rating header, one promo-tone card per promotion (grouped by branch only with several branches), one «Записаться», new empty state «Сейчас акций нет».
- New: `SalonCover` (16:9, cover crop, fade-in, renders nothing without a URL or on error), `SalonRating`, `utils/address.ts` `shortAddress`; client screens Business and Promotions lose the header overline (`clientDetail`). Dictionary keys in `discovery.*` (ru/ky/en), plurals `discovery.business.branchCount` / `inBranches` registered. Tests: `src/__tests__/screens/clientDiscoveryDesign.test.tsx`, updated Home, Business, Parity and Kyrgyz tests.
- **Cover photo — wired** (`39d1c51f`): `useHomeScreenData.mapBusinessDto` maps `cover_url` of `GET /api/mobile/businesses`, `useBusinessPageData` selects `businesses.cover_url`; `SalonCover` draws it on the card and above the salon identity, and renders nothing without one or on a load error. The map card (`businessCoverUrl`) is part of A5.

**A2 — done** (A2a + A2b in one commit `12779603`; D1 order).

- Order: Филиал (skipped with one branch: «Услуга» replaces it, so Back leaves the flow) → Услуга → Мастер → Время → Проверка. Routes keep their names: `BookingStep5Time` is «Время», `BookingStep6Confirm` is «Проверка»; `BookingStep4Date` and `BookingProgressIndicator` are gone.
- Frame (`BookingStepLayout`): header back + «×» only, no footer «Назад»; titles `booking.step.*` (no «1 / 6» overline); `RibbonProgress` «Шаг 2 из 5: Услуга» (4 steps with one branch); one context line salon · branch; footer only on Услуга / Время / Проверка, with `BookingSummary`; step content `enter`.
- Филиал and Мастер move on 180 ms after the tap (`useAutoAdvance`); one selection style (`BookingOptionRow`: accent check / filled checkbox, selection haptic). The salon's live queue entry moved from under the selected branch to under the branch list (and onto «Услуга» when the branch step is skipped); the branch promotion badges left step 1 (the review step still lists them).
- Salon page presets: a service row passes `service` (preselected on «Услуга»); a master card's master skips «Мастер» when they do the chosen services (`skipIfChosen`), else the step asks as before.
- Время: `DayStrip` (days off struck through, a11y «…, нет свободного времени»; the first working day is selected on open; rebook still opens at the nearest free day) over `SlotGrid` grouped Утро / День / Вечер (any master: 3 columns with the master's name under the time). Empty day: «На этот день мест нет» + «Ближайшее: чт, 10 декабря» (one master; the read-only rebook search from the next day, 14 days) or «Следующий день» (any master). Load failure: `ErrorState` under the strip. Footer «Ср, 9 декабря • 10:00–11:00» + «Дальше».
- Проверка: one card Когда / Услуга / Мастер (avatar 32) / Где, each with «Изменить» (`popTo` the step; «Где» only with several branches); «Стоимость» and «Оплата в салоне после визита»; promotions and the sign-in note as before; «Записаться».
- «Вы записаны» (`BookingDoneScreen`, route `BookingDone`, replaces the flow): `SuccessCheck` + success haptic, title after 200 ms, the visit line, salon · master, the status pill from the booking (shared query with the details), «Салон подтвердит запись — мы сообщим.» while «В ожидании»; «Открыть запись» (replace with details), «На главную». A failed create: error haptic + the existing toasts.
- «×»: «Выйти из записи?» / «Выбранное не сохранится.» / «Остаться» · «Выйти» (`booking.exit.*`), only when something was chosen; leaving returns to where the flow started (salon page, Home), not always Home.
- Tests: `src/__tests__/screens/clientBookingFlowDesign.test.tsx` (frame, auto-advance, single branch, presets, summary, time step, review, done, exit; the create call is a mock), updated BookingNavigation, Kyrgyz, Rebook, flow navigation, Business tests. `docs/mobile/UI_GUIDE.md` §4 «A client flow step».
- Left for A9: keys no longer used by the flow (`nav.booking.*`, `booking.progress.*` except `label`, `booking.step1.promotions/promotionFallback`, `booking.step4.dayOff`, `booking.step5.emptyTitle/emptyMessage/chooseOtherDate`, `booking.step2.selectedCount`, `booking.confirm.created`, `booking.step6.business/dateTime`, `cabinet.flowCancel.*`) — check other users (RescheduleSheet uses `booking.step4.dayOff`) before removing.

**A3 — done** (commit «feat(mobile): A3 booking details, «Мои записи», «Для бизнеса» in Profile»).

- Booking details (§4.5): header «Запись» (no overline). The visit on the page, no accent card: status pill, «Чт, 1 января» (`display`), «16:00–17:00» (`title`, tabular), services (2 lines), «60 мин · 1000–1500 сом». Three 64-high tiles on the raised fill — «Маршрут» (when the branch can be mapped), «Позвонить», «WhatsApp» (when the salon has a phone; not for staff or the offline copy). Status track «В ожидании → Подтверждено → Выполнено» (+ «Скидка применена» with a promotion); cancelled → one danger line «Запись отменена», no-show → one neutral line «Клиент не пришёл». Details: «Салон», «Мастер» (avatar 32, initials — the details API has no staff photo), «Филиал» (name + short address, tap → map). Manage at the end: «Перенести запись» (outline) and «Отменить запись» (danger text); cancel confirm «Отменить запись?» / «Салон получит уведомление.» / «Не отменять» · «Отменить запись». Completed: «Оставить отзыв» (primary) + «Записаться снова»/«Повторить запись» (outline); with a review already, the repeat is primary and «Редактировать отзыв» outline. The sticky repeat footer and the action rows are gone; the phone row left the details (the call tile has it). Loading: skeleton hero + 3 tiles + rows; load error: `ErrorState` with «Повторить»; not found unchanged.
- «Мои записи» (§4.6): the Cabinet stack header reads «Мои записи» (tab label still «Кабинет»); the in-page «Мои записи» section title is gone. Next visit: a plain card with a date block (day in `display`, month in genitive: «2 / декабря»), weekday + time, service, salon, «В ожидании» pill when pending. Tabs «Предстоящие | Прошедшие» (counts only when > 0; a11y «Прошедшие записи»). Rows: 48 date block (day + «дек.»), service (1 line), «салон · 20:00–20:30», a pill only when not the tab's default; past completed rows carry «Повторить» (rebook) and «Оставить отзыв»/«Редактировать отзыв» as text actions. The master, address and benefit lines left the rows (they are on the details). «Записаться снова» and «Мои пакеты» come after the list (each still hides when empty, rather than collapsing to a row). Empty upcoming: «Записей пока нет» / «Выберите салон — ближайший визит появится здесь.» / «Выбрать салон». Skeleton: person, next-visit card, tabs, 3 rows.
- Profile: «Для бизнеса» at the end — «Кабинет бизнеса» (owner/manager), «Кабинет сотрудника» (staff), «Подключить бизнес», «Присоединиться к команде»; the admin-on-web caption for a super admin. The cabinet no longer shows these.
- `KeyValueRow` gained `leading`, `detail` and `onPress` (chevron, 44 dp) — docs/mobile/UI_GUIDE.md.
- Tests: `src/__tests__/screens/clientVisitDesign.test.tsx` (hero, tiles → tel/wa.me/directions, track, cancelled/no-show line, branch → map, cancel confirm copy, completed actions order, next-visit card, row pills, «Повторить», empty state, «Для бизнеса»); updated BookingDetails helpers, Cabinet, CabinetParity, CabinetScreenKyrgyz.
- Not changed: the shared status label «Не пришел» (packages/shared-client `getStatusText`, no «ё») — a shared-package fix for the web engineer; the details API has no master photo (initials shown).
- Left for A9: `cabinet.details.business`, `cabinet.details.status`, `cabinet.details.when`, `cabinet.details.duration`, `cabinet.details.price`, `cabinet.card.staffPending`, `cabinet.card.addressPending`, `cabinet.card.paidWithPackage`, `cabinet.card.finalAmount`, `cabinet.overview.when`, `nav.bookingDetails`, `parity.workspaces.alsoHasAccess/forBusiness/forBusinessHint` — check other users first.

**A4 — done** (commit «feat(mobile): A4 sign-in, Verify and WhatsApp in the client design»).

- Sign-in (§4.8): the canvas, no diagonal gradient and no card; the header keeps only «×» (no «Вход» title); KG/RU/EN switcher top-right; the Kezek wordmark (the asset already carries the people mark, so it is drawn once, 48 high); «Вход в Kezek» (`title`) and «Без пароля — через аккаунт, который у вас уже есть.». Methods: Apple's own button (iOS), then 52-high outline buttons with brand icons — «Продолжить с Google / Telegram / WhatsApp» (ky «… менен улантуу»); Telegram and WhatsApp keep only their icon colour. The «Быстрые способы входа» divider and the «Мы восстановим сессию…» helper are gone. Telegram pending: the button spins and «Ждём подтверждения в Telegram…» shows under it with «Отмена» and «Открыть Telegram снова» as text buttons. Errors (Google/Apple failure, Telegram failed/expired): one danger banner above the methods (alert role), the buttons stay enabled; the existing toasts stay. Bottom: «Продолжая, вы соглашаетесь с условиями и политикой конфиденциальности.» with «Условия» / «Конфиденциальность» text buttons (44 dp; the website's /terms and /privacy, as Profile opens them) — two buttons rather than inline links, for the touch target.
- Verify and WhatsApp (visual only): canvas background; WhatsApp opens with its icon over the step line; its error is the same danger banner above the form (was red text at the bottom); the two OTP actions are each half of the row (flex moved onto a wrapper View); code digits tabular; Verify's «Назад» is a text button (one primary per screen). Every hook, request and flow is unchanged.
- Tests: SignInScreen (new hierarchy, banner on a failed Telegram flow with the buttons enabled, legal links), AuthScreensKyrgyz updated; Apple, WhatsApp and Verify tests unchanged and green.
- Left for A9: `auth.signIn.subtitle`, `auth.signIn.helper`, `auth.signIn.methodsCaption`, `colors.auth.shellCardBackground/shellCardBorder/methodsDivider/telegramStateCard*` and the `authNeutral/authTelegram/authWhatsApp` Button variants if nothing else uses them, `nav.signIn` header title (still the screen title for accessibility).

**A5 — done** (commit «feat(mobile): A5 the remaining client screens in the client design»). Scope: MapScreen; TopMasters; QueueJoin, MyQueue, QueueLink; ReviewRequest; Verify and WhatsApp (with A4); BusinessApply, RoleApply, RoleApplication; client empty/error/not-found states and sheets.

- Map: the branch card shows the salon cover (`SalonCover`, 2.4 : 1 inside the card, from `/branches/map` `businessCoverUrl`; nothing without one); the list under the map shows the short address.
- Queue: the active-queue card on Home and the join confirmation are plain cards (no accent fill); «Моя очередь» shows the ticket on the page like the booking details hero, «Мастер готов — подходите» on the success tint; the branch row is name + short address; «Выйти из очереди» is a red text button; numbers tabular.
- «Лучшие мастера»: «Записаться» per master is outline (one filled button per screen rule), place numbers tabular.
- «Как прошёл визит?»: a selection tick on each star tap.
- «Подключить бизнес»: the category choice uses the booking flow's selection style (accent check on the right, colour fade, tick). «Присоединиться к команде»: the salon search shows skeleton rows while loading and a compact error with «Повторить» on failure (was grey text).
- Profile «Удалить аккаунт»: the status loads as a skeleton line (was text).
- Reschedule sheet (booking details): the booking flow's `DayStrip` (days off struck through) and `SlotGrid` (Утро / День / Вечер), skeleton grid while loading, compact `ErrorState` with «Повторить»; the two buttons share the row evenly.
- Checked, unchanged: QueueLink (skeleton then redirect), the booking not-found/load error (`BookingLoadError`), the review sheet, RoleApply, Verify/WhatsApp (A4). DashboardScreen is a workspace tab only (owner/manager), a client cannot reach it — not in scope.
- Tests: MapScreen (cover on the card, none without one), ClientQueueScreens (branch row label); BookingDetails reschedule, apply, rankings, review request, profile suites unchanged and green.
- Left for A9: `booking.step4.dayOff` (the reschedule sheet no longer uses it).

**Sweep — done** (commit «fix(mobile): client sweep — Geist on the last raw text styles»). Searched every client screen (Home, salon, promotions, booking flow, booking details + sheets, «Мои записи», Profile, sign-in/Verify/WhatsApp, map, top, queue, review request, applications) for `LinearGradient` / `gradient.*`, accent or elevated cards, shadows, hex/rgba colours, `ActivityIndicator` page loaders and text styles with a raw size but no `FONT_FAMILY`.

- Fixed: five text styles that drew in the system font — «Мои записи» tab count and the month under the row date, Profile's e-mail address and its warning line, the WhatsApp code hint — now Geist.
- Осталось по-старому (deliberately): the map's «Загружаем карту…» pill keeps a spinner (it waits for the WebView, there is no layout to skeleton); the queue entry in the booking flow (`WalkInQueueEntry`) stays an outlined card (a secondary block next to the steps); the review stars on the booking details are ★ glyphs in the system face (Geist has no ★); the sign-in keeps the Telegram/WhatsApp brand colours on their icons only (`colors.auth.*Border`). No gradients, accent/elevated cards, shadows or literal colours remain on client screens.
- Owner/staff screens were not swept (not client-facing; `Card variant="accent"` and gradients remain in Dashboard, billing, manage booking and staff detail).

**A9 — done** (commit «chore(mobile): A9 remove dictionary keys, styles and colours the redesign left unused»).

- Dictionary keys removed in ru/ky/en (64 each, every one checked for literal, template and concatenated use first): the A2 list (`nav.booking.*`, `booking.progress.*` except `label`, `booking.step1.promotions/promotionFallback`, `booking.step4.dayOff`, `booking.step5.emptyTitle/emptyMessage/chooseOtherDate`, `booking.step2.selectedCount`, `booking.confirm.created`, `booking.step6.business/dateTime`, `cabinet.flowCancel.*`), the A3 list (`cabinet.details.business/status/when/duration/price`, `cabinet.card.staffPending/addressPending/paidWithPackage/finalAmount`, `cabinet.overview.when`, `nav.bookingDetails`, `parity.workspaces.alsoHasAccess/forBusiness/forBusinessHint`), the A4 list (`auth.signIn.subtitle/helper/methodsCaption`) and the old Home copy (`booking.home.heroTitle/heroSubtitle/searchPlaceholder/categoriesTitle/categoryLabel/emptyFiltered*/resetFilters/recentTitle/openMap/nearbyTitle/nearbyFind*/nearbyRefresh/nearbySearching`, `booking.home.a11y.phone`).
- Kept: `nav.signIn` (the screen's accessible title), the `booking.home.*` keys Home still reads, the `authTelegram` Button variant (Profile «Подключить Telegram» and the Telegram link sheet still use it).
- Removed: Button variants `authNeutral` and `authWhatsApp`; `colors.auth` shell/card/divider/Google/state-card/WhatsApp-fill tokens (only the Telegram button colours and the WhatsApp icon colour remain); unused styles `muted` (account deletion) and `skeletonTile` (booking details). `themeContrast.test.ts` checks the Telegram button over `surface.card` (same value as the old shell card).
- Not removed: `gradient`/accent-card uses on owner and staff screens (Dashboard, billing, manage booking, staff detail) — outside the client redesign.

**Status: the client redesign of the app (A0–A5, sweep, A9) is complete in code; everything above is verified with tests only.** Next: the lead's single EAS build and the «Проверка на устройстве» list below.

### Проверка на устройстве

One build at the end of the redesign; tick each line. «RM» = Android Settings → Accessibility → «Remove animations» (reduced motion). Check every client screen in ru and in ky (Kyrgyz runs 20–40 % longer) and at 130 % font size where a line says so.

- [ ] A0 — The app starts without a red screen: Reanimated 4 + worklets native modules load (New Architecture). A crash here blocks everything below.
- [ ] A0 — Geist is the font: compare a section title and a button label with the system font (Geist has a flat-topped «t», round «е»); Kyrgyz «ң ө ү» and «ё» render in Geist, not in a fallback face.
- [ ] A0 — Weights: headline 600, body 400, buttons 600, display 700 look different from each other (one XML family with 400–700).
- [ ] A0 — Primary buttons are solid indigo with white text on client, staff and owner screens (e.g. Home actions, staff «Создать запись», owner forms); pressed = darker indigo; disabled = grey.
- [ ] A0 — A loading primary button (sign-in, save) keeps its width; the spinner sits left of the label and is not clipped on a small button.
- [ ] A0 — Press feedback: buttons, rows and cards shrink slightly on press-in. RM on: no shrink, a light dim instead.
- [ ] A0 — Chips (Home categories, staff filters): selecting fades the fill, the check pops in, a light haptic tick. RM on: colour change only, still the tick.
- [ ] A0 — Haptics: the tick is felt on a physical phone (emulator only logs it). No crash on a device with haptics disabled in system settings.
- [ ] A0 — Skeletons pulse while loading; RM on: they stay still.
- [ ] A0 — Avatars without a photo: muted fill with light initials (no saturated teal/orange discs); with a photo it fades in without a jump.
- [ ] A0 — Staff/owner checkbox and radio rows (e.g. booking create, settings): selected = filled indigo with a check.
- [ ] A0 — Risk: screens that put `flex` on a `Button` or `MotionPressable` style (inner view) still lay out as before.
- [ ] A1 — Home header: wordmark left (sharp, not stretched), «Войти» right when signed out and gone when signed in; no «Главная» title.
- [ ] A1 — Home first screen at 1080×2400: hero, search, audience toggle, chips and the top of the first salon card are visible without scrolling (signed out). Signed in: the next visit card does not push salons more than one card down.
- [ ] A1 — Audience toggle is a small inline control; the selected side is filled; tapping the other side switches the list. First visit: the «Кому подбираем салоны?» card still appears.
- [ ] A1 — Salon card: monogram (first letter, muted colour) when no logo; logo fades in when there is one; «Новый салон» in grey text, or «★ 4.8 · N отзывов»; no phone; address one line; «Записаться» opens the flow, the rest of the card the salon page.
- [ ] A1 — Cover: a salon **with** a cover shows a 16:9 photo at the top of its card and above the salon page identity (cropped, not stretched, fades in); a salon **without** a cover looks finished (logo/monogram layout, no empty box). Wired since `39d1c51f`; «Тестовый бизнес 2» has a cover on prod.
- [ ] A1 — First load: cards rise in one after another (first six); pull-to-refresh does not replay it. RM on: they only fade.
- [ ] A1 — Loading (slow network): three card-shaped skeletons. Offline: the error with «Повторить», not an empty list. Filter with no result: «Ничего не нашли» + «Сбросить фильтры».
- [ ] A1 — After the list: «Рядом со мной» asks for location on tap; denied shows the warning line; allowed lists branches with distance under the group. «Салоны на карте» opens the map, «Лучшие мастера» the top. «Вы владелец салона?» opens the application.
- [ ] A1 — Kyrgyz: Home hero, card lines, «Салондор картада», «Салондун ээсисизби?» do not clip; at 130 % font the card button and the chips still fit.
- [ ] A1 — Salon page: header title = salon name (long name truncates in the header, wraps to two lines in the identity); no stat tiles; «Ещё» under a long description expands it; services first with prices aligned right in tabular digits.
- [ ] A1 — Salon page taps: a service offered in one branch opens the flow at that branch; a master card opens the flow with that master; «Маршрут» opens 2ГИС/Google/Яндекс (or the app map without a link); «Позвонить» opens the dialler; «Все акции» opens Promotions.
- [ ] A1 — Salon page in ky at 130 %: «Маршрут»/«Позвонить» buttons stay 44×44 and do not squeeze the branch name into one letter per line; master cards keep names on two lines.
- [ ] A1 — Promotions: warm orange icons and benefit line; empty salon shows «Сейчас акций нет» with «Записаться»; one footer button only.
- [ ] A2 — Booking header on every step: back arrow, the step title («Услуга», not «Выбор услуги», no «2 / 6»), «×» on the right; no «Назад» button at the bottom.
- [ ] A2 — Ribbon progress: a 3 dp line under the header, the filled part in the logo gradient (amber → magenta → violet), the rest a hairline; it grows step by step. TalkBack reads «Шаг 2 из 5: Услуга». RM on: no growth animation, the right length at once.
- [ ] A2 — Salon with one branch: «Записаться» opens «Услуга» directly (progress «Шаг 1 из 4»); Back from it leaves the flow. Salon with two branches: «Филиал» first; tapping a branch shows the check and moves on after a short beat (~0.2 s), with a selection tick.
- [ ] A2 — From the salon page: a service row opens «Услуга» with that service already ticked; a master card opens «Услуга» and, after «Дальше», goes straight to «Время» with that master (back from «Время» returns to «Услуга»).
- [ ] A2 — «Услуга»: filled indigo checkboxes; the footer reads «2 услуги · 90 мин · 600 сом» and updates as services are ticked; «Дальше» grey until one is chosen. ky: «2 кызмат · 90 мин · 600 сом» fits on one line at 100 %, wraps cleanly at 130 %.
- [ ] A2 — «Мастер»: «Любой мастер» first with «Покажем всё свободное время»; tapping a master moves on to «Время». ky title «Чебер», «Каалаган чебер».
- [ ] A2 — «Время» day strip: chips 56 × 64, weekday + number, month only on the first chip and on the 1st; the first working day is **filled** (selected) on open; days off show the number struck through in grey and cannot be tapped; no «Выходн…» truncation in ru or ky. Scrolls sideways; the selected day is in view.
- [ ] A2 — «Время» slots: groups «Утро / День / Вечер» (ky «Эртең менен / Күндүз / Кечинде»), 4 per row, 44 high, digits aligned; a tap fills the slot, ticks, and the footer shows «Ср, 9 декабря • 10:00–11:00» with «Дальше» enabled. «Любой мастер»: 3 per row with the master's name under the time, not clipped.
- [ ] A2 — «Время» empty day: «На этот день мест нет» and, for one master, «Ищем ближайшее свободное время…» then «Ближайшее: чт, 10 декабря» (tap selects that day) or the two-weeks line; for any master «Следующий день». Offline: the error with «Повторить» under the strip, the strip still usable.
- [ ] A2 — «Записаться снова» from the cabinet still opens «Время» at the master's nearest free day with the green line; without a master, «Мастер» with the warning.
- [ ] A2 — «Проверка»: one card Когда / Услуга / Мастер (photo) / Где with «Изменить» on each (44 × 44 target); «Изменить» returns to that step with the other choices kept, and «Дальше» brings you back; «Стоимость … сом» and «Оплата в салоне после визита»; one «Записаться». ky at 130 %: «Өзгөртүү» does not squeeze the values.
- [ ] A2 — Create a booking on a **test salon only** (never a real salon on prod): «Вы записаны» appears with the ring and check animating (RM on: fade only), a success vibration, the visit line, salon · master, «В ожидании» + «Салон подтвердит запись — мы сообщим.» (or «Подтверждено» for an auto-confirming salon). «Открыть запись» opens the details; Back from them returns to the salon page, not the flow. «На главную» opens Home. Cancel that test booking afterwards.
- [ ] A2 — A failed create (e.g. airplane mode on «Проверка» → the offline banner; or a slot taken meanwhile): an error vibration and the existing error toast; the flow stays.
- [ ] A2 — «×» with nothing chosen leaves at once; with a choice it asks «Выйти из записи?» with «Остаться» / «Выйти»; «Выйти» returns to the salon page (or Home if the flow started there). Android hardware Back on «Вы записаны» returns to the salon page.
- [ ] A2 — Signed out on «Проверка»: «Войти и записаться» opens sign-in and returns to «Проверка» with the choices kept.
- [ ] A3 — Booking details header reads «Запись» (ky «Жазылуу»), no small overline above it.
- [ ] A3 — Upcoming booking: no coloured hero card; the pill, «Чт, 1 января» large, the time under it with even digits, services (2 lines max), «60 мин · … сом» grey. ky at 130 %: the date and «мүн» line wrap without clipping.
- [ ] A3 — Three equal tiles under the hero (64 high, same grey fill, no colour per tile): «Маршрут» opens the map app with directions, «Позвонить» the dialer with the salon number, «WhatsApp» the chat. A salon without a phone shows only «Маршрут»; a branch without a location shows no «Маршрут». TalkBack reads «Позвонить в салон», «Написать в WhatsApp».
- [ ] A3 — Status track: a pending booking shows «В ожидании» done and «Подтверждено», «Выполнено» open; confirmed fills two. A **cancelled** booking shows one red-tinted line «Запись отменена» instead of the track; a no-show «Клиент не пришёл» (neutral).
- [ ] A3 — Details rows: «Салон», «Мастер» with a 32 avatar (initials), «Филиал» with the short address under the name and a chevron; tapping «Филиал» opens the map.
- [ ] A3 — «Перенести запись» (outline) opens the existing reschedule sheet; «Отменить запись» (red text) asks «Отменить запись? / Салон получит уведомление.» with «Не отменять» / «Отменить запись»; «Не отменять» keeps the booking. Cancel only a test booking on a test salon.
- [ ] A3 — A completed visit: «Оставить отзыв» (filled) then «Записаться снова» (outline) at the end; the review sheet opens; after a review, «Записаться снова» becomes filled and «Редактировать отзыв» outline.
- [ ] A3 — Booking details loading: skeleton of the hero and three tiles (no spinner); airplane mode on a fresh open: the error with «Повторить» (or the offline copy banner if the cabinet cached it).
- [ ] A3 — Cabinet tab: header «Мои записи», tab label still «Кабинет»; the person row on top opens Profile.
- [ ] A3 — Next visit card: date block on the left (day large, «декабря» under it; ky «декабрь»), weekday + time, service, salon; «В ожидании» pill only for a pending booking; tapping opens the details.
- [ ] A3 — Tabs «Предстоящие | Прошедшие» (ky «Алдыда тургандар | Өткөндөр»): a count bubble only when the tab has bookings; labels do not clip in ky at 130 %.
- [ ] A3 — Rows: 48 date block (day + «дек.»), service on one line, «салон · 20:00–20:30»; upcoming rows show a pill only for «В ожидании»; past rows only for «Отменено» / «Не пришёл». A past completed row has «Повторить» (opens the booking flow at «Время» with the same master) and «Оставить отзыв».
- [ ] A3 — Empty upcoming (a fresh account): calendar icon, «Записей пока нет», «Выберите салон — ближайший визит появится здесь.», «Выбрать салон» opens Home.
- [ ] A3 — «Записаться снова» and «Мои пакеты» blocks come after the bookings list (when they have content); a packages read failure shows its own error and the bookings stay.
- [ ] A3 — Profile: at the very end, one group «Для бизнеса» with «Подключить бизнес», «Присоединиться к команде» (and «Кабинет сотрудника» for a master, «Кабинет бизнеса» for an owner); the cabinet screen no longer shows them.
- [ ] A4 — Signed out → Cabinet → «Войти»: the sign-in opens on the dark canvas (no purple-pink diagonal, no card), «×» top-left, KG/RU/EN top-right, the Kezek wordmark, «Вход в Kezek», one grey line «Без пароля — …». No «Быстрые способы входа» divider.
- [ ] A4 — Methods: on Android Google, Telegram, WhatsApp as equal 52-high outline buttons with their icons (Telegram blue plane, WhatsApp green); on iOS Apple's black/white button first. ky at 130 %: «Telegram менен улантуу» fits or shrinks slightly, never clips.
- [ ] A4 — Google sign-in with the owner-approved Google account (pick it, never type a password): the button spins, the browser returns, the app signs in as before.
- [ ] A4 — Telegram: tap → Telegram opens; back in the app the Telegram button spins with «Ждём подтверждения в Telegram…» under it and «Отмена» / «Открыть Telegram снова»; «Отмена» stops it. Let it expire: a red banner above the buttons, all buttons still tappable.
- [ ] A4 — Bottom caption «Продолжая, вы соглашаетесь…» with «Условия» and «Конфиденциальность»: each opens the website page in the browser.
- [ ] A4 — WhatsApp screen: canvas, the WhatsApp icon over «Введите номер…»; a wrong number or a rate limit shows the red banner at the top (not text at the bottom); on the code step «Изменить номер» and «Отправить снова (N)» share the row evenly; the code digits do not jump.
- [ ] A4 — Email/phone Verify (if reachable): canvas background, one filled «Подтвердить», «Отправить снова» and «Назад» as text buttons.
- [ ] A5 — Map: tap a marker of a salon **with** a cover («Тестовый бизнес 2»): the photo tops the card (cropped, fades in); a salon **without** a cover shows no empty box. The list under the map shows short addresses (no «Кыргызстан, …»).
- [ ] A5 — Queue: join a live queue at a **test** salon: the confirmation card is grey (no indigo fill); «Моя очередь» shows the number large on the page; when called, a green-tinted block «Мастер готов — подходите»; «Филиал» row = name + short address; «Выйти из очереди» is red text and asks before leaving. Home's queue card is grey with even digits.
- [ ] A5 — «Лучшие мастера»: each «Записаться» is an outline button that fits in ky at 130 % («Жазылуу»), place numbers aligned.
- [ ] A5 — «Как прошёл визит?» (a review link): each star tap ticks (physical phone); the stars stay 44 dp.
- [ ] A5 — «Подключить бизнес»: the category rows show an indigo check on the right when chosen (grey circle otherwise), colour fades, tick on tap. «Присоединиться к команде»: typing a salon name shows skeleton rows, then results; offline shows «Повторить».
- [ ] A5 — Booking details → «Перенести запись»: the sheet has the same day strip as the booking flow (days off struck through) and times grouped Утро / День / Вечер; skeleton cells while loading; offline shows the error with «Повторить»; «Не переносить» / «Перенести» share the row; moving a **test** booking works as before.
- [ ] A5 — Profile → «Удалить аккаунт»: a grey skeleton line while the status loads, then the usual block.
- [ ] Sweep — «Мои записи» tab count and the small month under a row date, Profile's e-mail address line and the WhatsApp code hint are in Geist like the text around them (not the system font).
- [ ] A9 — Profile → «Подключить Telegram» still shows the blue-tinted Telegram button with light-blue text; the Telegram link sheet's button too. No missing-text keys (raw `booking.…` strings) anywhere in the client screens in ru, ky and en.
- [ ] Cover (owner) — Owner → «Настройки»: the «Обложка салона» block is under «Описание и фото салона»; without a cover a 16:9 frame says «Обложки пока нет», with one it shows the photo cropped around the centre (not stretched).
- [ ] Cover (owner) — «Загрузить обложку» opens the photo library **without** a crop screen (Android and iOS); a camera photo uploads with «Загружаем N%» under the hint and then «Обложка сохранена»; the preview updates without leaving the screen.
- [ ] Cover (owner) — Android 13+/iOS photo permission: the system picker opens on first use (no crash when the user picks nothing or denies); a HEIC photo on iPhone arrives as JPEG (expo-image-picker converts it) and is accepted.
- [ ] Cover (owner) — A very large photo (> 5 MB after quality 0.8, e.g. a 50 MP camera) shows «Фото должно быть не больше 5 МБ» before any upload; a small screenshot-size image (< 640 × 360) shows «Обложка слишком маленькая…».
- [ ] Cover (owner) — «Заменить обложку» swaps the photo; «Удалить обложку» clears it back to the empty frame; reopening «Настройки» shows the saved state. A manager (not the owner) does not reach the block (the screen answers «нет доступа»).
- [ ] Cover (owner) — Kyrgyz at 130 %: «Мукабаны алмаштыруу» / «Мукабаны өчүрүү» wrap on one row or two without clipping; the hint is readable.
- [ ] Cover (owner → client) — After the owner uploads, the salon's card on Home and the salon page show the new cover after a pull-to-refresh; after removal they fall back to the logo layout.

## Status — website packages (resumed 2026-12-08)

Order: W1 → W2 → W3a/W3b → W4 → W5 (+ auth pages) → W6 → sweep → W9. Each push deploys to kezek.vercel.app, so each pushed package is complete on its own.

- **W0 web foundation — done** (commit «feat(web): client design foundation (W0)»). The shared primary button is solid `#4f46e5` with white text in light and dark (D2), on every page including dashboard and staff; a loading button keeps its label. `globals.css` has the client tokens (`--accent-fill`, `--accent-on-fill`, `--accent-text`, `--selected-*`, `--promo-*`, `--surface-raised`, `--brand-ribbon`, `--radius-card/control/logo/sheet`), the direction's dark surfaces, and CSS-only motion (`kz-enter` with `--kz-i` stagger, `kz-fade-in`, `kz-sheet-in`, `kz-press`, `kz-select`, `kz-tabular`, keyframes `kz-pop` / `kz-check-draw`) on `--motion-*` tokens that `prefers-reduced-motion` collapses. New primitives in `apps/web/src/components/ui/`: `SalonLogo`, `RibbonProgress`, `SuccessCheck`, `SegmentedControl`, `DayStrip`, `SlotGrid` (tests: `apps/web/src/__tests__/components/ClientDesignPrimitives.test.tsx`). No page uses the primitives yet. All 11 visual baselines pass unchanged (Playwright v1.58.0 container, own local stack).
- **W1 shell and home — done.** Flat header with the wordmark (`public/logo-wordmark.png`); below 1024 px a burger panel (account, cabinets, language, sign-in/out), so nothing overflows at ~800 px; from 1024 px language switch, «Мои записи» and one account menu (`RoleAndBusinessSwitcher`) with the cabinets and «Выйти». `StaffCabinetButton` / `PersonalCabinetButton` removed. Home: title, search, category chips, audience row, then «Салоны» right away (salon visible on the first phone screen); template blocks and the promotions query gone; `SalonCard` = 16:9 `SalonCover` when the salon has one, logo/monogram + name, rating or «Новый салон», categories · branch count, short address (`lib/shortAddress.ts`), outline «Записаться»; «Салоны на карте» / «Лучшие мастера» rows and the business row at the end. Footer flat; Telegram reminder a one-line row only on `/cabinet*` and `/booking/*`.
- **W2 salon page and promotions — done.** `/b/[slug]`: identity (logo, name, «★ 4.8 · 12 отзывов» or «Новый салон», short address or «N филиалов»), description with «Ещё», grouped service rows opening booking with `?branch&service`, masters (`PersonAvatar`) opening booking with `?branch&staff`, branches with route and call icons, up to two promotions + «Все акции», one primary «Записаться» (desktop side card / phone sticky bar). `/b/[slug]/promotions`: promo cards (benefit in promo tone, conditions, branch, «до …»), empty state, one primary action.
- **Salon covers — wired (owner, 2026-12-08).** `components/ui/SalonCover.tsx` per «Обложка салона»: a 16:9 `object-cover` box that fades the photo in over a raised surface, lazy except the first home card and the salon page hero, and renders nothing without a cover or on a load error (the logo/monogram layout stays, never an empty box). Home cards read `cover_url` from the `businesses` query (photo on top, logo next to the name as before); `/b/[slug]` reads `biz.cover_url` and puts the photo above the identity. `/map` cards (`businessCoverUrl`) follow in W6.
- **W3a/W3b booking flow — done (one package).** `/b/[slug]/booking` is the D1 flow Филиал (skipped with one branch) → Услуга → Мастер → Время → Проверка in `app/b/[slug]/flow/*`: sticky header (back, step title, «×»), ribbon progress, salon · branch context line, step content entering with `kz-enter`, sticky footer with the summary and one full-width primary. Branch and master advance by themselves (180 ms); services are a multi-select with «Дальше»; only services someone at the branch performs and only masters doing every chosen service are offered (`bookingSelection.ts`, the app's rules); «Любой мастер» only with more than one master. «Время» = 30-day `DayStrip` (days without work disabled when the schedule is known) + `SlotGrid` grouped Утро/День/Вечер; it opens on the master's nearest free day, an empty day offers «Ближайшее: …» / «Следующий день». «Проверка» is the only confirmation (rows Когда / Услуги / Мастер / Где with «Изменить», price, «Оплата в салоне после визита», promotions); `BookingConfirmModal` and the old step components are removed; guest/auth modals unchanged. A create lands on `/booking/[id]?created=1` with «Вы записаны» (`SuccessCheck`, when line, salon · master, status, «Салон подтвердит запись — мы сообщим.» while pending, «Открыть запись» / «На главную») above the details. «×» with a choice asks «Выйти из записи?». «Записаться снова» links open `step=4` (old `step=5` links still land on «Время»). Booking RPCs, slot loading and API contracts unchanged. Deferred to W4: the rest of `/booking/[id]` (still the old card below the success block).
- **W4a booking details — done.** `/booking/[id]` per §4.5: «Запись» title, hero on the page (status pill, «Пт, 11 декабря», time, services, «30 мин · 500 сом»), quick actions «Маршрут» (Google Maps directions to the branch coordinates or address), «Позвонить» (`tel:`) and «WhatsApp» (`wa.me`) from `businesses.phones[0]`, shown only when there is a place or a phone; status track В ожидании → Подтверждено → Выполнено, one line for «Запись отменена» / «Клиент не пришёл»; details rows Салон (→ `/b/[slug]`), Мастер (avatar), Филиал (address → map); promotion / package rows. The booking's client manages it here now: «Перенести запись» (the cabinet `RescheduleDialog`) and «Отменить запись» with «Отменить запись? Салон получит уведомление.» / «Не отменять» (the existing cancel API), both only while `clientBookingActions` allows; a completed visit offers «Оставить отзыв» / «Изменить отзыв» (`ReviewDialog`) and «Записаться снова» (step=4). Staff readers get the staff notice and no actions; the guest receipt keeps «свяжитесь с салоном». After the booking flow «Вы записаны» stands in for the hero. Same data read through RLS (more columns), no API change. Found for the sweep: `max-w-xl` is 88rem in this theme (`--container-xl`), so pages that use it for a narrow column are full width.
- **W4b cabinet — done.** `/cabinet` per §4.6: no gradient, a narrow column, «Мои записи · Профиль» as a pill; «Следующий визит» card (date block, time, services, salon, «В ожидании» only when it applies) → `/booking/[id]`; segmented «Предстоящие · N | Прошедшие · N» (the count only when there is one); compact rows (date block, services, «салон · время», a status pill only when it says something) that open the booking, so reschedule/cancel/review now live on the booking page (W4a) and `BookingCard` / `MapDialog` / `repeatBookingHref` are gone; a paid past visit has «Повторить» (the server rebook link, otherwise the same step=4 link). Empty upcoming: «Записей пока нет» + «Выбрать салон». «Мои пакеты», staff invitations and the signed-out «Войти» moved to the tokens (skeleton instead of «Загрузка пакетов...», 44 px controls). The other-roles banner shows on the profile tab only until W6 replaces it with «Для бизнеса».
- **W5 sign-in and auth pages — done.** `/auth/sign-in` per §4.8: no gradient, card or benefits panel; a 400 px column with the Kezek mark, «Вход в Kezek» and «Без пароля — через аккаунт, который у вас уже есть.» (the app's copy); 52 px outline methods with brand icons in the app's order — Google, Telegram, WhatsApp — then Яндекс, which the website keeps (the app has no Yandex; removing a working sign-in method is the owner's call); the legal line with links to `/terms` and `/privacy`; errors as a danger banner above the methods, which stay enabled. The Telegram bot sign-in keeps its dialog (code + QR, a phone may not be at hand on the web) with a spinner on «Ждём подтверждения…» and «Отмена» under it; the Telegram widget fallback is Telegram's own iframe. `/auth/verify`, `/auth/verify-otp`, `/auth/whatsapp`, `/auth/post-signup`, the auth loading screen and `FullScreenStatus` (auth callbacks, sign-out, business pick) use the same column and tokens. `/auth/verify-email`, `/auth/reset-password` and `/auth/update-password` only redirect to sign-in, nothing to draw. The auth layout no longer nests a second `<main>`. The old sign-in keys (`auth.benefits.*`, `auth.stepsHint`, `auth.firstTime.*`, `auth.title`/`subtitle`/`google`/`yandex`/`whatsapp`) are removed.
- **W6a cabinet profile, queue, select pages, review request — done.** `/cabinet/profile`: no card around the cards and no gradient icon; skeleton sections while it loads; the «У вас также есть доступ к…» banner is gone and «Для бизнеса» ends the profile as one group (the app's `CabinetWorkspacesBlock`): «Кабинет бизнеса» / «Кабинет сотрудника» / «Админ-панель» when the account has them, then «Подключить бизнес» (`/business/apply`) and «Присоединиться к команде» (`/business/role-apply`). Profile, review and notification controls use the tokens (checkboxes 20 px in 44 px rows, the review dialog's fields and buttons). `/select-cabinet`: one list group on the canvas; `/select-business`: no gradient mark or heavy shadow; `/r/[token]`: token field and stars. Nested `<main>` removed on these pages; `max-w-lg`/`max-w-xl` (72/88 rem here) replaced with fixed widths. `/cabinet/queue` already used the tokens.
- **W6b map and top — done.** `/map`: branch cards carry the salon cover (`SalonCover` from `businessCoverUrl`, which `/api/branches/map` already returned) and use the card radius and tokens; «Записаться» is the solid primary, «Ближайший ко мне», «На карте» and «К списку» are outline; no gradients, heavy shadows or blur; the list/map switch has 44 px segments. The Yandex balloon keeps its own white popup markup. `/top`: one list group of masters with `PersonAvatar`, «★ 4,8» in the text colour and a solid «Записаться»; empty states as plain token cards; no nested `<main>`.
- **W6c pricing and legal — done.** `/privacy`, `/terms`, `/data-deletion`, `/legal/business-offer`, `/legal/tariff-rules`: one 48 rem reading column on the canvas, a bordered card only from `sm` up (no card on phones), no shadow; section bars in indigo, gradient «Вернуться на главную» / «Тарифы и цены» buttons and the indigo/yellow/blue/amber notes replaced by the solid primary, outline and token notes (`--surface-raised`, `--status-warning-soft`); 44 px back links. `/pricing`: no gradient page background or nested `<main>`; `PlanCards` is shared with the dashboard billing page and already used the tokens, so it is unchanged.
- **W6d business pages, system pages and banners — done.** `/business/apply`, `owner-apply`, `role-apply`, `staff-apply`, `/network-check`, the 404 page and the route error screen (`app/_components/ErrorDisplay`): no nested `<main>`, fixed rem columns (the theme's `max-w-xl/2xl` are 88/96 rem), cards only from `sm` up, solid primary / outline actions with 44 px targets, status colours from tokens. The name reminder banner is a compact token row like the Telegram one; its link now opens `/cabinet/profile` (where the name is edited) instead of `/cabinet`. `SignOutButton` default style uses tokens.
- **Sweep — done.** Client routes grepped for `bg-gradient`, `radial-gradient`, gray/indigo/pink utility colours and nested `<main>`; fixed: the booking form error button (gradient → solid primary), `/booking/[id]` not-found text, `ReviewRating` / `RankingBadgeChip` badges, `LegalMarkdown` (legal drafts), `BusinessNotReady` / `BusinessPageState` widths, nested `<main>` in the booking flow frame, `/booking/[id]`, `/b/[slug]/booking`, `/b/[slug]/promotions` and `/auth/callback-mobile`. **Осталось по-старому:** HTML of the Yandex map balloon on `/map` (inline styles inside the map widget); components used only in the workspace, dashboard, staff or admin (`components/ErrorDisplay`, `ProgressBar`, `DatePickerPopover`, `RankingCards`, `QRCodeGenerator`, `WorkspaceNavigation`, `InvoiceDocument`) and `/api-docs` — out of the client scope.
- **W9 web clean-up — done.** 250 dictionary keys that no web source, test, script or server message mentions (literal, template-prefix or plural base) removed from ru/ky/en in the client groups: `booking` 72 (old step/summary/nav/calendar copy, `booking.details.manageHint` / `cancelHint`), `cabinet` 53 (`cabinet.bookings.card.*`, old tabs/subtitles/timeline, `cabinet.map.*`), `home` 44 (old hero, search, results and business blocks), `business` 45, `header` 14, `auth` 10, `clientQueue` 5, `common` 4, `ratings` 3. Unused `.type-display` utility and its variables removed from `globals.css`. Gradient classes on client pages were removed in W6d and the sweep. **The website redesign (W1–W9) is complete.**
- **Design review fixes (2026-12-08).** `/booking/[id]` not found: «Запись не найдена» + one line + «Мои записи» / «На главную» in the 404 shape (was red «Бронь не найдена» with the raw id). Desktop header «Войти» is outline, so the page keeps one filled button. Booking flow: branch and master rows no longer repeat «Новый» on every row (`hideWhenNew`, app `RatingBadge` the same); the ribbon progress no longer runs past the content edge. `/top`: no empty «Период» select before the first results. `/map`: title «Салоны на карте» (as on home), no «● N мест для записи» pill, list counter or position numbers, short addresses, card «Записаться» outline («На карте» ghost), 16 px gutter. `/business/apply` (signed out): title, one sentence, «Войти и продолжить» — no lock tile or checkmark tiles, no «Авторизация». Footer: client links first, «Салоны на карте», «Присоединиться к команде» (was «Заявка в бизнес»), the copyright no longer wraps on desktop.

---

## Направление C — «Ритм»

**Status:** to build, written 2026-12-08. The owner chose direction C from the phase-1 prototypes and accepted its flow change (services are chosen on the salon page, then «Выбрать время»). **Spec:** [Client design direction](CLIENT_DESIGN_DIRECTION.md) (C version; section numbers below refer to it). **Rules while coding:** `.claude/skills/kezek-client-design/SKILL.md`; **quality bar:** `.claude/skills/kezek-award-design/SKILL.md` (every package reports the rubric table for its screens, any score below 8 is not done).

### Order and owners

```text
S  server data (web engineer) ──────────────┐
W1 web tokens+primitives ─┐                  ├─► W2 home ─► W3 salon ─► W4 flow ─► W5 visit+cabinet ─► W6 rest ─► W9
M1 app tokens+primitives ─┘                  └─► M2 home ─► M3 salon ─► M4 flow ─► M5 visit+cabinet ─► M6 rest ─► M9
```

- **S first** (web engineer), in parallel with W1 and M1, which need nothing from S. W2/M2 need S1–S5; W3/M3 need S3; W4/M4 need S4.
- **Shared rule: app and site ship the same screen in the same package number.** W*n* and M*n* implement the same direction sections with the same copy and shapes; a pair is done only when both are on `main` and were compared side by side (screenshots at 375 px web vs the app render/emulator shot), ru and ky. Neither engineer starts package *n*+1 before their own package *n* is on `main`; they may run ahead of each other by at most one package.
- Owner rules still apply: no EAS builds mid-batch (the app is verified by tests until the lead's one build at the end, then «Проверка на устройстве — направление C» below); every web push deploys to prod, so each W package must be complete on its own; no e2e or create-booking tests against prod except on the test salons; never create bookings on real salons.
- File ownership: a package edits only its listed files; tokens and `components/ui/*` belong to W1/M1; dictionary keys go to the namespace files named per package; dead keys are removed in W9/M9 only.

### Decision gates (lead, before W1/M1 merge)

- **DC1 — ink primary and graphite surfaces everywhere.** C replaces the shared primary `Button` (indigo since D2) with ink and the app's blue-black surfaces with graphite (direction §2.1). That restyles staff and owner screens too. **Recommendation: yes** — one button language and one dark palette per app; two palettes side by side read as a bug. Fallback: a `variant="ink"` and C surfaces scoped to client screens (more code, visible seams on shared components like `Toast`, `ConfirmDialog`).
- **DC2 — app light theme.** C is designed light-first on the web; the app stays dark-only in these packages. A light app needs theme-aware styles on every screen (today `StyleSheet`s read static `colors`). **Recommendation:** a separate project after M9, with the light column of direction §2.1 as its target. Not part of this plan.
- **DC3 — package S migration on prod.** S adds SQL functions (schema), which needs the owner's go-ahead before it is applied to prod (memory: prod data is test data, schema is not). Locally and in CI it runs freely.

### Package S — server data for C (web engineer, first)

**Goal:** the data C shows (nearest free time, the day strip, free-slot counts per day, specialty tiles, open/closed, promo flag) from one source that **never shows a time the booking flow would not offer**.

**The one rule that keeps home, the salon page and the time step in agreement.** Every start time S returns comes from the **same slot resolvers the time step calls**, with the same inputs, step and lead time:

| Time-step input | Resolver the flow calls (`useSlotsLoader.ts`, `useBookingStep5Slots.ts`) | S must call |
| --- | --- | --- |
| one service | `get_free_slots_service_day_v2(biz, service, day, per_staff, 15, staff)` (via `get_free_slots_page_v1` for «Любой мастер») | the same, per master |
| several services | `get_free_slots_complex_day_v1(biz, branch, staff, day, Σ duration_min, 15, per_staff)`; masters limited to those who do every service (`_staff_performs_service`, as `get_free_slots_page_v1` with `p_service_ids`) | the same, per master |
| no service yet (home, salon panel) | — | per master *m*: `get_free_slots_complex_day_v1(biz, branch, m, day, D_m, 15, …)` where `D_m` = the shortest `duration_min` among the eligible services *m* performs at the branch (`_staff_performs_service`). Then every start shown is a real start of that shortest service with master *m*, so the time step for that service shows it too. |

Common to all: step 15 min; `businesses.tz` (default `Asia/Bishkek`); masters `is_active`, not in `private.online_hidden_staff(biz, null)` (S computes **as an anonymous visitor**, so a cached answer is the same for everyone); only starts with `start_at > now() + 30 min` (`filterSlotsByContext` `minStart`; put the 30 into one exported constant `BOOKING_MIN_LEAD_MIN` in `packages/core-domain/src/schedule` and use it in both clients and S); only slots whose branch is the requested branch. «Eligible services»: `active`, at that branch, matching `specialty` (`services.specialty_id` → `specialties.slug`) and `audience` (`services.audience in (<audience>, 'all')`) when given. **Guarantee:** no false positives — a time S shows is a time the flow offers at that moment. S may show *fewer* times than the flow only when a branch has more than 12 bookable masters (the per-branch cap below); document that in the contract.

#### S1 — SQL: `public.get_public_branch_starts_v1`

New migration `supabase/migrations/<ts>_public_availability.sql`:

```text
public.get_public_branch_starts_v1(
    p_branch_id      uuid,
    p_from           date,               -- business-local date
    p_days           integer,            -- 1..14
    p_service_ids    uuid[]  default null,  -- 1..20 exact services (time-step semantics); wins over specialty
    p_specialty      text    default null,  -- specialties.slug
    p_audience       text    default null,  -- 'women' | 'men' | null
    p_staff_id       uuid    default null,  -- one master; null = every eligible master (cap 12, ordered by staff.id)
    p_stop_at_first  boolean default false  -- stop after the first day that has a start (nearest-time lookahead)
) returns table(day date, start_at timestamptz, staff_id uuid)
```

- `security definer`, `set search_path = public, pg_temp`, `stable`; grants to `anon, authenticated, service_role` like the slot functions; `statement_timeout` guard 3 s inside the API call.
- Calls the resolvers per master with `p_staff_id` set (they raise `USE_PAGED_SLOTS` without it for non-service roles), so no resolver change is needed.
- Additionally emits one row `(day, null, null)` for every day on which at least one eligible master has working intervals at the branch (`resolve_staff_day` with intervals and that branch) — this lets the API tell «выходной» (no row at all) from «всё занято» (only the null row).
- Validation errors raise `INVALID_AVAILABILITY_INPUT` (unknown branch, `p_days` outside 1..14, more than 20 services, services of another branch, unknown specialty).
- Tests: a SQL scenario in the CI `db_bootstrap` job (`pnpm test:sql`, next to `supabase/tests_critical_scenarios.sql`) that seeds one branch with two masters, bookings and a break, and asserts that for (a) one service, (b) two services, (c) a specialty, the set of `start_at` equals what `get_free_slots_page_v1` returns over all its pages after the 30-minute filter (for (c): equals the page set of the shortest service of that specialty).

#### S2 — shared helpers: `packages/shared-client/src/availability.ts`

Types and pure functions used by S3/S4 **and** by both clients (so the time step builds its own strip from live slots with the same code):

- `AVAILABILITY_CELL_MIN = 30`, `AVAILABILITY_LOOKAHEAD_DAYS = 14`, `AVAILABILITY_DEFAULT_WINDOW = { start: '09:00', end: '21:00' }`.
- `buildAvailabilityMask(startsUtc: string[], window, day, tz): string` — one char per 30-min cell, `'1'` when at least one start falls in `[cell start, cell end)` local.
- `freeRanges(mask, window): Array<{ start: 'HH:MM'; end: 'HH:MM' }>` — consecutive `'1'` cells merged, end = end of the last cell.
- `formatFreeRanges(ranges, t, max = 3)` — «Свободно 14:00–16:00, 17:00–19:00», «и ещё N», «Свободного времени нет» (direction §3.3; keys `availability.free`, `availability.more`, `availability.none` added to both apps' dictionaries in ru/ky/en by S).
- `nowTickPosition(window, day, tz, now): number | null` (0..1 or null when not today / outside).
- Jest tests in `packages/shared-client` (or the web suite, wherever shared-client is tested today): masks at window edges, a start at exactly a cell boundary, DST-free `Asia/Bishkek`, 8 and 32 cells, merge and «и ещё».

#### S3 — `GET /api/public/availability` (home rows, salon panel, map card)

Request (query):

| Param | Required | Notes |
| --- | --- | --- |
| `day` | yes | `YYYY-MM-DD`, business-local; allowed today … today+13 in Asia/Bishkek, else 400 |
| `biz` | one of `biz`/`slug` | comma-separated business ids, 1–20 (home page, map) |
| `slug` | one of `biz`/`slug` | one business (salon page) |
| `branch` | no | limit to one branch of that business |
| `specialty` | no | `specialties.slug` (home tile) |
| `audience` | no | `women` \| `men` |
| `service` | no, repeatable 1–20 | exact services (salon panel after services are ticked); requires `slug` + `branch` |
| `staff` | no | one master (salon page with a master filter) |

Response (`createSuccessResponse` envelope, `{ ok: true, data }`):

```json
{
  "ok": true,
  "data": {
    "day": "2026-12-09",
    "generatedAt": "2026-12-09T08:01:12Z",
    "businesses": [
      {
        "bizId": "6c1f…",
        "tz": "Asia/Bishkek",
        "hasPromotion": true,
        "nearest": { "branchId": "b1…", "day": "2026-12-09", "startAt": "2026-12-09T08:00:00Z" },
        "branches": [
          {
            "branchId": "b1…",
            "status": "ok",
            "hours": [{ "start": "09:00", "end": "20:00" }],
            "window": { "start": "09:00", "end": "20:00" },
            "cellMin": 30,
            "mask": "0000000011011011001101",
            "freeCount": 12,
            "nearest": { "day": "2026-12-09", "startAt": "2026-12-09T08:00:00Z" }
          }
        ]
      }
    ]
  }
}
```

- `nearest` (branch): the first start on `day`; if none, the first start in the following days up to `day`+13 (one S1 call with `p_stop_at_first`); `null` when nothing in 14 days. `nearest` (business) = the earliest branch nearest; its `branchId` is the branch the home row shows.
- `hours`: that day's `branch_working_hours` intervals (weekday per the existing `extract(isodow …) % 7` convention), `[]` = closed that day; `window` = hours rounded out to whole hours (no hours row → 09:00–21:00), clamped to 4–16 h. `mask` covers `window` for `day` only; `freeCount` = distinct start times on `day` (the same number the day ribbon shows).
- `status: "unavailable"` with no `mask`/`nearest` when that branch's computation failed or timed out — the rest of the answer still returns (partial results, never a 500 for one slow branch).
- `hasPromotion`: an active promotion of the business today (the query the promotions page uses).
- Review counts: **no new field** — rows already read `review_avg` / `review_count` from the catalogue (`PublicBusinessDto`, web home `businesses` query). S checks both still carry them and adds a test.
- Branch cap: 5 branches per business on `biz` requests (first 5 by name; the salon page asks per branch); 12 masters per branch (by `staff.id`).
- **Limits and caching:** route `apps/web/src/app/api/public/availability/route.ts`, `runtime = 'nodejs'`, `withRateLimit(RateLimitConfigs.publicRead)`, `withErrorHandler`. It ignores the `Authorization` header and queries with the anon client (or service role with the anonymous hidden-staff rule) so the answer is viewer-independent; header `Cache-Control: public, s-maxage=60, stale-while-revalidate=120`. Budget: p95 ≤ 500 ms uncached for 20 businesses on prod-sized data (measure once on the load-test project or locally with a seeded 20-salon catalogue and record the number in `docs/api`), ≤ 50 ms from the CDN. Clients: app React Query `staleTime: 60_000`, refetch on focus and pull-to-refresh; web fetch on mount and on day/tile change, no polling.

#### S4 — `GET /api/public/availability/days` (day ribbon, reschedule sheet)

Request: `branch` (required), `service` (repeatable 1–20, required), `staff` (optional; absent = «Любой мастер»), `from` (`YYYY-MM-DD`, default today Asia/Bishkek, not in the past), `days` (1–14, default 14).

```json
{
  "ok": true,
  "data": {
    "branchId": "b1…",
    "tz": "Asia/Bishkek",
    "generatedAt": "2026-12-09T08:01:12Z",
    "days": [
      { "day": "2026-12-09", "state": "open", "count": 12, "firstStartAt": "2026-12-09T03:00:00Z", "window": { "start": "09:00", "end": "20:00" } },
      { "day": "2026-12-10", "state": "full", "count": 0, "firstStartAt": null, "window": { "start": "09:00", "end": "20:00" } },
      { "day": "2026-12-13", "state": "off", "count": 0, "firstStartAt": null, "window": null }
    ]
  }
}
```

- `count` = distinct start times that day = the number of slot buttons the time step renders (one per time for «Любой мастер», the website's `slotsForGrid` rule that M4 adopts). `state`: `open` (count > 0), `full` (someone works, nothing free), `off` (nobody eligible works).
- One S1 call (`p_days` = `days`). Budget p95 ≤ 800 ms uncached; `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`; same rate limit and anonymous rule as S3.
- The client overrides the selected day's `count` with its live slot count (direction §3.6), so a 30-second-old count never contradicts the grid.

#### S5 — specialty tiles and the catalogue filter

- `GET /api/public/specialties?audience=women|men` → `{ ok, data: [{ slug, salonCount }] }`: specialties (except `other`) with at least one bookable business (`loadBookableBusinessIds`) that has an active service of that specialty for the audience, ordered by `specialties.sort`. Names come from the clients' dictionaries (direction §3.1), not from the table. `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
- `specialty=<slug>` filter on `GET /api/mobile/businesses` and in the website home query (`apps/web/src/app/page.tsx` and its helper): only businesses with an active service of that specialty (and audience). Existing `category` filter unchanged.

#### S6 — contracts, catalogue and checks

- `docs/api/BOOKING_AND_CATALOG.md`: `<!-- api-contract: GET /api/public/availability -->`, `… /availability/days`, `… /specialties` sections with the tables above, the guarantee, the caps and the cache headers; `node scripts/generate-api-catalog.mjs --write`, `pnpm -s generate:openapi`.
- Jest: route tests (validation 400s, envelope, cache header, partial `unavailable`, anonymous result for a signed-in manager), service tests with a mocked RPC, S2 helper tests. SQL scenario from S1 in CI.
- Server messages for the 400s in `server*.ru/ky/en.ts`.
- **Done:** three routes on `main` with contracts; S1 green in CI; the migration applied to prod only after DC3; a note in this section with the measured p95.
- **Status (8 Dec 2026):** routes, helpers and `supabase/migrations/20261222090000_public_availability.sql` on `main`; CI scenario 10 proves the starts equal `get_free_slots_page_v1`. The migration was applied to prod after this note; on 9 Dec 2026 the routes answer with data on kezek.vercel.app (the salon page of «Тестовый бизнес 2» reads `/api/public/availability` with 200, and the lead confirmed `/days` returns counts). Measured locally (Docker Supabase, `next dev`, 20 salons / 25 branches, 30 requests, host CPU saturated by other processes): home 20 salons p95 957 ms (target 500 — not met locally; the cost is 3–7 ms per master-day in the time-step resolvers, which S does not change; CDN caches it for 60 s), specialty tile 550 ms, salon with 2 services 92 ms, `/days` 1 service with 14 masters 305 ms (target 800 — met), `/days` 2 services 134 ms, `/specialties` 84 ms. Re-measure on prod after the apply. Deviation: one service uses `get_free_slots_complex_day_v1` (the generator inside `get_free_slots_service_day_v2`) with the performs check applied once per master instead of per day.

### Website packages (W) and app packages (M)

Each pair implements the same direction sections. Files are the main ones; tests and dictionaries of the touched screens come with them. Visual baselines that change are re-shot by the W package (Linux container or CI `*-actual.png`, looked at before committing).

#### W1 / M1 — tokens and primitives (no dependency on S)

- **Spec:** direction §2 (all), §3.8, §3.9, §6.
- **W1 files:** `apps/web/src/app/globals.css` (light and dark values of §2.1, new `--ink-*`, `--on-ink`, `--on-selected`, `--free*`, `--busy`, `--now*`, `--radius-chip`, `--focus-ring`; `--accent-fill*` alias the ink ones; motion variables for §6 incl. a spring easing token), `components/ui/{Button,buttonStyles,SegmentedControl,DayStrip,SlotGrid,SalonCover,SalonLogo,Skeleton,EmptyState,Dialog,StatusChip,Badge}.tsx`, new `components/ui/{SalonThumb,AvailabilityStrip,ChoiceChips,SummaryBar,ServiceToggleRow}.tsx`, web contrast test (new) and `apps/web/src/__tests__/components/ClientDesignPrimitives.test.tsx`.
- **M1 files:** `src/constants/colors.ts` (dark column of §2.1, new `availability`, `selected.onFill`, promo tone), `src/constants/theme.ts` (type scale §2.3, `radii.card/chip/sheet`), `src/constants/motion.ts`, `src/components/ui/motionPresets.ts`, `ui/{Button,MotionPressable,SegmentedTabs→the C segmented look,DayStrip,SlotGrid,SalonCover,SalonLogo,Skeleton,EmptyState,ErrorState,Badge,ChipGroup}.tsx`, new `ui/{Sheet,SalonThumb,AvailabilityStrip,ChoiceChips,SummaryBar,ServiceToggleRow}.tsx`, `ui/index.ts`, `monogram.ts` (one-letter rule of §3.8), `src/__tests__/themeContrast.test.ts` (all dark pairs of §2.2), `src/__tests__/components/clientDesignPrimitives.test.tsx`, `docs/mobile/UI_GUIDE.md` §2–3a.
- **Done:** primitives with tests (strip mask rendering via S2 helpers can be stubbed until S2 lands; switch to the real helper when it does), contrast tests green, reduced motion honoured, existing screens still render (DC1 decides whether staff/owner pick up ink).
- **W1 status (2026-12-08, built):** DC1 = yes, so the C tokens apply to every web screen. `globals.css` carries §2.1 light/dark, the §2.3 scale as `kz-type-*` classes, density/radius tokens and the §6 motion tokens (`kz-press` with `kz-press-button` 0.97 / `kz-press-sm` 0.95, `kz-sheet-up/-down`, `kz-strip-cell-in`, `kz-check-pop`, `kz-skeleton`). The old names (`--accent-fill*`, `--accent-primary`, `--accent-text`, `--focus-ring`) alias the ink, and the Tailwind `indigo`, `pink` and `gray` ramps are remapped to graphite in `@theme`, so hard-coded `bg-indigo-600` / `from-indigo-600 to-pink-600` / `dark:bg-gray-900` on staff, owner and admin screens render graphite (no blue-black) without touching those files; hard-coded `bg-indigo-600 text-white dark:bg-indigo-500` buttons read as a mid-graphite button in dark (5:1) instead of the near-white ink, until W6 moves them to `Button`; the four indigo→violet→sky headers (owner home, staff detail, schedule, slots) became a solid graphite panel. New primitives take every value from props (no API calls): `SalonThumb`, `AvailabilityStrip` (mask, window, now position, text alternative from the caller — S2's helpers), `ChoiceChips`, `SummaryBar`, `ServiceToggleRow`; `Dialog` has `variant="sheet"`; `DayStrip` has count bars. Tests: `ClientDesignPrimitives.test.tsx`, `ClientContrast.test.ts` (all §2.2 pairs, monograms, the graphite ramps). Deviations from §2.1: `--surface-elevated` stays `#ffffff` in light (it backs dialogs, inputs and elevated cards on staff screens; raised grey read as disabled) and `--selected-fill` stays a soft raised tint (rows keep ink text on it); filled single choice uses `--ink-fill` / `--on-selected`. Left for W6: violet→pink gradients on a few admin buttons, the emerald/blue stat gradients in finance, inline ink links in legal texts that rely on colour (add an underline there).

#### W2 / M2 — home (needs S3, S5)

- **Spec:** direction §3.1–§3.4, §5.1, §4.2/§4.3 (`/` params; `Business` params).
- **W2 files:** `apps/web/src/app/page.tsx`, `app/_components/{HomeClientComponents,AudienceControls}.tsx`, new `app/_components/home/*` (tiles, day switch, sections, dock, search sheet), dictionary `home.{ru,ky,en}.ts`.
- **M2 files:** `src/screens/HomeScreen.tsx`, `src/screens/home/*` (new `ServiceTilesSection`, `DaySwitchSection`, `SalonSections`, `SearchDock`, `SearchSheet`; `useHomeScreenData` adds the S3/S5 queries), `src/navigation/types.ts` (`Business` params only), dictionary `discovery.{ru,ky,en}.ts`.
- **Done:** first phone screen = question, tiles, switch and at least one salon row; rows with nearest time and strip; sections by day; dock opens search; all states of §5.1; ru/ky at 375 px and 130 %.
- **M2 status (2026-12-08, built, app):** `HomeScreen` + `screens/home/{ServiceTilesSection,DaySwitchSection,SalonSections,SearchDock,SearchSheet,homeAvailability,homeCatalog,recentSearches}` and the rewritten `useHomeScreenData`. Data: `GET /api/public/specialties` (tiles, 5 min stale) and `GET /api/public/availability` per loaded catalogue page of ≤ 20 salons (60 s stale, refetch on focus and pull-to-refresh), both with `skipAuth` (no `Authorization`, so the CDN answer is shared; `apiRequest` now takes `ApiRequestOptions`); the catalogue gets `specialty` from the tile. Row address = the address of the branch of the nearest time (direct `branches` read, falls back to the business address); «Акция» = S `hasPromotion` (the old promotion-count query is gone). Old category chips, salon cards with «Записаться», the hero line and the inline search field are removed (their dictionary keys stay until M9). Deviations: (1) aligned with W2 on 2026-12-08 (lead decision): short dates come from the shared `formatCalendarDayShort` (lowercased under a time and in «Ваша запись» except en, in «Свободно {date}» in ru only), and the audience has «Всем» — the first-visit card shows Женщинам / Мужчинам / Всем until answered once, «Всем» stores `all` in SecureStore and saves `null` to the profile, the dropdown then reads «Всем ▾» and its sheet has the three choices. Left: a signed-in client whose profile is `null` on a fresh install is asked again (the app cannot tell «Всем» from «not asked» in the profile; the web has the cookie); (2) while availability loads or when the whole answer fails, home shows one «Салоны» list without times instead of the sections (a failure never reads as «всё занято»); (3) in «Позже» salons whose answer failed come before those with nothing in 14 days (the spec only says «last»); (4) the signed-in next visit is one row of the nearest upcoming booking (the old three-row «Ближайшие записи» with «Все» is gone; «Мои записи» stays in the tab bar); recent places stay as a strip after «Рядом» / «Лучшие мастера»; (5) a search result row opens the salon page without applying the query to home; only «Найти» or a recent search applies it. Prod today: `/api/public/specialties` returns `[]`, so no tiles are drawn and the day switch follows the question directly. Tests: `HomeDiscovery.test.tsx` (sections, S calls without auth, row content and label, day switch and sheet, booked day, availability failure, catalogue error, tile empty state, search sheet and recents), `clientDiscoveryDesign.test.tsx` (row, list states, tiles, section model, short dates ky/en, recents), `HomeScreen.test.tsx` updated. Not checked on a device (batch rule).
- **W2 status (2026-12-08, built):** `app/page.tsx` loads the catalogue page (20 salons = one availability request), the active branches (address of the branch a time belongs to) and the tiles on the server; `app/_components/home/*` (`HomeView`, `ServiceTiles`, `DaySwitch`, `SalonRow`, `SearchDock`, `SearchSheet`, `AudienceMenu`, pure rules in `homeModel.ts`) fetch `GET /api/public/availability` in the browser with `credentials: 'omit'` and sorted ids (one CDN key), split «Свободно …» / «Позже» and keep `d` in the URL with `history.replaceState`; `s` (and the S5 `specialty`), `q`, `page` are server params. Deviations from the spec below; where the app (M2, built the same day) differs, the item says **M2:** and which side should move:
  1. **Short date:** one shared helper `formatCalendarDayShort(day, locale)` in `@shared-client/visitFormat` gives «Пт, 11 дек.» / «Жм, 11-декабрь» / «Fri, Dec 11» (the owner's visit format: no Kyrgyz month abbreviations, English month first) instead of «Жм, 11-дек.» / «Fri, 11 Dec». **M2:** aligned — `formatShortDay` now wraps the shared helper. Under a time it is lowercased in ru/ky («пт, 11 дек.»); «Свободно {date}» lowercases it in ru only.
  2. **«Всем»** in the audience sheet saves `null` to the profile and the value `all` in the cookie, so the first-visit question is not asked again. The first-visit question «Кому подбираем салоны?» shows its three answers (Женщинам / Мужчинам / Всем) as outline buttons under «Что сделаем?» until answered; after that only the «Женщинам ▾» dropdown (sheet titled with the same question, radio rows with an ink ✓). **M2:** aligned — the app context has `answered` and `choose(null)` (SecureStore `all`, profile `null`).
  3. **No specialties** (prod today: no service has `specialty_id`): the tiles row is not rendered at all; search sheet shows only recents. A failed tiles read is the same.
  4. **Availability failed as a whole** (503/timeout 10 s): one list titled «Салоны» (`home.list.title`) in catalogue order, rows without times — never «На этот день всё занято», which would be a false empty. One salon missing from the answer goes to «Позже» without a time, after the timed ones and before «Нет мест на 2 недели».
  5. **Row meta is one line:** «★ 4.8 · address… · Акция»; the address truncates, the rating and «Акция» never do (en «Offer»). The row link goes to the day of the salon's own nearest time when it is not free on the chosen day.
  6. **With a query** the two sections become one list under «По запросу «…»» (free that day first, strips on those), with a 44 px «×».
  7. Live results in the search sheet come from `GET /api/mobile/businesses?search=&limit=8&audience=` (name/address, as today), rows without strips. Recents: last 5 on the device (`kezek_recent_searches`).
  8. Web only: «Рядом со мной», «Вы недавно смотрели», the next-visit and queue rows have no web components today, so the website keeps «Салоны на карте» and «Лучшие мастера» after the lists; desktop's inline search is the same field-button opening the sheet as a centred dialog. The old `cat` chips are gone (`cat` still filters for old links); their keys and `HomeClientComponents.tsx` go in W9.
  9. While another day loads, the current list stays dimmed (no skeleton flash); skeletons only before the first answer. **M2:** before the first answer the app shows the «Салоны» list without times and then splits it; the web keeps row skeletons there so the list does not reorder under the finger. Same as the app: a failure never reads as «всё занято», and in «Позже» failed salons come before «Нет мест на 2 недели».

#### W3 / M3 — salon page with the service picker (needs S3)

- **Spec:** direction §3.5, §3.8, §5.2, §4.4 (master card, entries).
- **W3 files:** `apps/web/src/app/b/[slug]/{page,BusinessInfo,BusinessPageState}.tsx`, new `app/b/[slug]/salon/*` (identity, branch switch, availability panel, anchor tabs, service picker, masters, branches, summary bar/aside), dictionary `business.{ru,ky,en}.ts`.
- **M3 files:** `src/screens/business/{BusinessScreen,businessPageModel,businessScreenStyles,useBusinessPageData}.ts(x)`, new `src/screens/business/salon/*`, dictionary `discovery.{ru,ky,en}.ts` (business keys).
- **Done:** services selectable with the summary bar; non-combinable rows disabled with the caption; «Выбрать время» passes branch/services/master/day to the flow route (which still runs the old steps until W4/M4 — acceptable for one package only; W3 and M3 land together with W4/M4 if the lead prefers no intermediate state on prod).
- **M3 status (2026-12-08, built, app):** `screens/business/BusinessScreen.tsx` rewritten on new `screens/business/salon/{salonModel,salonAvailability,SalonTop,SalonSections,salonStyles}` (the old `businessScreenStyles.ts` is gone); `useBusinessPageData` also reads each service's specialty (`services.specialty:specialties(slug)`, a separate read that never fails the page). The page reads the M2 params `branch`, `day`, `specialty`, `staff`, `service`: it opens on the row's branch, the panel shows the carried day (today … today + 13, else today), the tile's group comes first, `service` is preticked and `staff` sets the master chip. Free time: `GET /api/public/availability?slug&branch&day[&service…][&staff][&audience]` with `skipAuth`, 60 s stale, previous answer kept while a new choice loads; the opening state reads today's `hours` from the same route (one request when the panel is on today with nothing ticked). Combinability and the listed services use the flow's own reads (`useStaffCatalogue` + `useBookingWorkLocations`, shared cache) and the `bookingSelection` rules; while they load or after a failure nothing is restricted (the flow still applies the rules). «Выбрать время» → `Booking { slug, branch, service[], staff?, day }` (`day` added to the `Booking` params; the old flow ignores it until M4 and opens «Услуга» with the services ticked). W3 was not on `main` when M3 was built; a second commit aligned M3 with the W3 engineer's draft decisions (same default branch, group order, times, opening texts, empty-day action, queue place, «Все акции» rule). Deviations from the spec, shared with that draft unless marked: (1) default branch = the `branch` param, else the branch of the first preticked `service`, else the first by name — no «nearest by location» (no coordinates on the page, and a location prompt the client did not ask for); (2) with `specialty` the group comes first, no auto-scroll; group headings only with more than one group; (3) times stay two-digit («09:00»); after the last working interval the meta says «Закрыто» (S answers per day); ky «{time} чейин ачык», «Жабык · {time} ачылат»; «Сегодня выходной» is not shown while today's panel shows free time; (4) a day with no free time: «Сегодня мест нет» + the text button «ближайшее: завтра, 10:00», which moves the panel to that day (it does not open the flow); nothing in 14 days: «На 2 недели вперёд мест нет»; (5) durations use the existing «45 мин» formatter; (6) services nobody at the branch performs are not listed (as the flow's service step) instead of dimmed; (7) M3 only: with a master chip and nothing ticked the panel asks S for that master and its scope reads the master's name; (8) M3 only: without services the panel passes `audience`, not `specialty`; (9) masters = the branch's home masters who take online bookings; a second tap on the chosen card clears the chip; choosing a master unticks services they do not do; (10) the walk-in queue entry sits after the services; «Все акции» shows when the business has more than one promotion; M3 only: the «Контакты» block (WhatsApp, e-mail, site) stays last, the old «Акции» section and the 16:9 cover are gone; (11) M3 only: the header title is empty until the identity scrolls out, then fades in 160 ms; (12) English prices still read «KGS» from the existing formatter (owner rule: «som») — a follow-up for both apps. Open gap vs W3: the web «Выбрать время» lands on the time step (step=4); the app's old flow opens «Услуга» with the choice ticked until M4 replaces the steps. Rubric (tests only, no device): Clarity 8 (one panel, one list, one bar), Speed 9 (row → ✓ → «Выбрать время»), Content 8 (rating, opening state, free ranges, prices on every row), Craft 8 (12/8 radii, tabular digits, three sizes per row), Character 8 (the big strip and violet free time), Motion 8 (M1 primitives: ✓ pop, bar slide, strip fill once), Accessibility 8 (checkbox rows, radiogroup switch, tab list, visible strip text). Tests: `BusinessScreen.test.tsx` (model rules, S requests, panel states, ticking and the bar, non-combinable rows, master chip, branch switch with mapping, entry params, about/photo, not-ready, the screen to the flow), `AudienceSplit.test.tsx` updated.
- **W3 status (2026-12-08, built):** `app/b/[slug]/page.tsx` reads `branch`, `s`, `d`, `staff` and repeated `service` from the URL (`parseSalonParams`) and the branches' week hours on the server (`lib/publicBranchHours.ts`: service client scoped by `biz_id` and the page's branch ids, because anon has no read on `branch_working_hours`; a failure means no opening line, never an error). `BusinessInfo.tsx` is the Ритм salon page built from `app/b/[slug]/salon/*`: `SalonIdentity` (72 px `SalonThumb`, name, «★ 4.8 · 12 отзывов» or «Новый салон» · «Открыто до 20:00»; with a cover the thumb opens the photo in a dialog), `BranchSwitch` (segmented control for 2–3 branches, chips for 4+, the address under it), `AvailabilityPanel` (big `AvailabilityStrip` + ranges «Свободно 10:00–12:30, 15:00–18:00», scope caption «все мастера» / «для выбранных услуг» / the master's name), `PromotionLine`, sticky `AnchorTabs` (Услуги · Мастера · Филиалы · О салоне), `ServicePicker` (`ServiceToggleRow` groups by specialty), `MastersRow`, `BranchList`, `AboutText`, phone `SummaryBar` and the desktop side card (`SelectionCard` under the cover). Pure rules in `salon/salonModel.ts`, texts in `salon/salonText.ts`, the panel request in `salon/useSalonAvailability.ts` (`GET /api/public/availability?slug&day&branch[&service…][&staff]`, `credentials: 'omit'`, sorted services = one CDN key, 250 ms debounce after the first answer, 10 s timeout, previous answer dimmed while the next one loads). The public page loader now embeds `specialty:specialties(slug)` per service. Deviations, for M3 to match (where the app should do the same, the item says **M3:**):
  1. **Flow link until W4:** «Выбрать время» opens `/b/{slug}/booking?branch=…&service=…(repeated)&staff={id|any}[&day=…]&step=4`, so the old flow lands on «Время» with the services and master already chosen; `day` = the panel's day, or the panel's nearest day when the chosen day has nothing. W4 replaces the target. **M3:** pass the same set (branch, services, master or any, day) and open the time step.
  2. **Default branch:** the link's `branch`, else the branch of the first preticked `service`, else the first active branch by name. No geolocation (the website asks for no location on this page).
  3. **`s` (specialty from home):** that group is ordered first; the page does not scroll to it. Group headings are drawn only when the salon has more than one group; services without a specialty go to «Другое» last. Groups follow the home tiles order.
  4. **Durations** use the existing formatter («45 мин», «1 ч 30 мин»); times are written 09:00 (two-digit hours) everywhere on the page.
  5. **Opening line:** «Открыто до 20:00» / «Закрыто · откроется в 09:00» / «Закрыто · откроется завтра в 09:00» / «Сегодня выходной» / «Закрыто»; ky «20:00 чейин ачык» / «Жабык · 09:00 ачылат» (neutral phrasing, no case endings on the time). «Сегодня выходной» is suppressed when today's panel still shows free time (hours missing in `branch_working_hours` but staff schedules open). No line when the branch has no hours at all (prod test salon today).
  6. **Empty day:** «Сегодня мест нет» / «Завтра мест нет» / «{date} мест нет» and a text button «ближайшее: завтра, 10:00» that moves the panel to that day (does not open the flow); «На 2 недели вперёд мест нет» when `nearest` is null. A failed panel reads «Не удалось загрузить свободное время» + «Повторить», never «мест нет».
  7. **Master filter:** a master card toggles the filter (tap again or «×» on the chip «Мастер: Айбек» removes it) and scrolls to services; services the master does not perform are hidden, the panel asks with `staff`. Ranking badges stay on the master cards.
  8. **Combination rule:** rows that no single master at the branch can do together with the selection are disabled with «Нельзя совместить с выбранным» (`filterStaffForServices` from the flow). Switching branch maps the selection to same-named services of the new branch and drops the rest.
  9. **Kept from the old page:** the walk-in queue block after the services, the audience switch in the services header (salons serving both sides) and the audience hint. **M3:** keep the app's equivalents in the same places.
  10. **Promotion line:** the chosen branch's first active promotion with the tag icon; «Все акции» only when the business has more than one; the whole line links to `/b/{slug}/promotions`.
  11. **Section ids** `services`, `masters`, `branches`, `about` (anchor tabs and `#…` links). No route `loading.tsx`: the page is server-rendered and only the panel has a skeleton.
  12. **English prices** stay «KGS» (the booking dictionary's `currency`), not «som» from the owner's English rule; changing it is a booking-wide dictionary change left to the lead. **M3:** whatever the app's booking currency key says today.
  13. **Ribbon progress (W1 open point):** the fill now carries the whole amber→magenta→violet ribbon compressed to its width (`RibbonProgress`), so step 1 of 3 no longer reads as amber «now» only; the track stays neutral. **M3/M1:** the app's progress should compress the gradient the same way.
  14. **Against M3 (aligned with this draft by 386558ce):** the same on both — default branch, group order without auto-scroll, two-digit times, opening texts and ky wording, the empty-day «ближайшее» button, services nobody performs not listed, master chip rules, queue after the services, «Все акции» rule, «KGS» in English. Left different: (a) after the last working interval the web, which has the week hours on the server, says «Закрыто · откроется завтра в 09:00», the app (today's `hours` from S only) says «Закрыто»; (b) the app keeps its «Контакты» block and the header title fade, the web has neither (the old web page had no contacts block); (c) the web «Выбрать время» still opens the old flow on «Время» (`step=4`) until W4.

#### W4 / M4 — booking flow «Время» and «Проверка» (needs S4)

- **Spec:** direction §3.6, §3.7, §4 (all), §5.3, §5.4.
- **W4 files:** `apps/web/src/app/b/[slug]/{view.tsx,booking/*}`, `app/b/[slug]/flow/{BookingFlowFrame,TimeStep,ReviewStep,ChoiceSteps}.tsx` (ChoiceSteps becomes the master/branch sheets), `app/b/[slug]/hooks/{useBookingSteps,useBookingSelectionState,useBookingFlowDerived,useNearestSlotDay}.ts`, dictionary `booking.{ru,ky,en}.ts`, `apps/web/e2e/booking-flow.spec.ts` selectors.
- **M4 files:** `src/screens/BookingScreen.tsx`, `src/screens/booking/{BookingStep5Time,BookingStep6Confirm,BookingStepLayout,bookingFlowNavigation,useBookingStep5Slots,useNearestSlotDay,useBookingStep3Staff,useBookingStep1Business}.ts(x)`, new `src/screens/booking/{MasterSheet,BranchSheet,useDayCounts}.ts(x)`, `src/navigation/{types,RootNavigatorScreens}.tsx` (`Booking` without services → `Business`), dictionary `booking.{ru,ky,en}.ts`.
- **Behaviour changes to make deliberately:** «Любой мастер» = one button per time on the app (adopt `slotsForGrid`); the flow without services redirects to the salon page; progress 3 steps; «Изменить» targets per §4.3. Booking RPCs, holds and create calls unchanged.
- **Done:** entry → «Время» with chips/ribbon/strip/grid/summary bar → «Проверка» → «Вы записаны» on test salons; rebook lands on «Время»; tests cover the redirect, the sheets, counts override, any-master dedupe.
- **M4 status (2026-12-08, built, app):** W4 was not on `main` when M4 was built, so M4 follows the spec; the web engineer should compare against the decisions below. Entry `screens/BookingScreen.tsx` never shows a step: without services it `replace`s itself with `Business` (same slug, branch, staff) — old `/b/<slug>/booking` links, promotions «Записаться», the map card, «Лучшие мастера», «Повторить» without a preset; with services it applies branch / services / master («Любой мастер» by default) / day — or the rebook preset — and `replace`s itself with `BookingStep5Time` (one loader only, so no second hydrate wipes the preset). `BookingStep5Time` is rebuilt on new `booking/{timeStepModel,useDayCounts,MasterSheet,BranchSheet}`: `ChoiceChips` (services → `popTo('Business', { branch, service, staff, day })`; master → sheet; branch → sheet with ≥ 2 branches), month caption, `DayStrip` over 14 days with S4 counts (`GET /api/public/availability/days`, `skipAuth`, 30 s stale, no retries; the chosen day's bar and «N окон» are the live number of buttons), day heading + big `AvailabilityStrip` built from the live starts (S2 `buildAvailabilityMask` on S's window, widened to hold every start), `SlotGrid` rows (3 columns, labels left), one button per time for «Любой мастер» (`slotsForGrid`), the stacked `SummaryBar` «9 дек. • 14:00–15:00 · 400–600 сом / Стрижка · Бектур / Дальше». The services and masters of the branch come from the old step hooks (`useBookingStep2Services`, `useBookingStep3Staff`), promotions from `useBookingPromotions` (moved out of the entry). «Проверка»: «Изменить» Когда → `popTo('BookingStep5Time')`, Услуга → `popTo('Business', …)` with the services ticked, Мастер / Где → `popTo('BookingStep5Time', { sheet })`; card radius 12, «Когда» in `time`. Progress is 3 steps (Время 2/3, Проверка 3/3); `RibbonProgress` now lays the ribbon across the whole track and the fill uncovers it (M3's compressed-gradient note). English prices say «som» (`booking.price.*`, `discovery.business.price*`, `catalog.booking.currency`). Booking RPCs, slot reads, holds and the create call are unchanged; staff quick-booking (`StaffCreateBookingScreen`) has its own flow and is untouched; the reschedule sheet still imports `groupSlotsByPartOfDay`. `BookingStep1Branch/2Service/3Staff` stay registered but no client entry opens them (M9 removes them). Deviations: (1) with S4 unavailable (a failed or timed-out read; on prod the route is live and returns counts — an earlier version of this note said 503, which was wrong) the ribbon has no bars and days come from the work schedule as before, the empty-day action falls back to the old nearest-day search; (2) «Позвонить в салон» under «На 2 недели вперёд мест нет» is not built (the flow has no salon phone; contact inheritance lives on the salon page) — with a master chosen the outline «Выбрать другого мастера» opens the sheet, with «Любой мастер» only the line shows; (3) the month caption covers the 14 ribbon days, not the chips scrolled into view; (4) the en day heading is month-first «Wednesday, December 9» (the owner's English date rule), not «9 December»; (5) several branches and no `branch` param → the salon page (it picks the branch of the first service) instead of guessing; (6) «Записаться снова» without a bookable master opens «Время» with «Любой мастер» and the existing «Мастер больше не принимает онлайн — выберите другого» notice instead of the old master step; (7) the services chip shows the duration as «1 ч 40 мин» (new `booking.chips.hours*` keys). Rubric (tests only, no device): Clarity 8 (chips state the choice, the grid is the screen, one bar), Speed 9 (salon page → slot → «Дальше» → «Записаться», no branch/master steps), Content 8 (counts per day, live count, strip text, price and assigned master in the bar), Craft 8 (12/8 radii, tabular digits, 86 dp label column, three sizes per block), Character 8 (violet free bars and strip, ribbon progress keeps its colours), Motion 8 (M1 primitives: bar growth, strip fill on a new day, sheet spring, bar slide; sheets close 180 ms after the ✓), Accessibility 8 (radiogroup days with «…, 12 свободных окон / выходной / нет свободного времени», slot labels with the master, chips with hints, summary region). Tests: `BookingTimeStepC.test.tsx` (model rules, S4 path and parsing, branch mapping, ribbon width, counts without auth and the opening day, any-master dedupe with the live count override, chips and the services return, master sheet with the S4 reload, `sheet` param, branch switch with mapping, empty day nearest, nothing in two weeks, the entry redirect and presets), `clientBookingFlowDesign`, `BookingNavigation`, `BookingFlowKyrgyz`, `bookingFlowNavigation`, `plural` updated; the old `BookingScreen.test.tsx` is replaced.
- **W4 status (2026-12-09, built, web):** `/b/[slug]/booking` (`view.tsx`) is «Время» → «Проверка», matching M4. A link without `service` never shows a step: it `router.replace`s to the salon page (`/b/{slug}?branch&staff#services`) — old links, promotions «Записаться», the map, «Лучшие мастера», a rebook whose services are all gone. With services: branch from the link (else the first service's branch), «Любой мастер» unless a master who does every chosen service is given (else «Любой мастер»), services not offered at the branch dropped (none left → the salon page). Old `step=1…4` open «Время», `step=5` opens «Проверка» only with a restored free time. «Время» (`flow/TimeStep.tsx`, pure rules in new `flow/timeStepModel.ts`, counts in new `hooks/useDayCounts.ts`): `ChoiceChips` (services + «1 ч 40 мин» → the salon page with the choice ticked and `d`; master → `MasterSheet`; branch → `BranchSheet` with ≥ 2 branches, only branches with the same services by name, carried over with `mapServicesToBranch`), month caption, 14-day `DayStrip` with S4 counts (`GET /api/public/availability/days`, `credentials: 'omit'`, 30 s stale, 10 s timeout, no retries; the chosen day's bar and «N окон» are the live number of buttons once the day is fully loaded), day heading + count, big `AvailabilityStrip` from the live starts with its visible text, `SlotGrid` (one button per time for «Любой мастер», label names the master), the stacked sticky `SummaryBar` «9 дек. • 08:00–08:45 · 800 сом / Маникюр · E2E Мастер / Дальше». It opens on the carried day when S says it has free time, else on the first that has (again after a master/branch change). Empty states: no master for all services → «К услугам»; nothing in 14 days → «На 2 недели вперёд мест нет» + «Выбрать другого мастера» (a master chosen) or «Позвонить в салон» (`tel:`, «Любой мастер» and a known phone); an empty day → «Ближайшее: …» from the counts; slot errors → retry. Without counts (S failed) days come from the work schedule and the old nearest-day searches run, as before. «Проверка»: «Изменить» Когда → «Время»; Услуга → the salon page with the choice; Мастер / Где → «Время» with that sheet open; «Записаться» is the only confirmation; guest/auth modals, RPCs, slot reads, holds and the create call unchanged. «Назад» on «Время» → the salon page with the choice; «×» asks «Выйти из записи?». Rebook: a gone master → «Любой мастер» + «Мастер больше не принимает онлайн — выберите другого»; otherwise the nearest-day search as before. Frame: 760 px column, sticky summary (phones: a sheet-shaped bar at the bottom). Also in this package: W3 «Выбрать время» no longer adds `staff=any&step=4` (`staff` only when a master is chosen); English prices «som» (`booking.currency`, `booking.price.value`, `server.notifications.price*`); the default branch on the salon page (web and app) is the first branch by name that has a bookable service, else the first by name; on phones the empty-day line puts «Ближайшее: …» on its own line instead of wrapping after «·». Removed: the old branch/service/master steps, the audience switch and the walk-in queue block from the booking page (both stay on the salon page), `bookingAudience.ts`. Deviations: (1) «Позвонить в салон» exists on the web (branch or business phone) — M4 did not build it; **M4:** add it with the same key `booking.time.callSalon`; (2) with several pages of «Любой мастер» times (more than 100 starts) the count shows S's number and «Показать ещё мастеров и время» stays, as before; (3) the month caption covers all 14 days (as M4). Rubric (tests and local screenshots, ru/ky, light/dark, 375/1280): Clarity 8, Speed 9 (salon page → time → «Дальше» → «Записаться»), Content 8, Craft 8, Character 8, Motion 8 (W1 primitives: bar growth, strip fill, sheet, bar slide; sheets close 180 ms after the ✓), Accessibility 8 (radiogroup days with counts / выходной / нет свободного времени, slot labels with the master, chips with hints, sheet radios, summary region). Tests: `BookingFlowView`, `BookingRebookFlow`, `PublicBookingLoadFailures`, `BookingFlowTimeStep`, `BookingFlowSteps`, new `lib/bookingTimeStepModel`, `BookingAudienceRequested`, `salonPageModel`, `BusinessInfoTranslations`; app `BusinessScreen`; e2e `walkPublicBookingToSlots` goes through the salon page and the master sheet.

#### W5 / M5 — «Вы записаны», booking details, «Мои записи», reschedule

- **Spec:** direction §5.5–§5.7.
- **W5 files:** `apps/web/src/app/booking/[id]/*`, `app/cabinet/{page,ClientCabinet}.tsx`, `app/cabinet/bookings/*`, `app/cabinet/components/*` (incl. `RescheduleDialog` with `DayRibbon` + S4), dictionaries `cabinet`, `bookings`.
- **M5 files:** `src/screens/booking/BookingDoneScreen.tsx`, `src/screens/BookingDetailsScreen.tsx`, `src/screens/bookingDetails/*` (reschedule sheet with S4 counts), `src/screens/CabinetScreen.tsx`, `src/screens/cabinet/*`, dictionary `cabinet`.
- **Done:** C tokens and type on all three; «Записаться снова»/«Повторить» → «Время».

#### W6 / M6 — the rest: map, top, promotions, sign-in and auth, 404/error, states sweep

- **Spec:** direction §5.8–§5.13.
- **W6 files:** `app/map/*` (nearest block from S3 on cards), `app/top/*`, `app/b/[slug]/promotions/*` + `components/PromotionsList.tsx`, `app/auth/**` (visual), `app/not-found.tsx`, `app/_components/ErrorDisplay.tsx`, header/footer (`AppShellHeader*`, `MobileHeaderMenu`, `Footer`), legal/pricing/business-apply pages only for tokens.
- **M6 files:** `src/screens/map/*`, `TopMasters*`, `src/screens/business/PromotionsScreen.tsx`, `src/screens/auth/*` (visual), queue/review/apply screens (tokens only).
- **Sweep:** grep client routes/screens for indigo (`#4f46e5`, `#a5b4fc`, `accent.primary`, `tone.accent`, `gradient`), the orange promo tone, radius 16 on client cards, the old surfaces; fix or list as «осталось по-старому».

#### W9 / M9 — clean-up

Dead dictionary keys (old flow steps, old home sections, `BookingStep1Branch/2Service/3Staff` and their hooks if nothing else imports them, old promo tone), unused styles and tokens; i18n gate; UI_GUIDE screenshot list.

### Summary table — C

| Package | Owner | Depends on | Main risk |
| --- | --- | --- | --- |
| S | web engineer | DC3 for prod | Resolver cost on home (cap 20 businesses × 5 branches × 12 masters; partial results) |
| W1 / M1 | web / mobile | DC1 | Shared Button and surfaces restyle staff/owner screens |
| W2 / M2 | web / mobile | W1/M1, S3, S5 | Sorting only within the loaded page (≤ 20 salons); revisit when the catalogue passes ~40 bookable salons |
| W3 / M3 | web / mobile | W2/M2, S3 | Branch × service-group mapping with several branches |
| W4 / M4 | web / mobile | W3/M3, S4 | Removing three app steps; app any-master grid changes |
| W5 / M5 | web / mobile | W4/M4 | Reschedule sheet counts (S4) |
| W6 / M6 | web / mobile | W5/M5 | Many small screens; the sweep finds the rest |
| W9 / M9 | web / mobile | all | Removing keys still used by staff screens — grep first |

### Проверка на устройстве — направление C

One build at the end (owner rule); tick each line in ru and ky; «RM» = Android «Remove animations».

- [ ] M1 — Graphite surfaces (no blue tint) and near-white primary buttons with dark text on client screens; staff/owner screens per DC1. Pressed primary darkens slightly.
- [ ] M1 — Geist weights: the salon name (600, 24) and «Что сделаем?» (600, 28) look like the web prototypes; digits in times and prices do not jump between rows.
- [ ] M1 — Violet appears only on free time (strip cells, slot text, day bars); orange only on the «now» tick and the word «сегодня»; magenta only on promotions.
- [ ] M1 (DC1) — Staff and owner screens in graphite with the ink primary: «Открыть смену» / «Закрыть смену» (Смена), «Добавить» on Услуги / Филиалы / Акции / Сотрудники / Пакеты, the reception «Добавить в очередь» — the button icon is dark on the light button (not invisible white), a disabled primary is grey with readable grey text, and an outline/secondary button next to it reads clearly as secondary.
- [ ] M1 (DC1) — Segmented tabs (Мои записи «Предстоящие | Прошедшие», staff/owner tabs): a dark track, the chosen tab lifted with a thin light ring and white text; no blue fill anywhere. Staff chips (manage staff filters) and the active tab-bar icon: light fill with a dark icon/text.
- [ ] M1 (DC1) — Switches in Profile (notifications, push) and in owner settings: on = light track with a dark thumb, off = dark track with a light thumb; both states are obvious.
- [ ] M1 — Booking details timeline: done steps are light dots with a dark check; the old step-3 «Любой мастер» icon sits on a grey circle (visible). Pull-to-refresh spinner is light on a dark disc.
- [ ] M1 — Day chips in «Время» and the reschedule sheet are 72 high with no count bar yet (counts come in M4/M5); slots show violet times on a dark violet fill, the chosen one light with dark text; empty states show a small light icon in a grey circle.
- [ ] M1 — Press feedback: buttons shrink a little and spring back on release; with RM on they only dim. Skeletons pulse slowly (1.2 s) even with RM on.
- [ ] M2 — Home first screen (1080×2400, signed out): «Что сделаем?», the tiles, Сегодня / Завтра / Другой день and at least one salon row are visible; the search dock sits above the tab bar and does not cover the last row.
- [ ] M2 — Tiles: only specialties with salons; tap fills it ink and filters the list; tap again shows all; ky labels («Каш жана кирпик») fit on two lines at 130 %.
- [ ] M2 — Day switch: «Завтра» re-sorts into «Свободно завтра» / «Позже»; «Другой день» opens the 14-day sheet and the segment then shows the date.
- [ ] M2 — Salon row: 48 thumb (photo crop, logo or one-letter monogram), name, ★ or «Новый салон», short address, «Акция» in magenta when there is one; the nearest time large on the right with «сегодня» in orange; the strip under it with tall violet bars for free time and a thin line for busy, the orange tick at the current time.
- [ ] M2 — Strip animation on first load: bars grow left to right, the tick appears after; pull-to-refresh does not replay it. RM on: strips appear filled.
- [ ] M2 — TalkBack on a row reads the name, rating, address, «ближайшее время сегодня 14:00» and «Свободно 14:00–16:00, …».
- [ ] M2 — Search dock → the sheet opens with the keyboard, recent searches, tiles; a query applies to the list with «×» to clear. Map button opens the map.
- [ ] M2 — Airplane mode on Home: the catalogue error with «Повторить»; with the catalogue cached but availability failing, rows show without times (no error per row).
- [ ] M2 — Audience: with a side chosen, «Женщинам ▾» sits right of «Что сделаем?» (44 touch) and opens a sheet with Женщинам / Мужчинам / Всем; the list and tiles change. A fresh install shows the first-visit card with three buttons under the question instead (ky «Аялдарга / Эркектерге / Баарына» fit or wrap cleanly), and after a pick the dropdown; after «Всем» it reads «Всем ▾», every salon shows, and the card does not come back after restarting the app.
- [ ] M2 — Short dates read as on the website: «Другой день» → the segment shows «Жм, 11-декабрь» in ky and «Fri, Dec 11» in en; the title «Свободно пт, 11 дек.» in ru.
- [ ] M2 — Signed in with an upcoming booking: one row «Ваша запись: ср, 9 дек. • 14:00 · <салон> ›» above the question opens the booking; the live queue ticket (if any) sits above it.
- [ ] M2 — With no specialties on prod (today): no tile row and no empty gap; while free times load the list is titled «Салоны» without times, then splits into «Свободно сегодня» / «Позже» without a jump of the header.
- [ ] M2 — A row opens the salon page (the old screen until M3) of the right salon; on a fully booked day: «На этот день всё занято» + «Смотреть завтра» switches to Завтра.
- [ ] M3 — Salon page: 72 thumb, name, «★ 4,8 · 37 отзывов», «Открыто до 20:00» (or closed text) correct for the test salon's hours; with two branches the switch changes the services and the panel.
- [ ] M3 — Availability panel: the big strip and the visible line «Свободно 14:00–16:00, …»; after ticking a service the right label becomes «для выбранных услуг» and the strip updates.
- [ ] M3 — Service rows: tap anywhere on the row ticks it (ink ring, ✓ pops, haptic tick); the summary bar slides up «1 услуга · 600–900 сом» with «Выбрать время»; unticking the last one slides it away. A non-combinable row is dimmed with «Нельзя совместить с выбранным».
- [ ] M3 — Master card → «Мастер: … ×» chip over the services, only their services listed; «×» clears it. Anchor tabs scroll to their sections and follow the scroll.
- [ ] M3 — ky at 130 %: the summary bar keeps «Убакыт тандоо» on one line, the left text truncates instead.
- [ ] M3 — From a Home row of «Тестовый бизнес 2» on «Завтра» (or a Monday): the page opens on that row's branch, the panel title reads «Завтра · свободное время» (or the date), the free ranges match the row's strip; with the «Барбершоп» tile the barber group is first.
- [ ] M3 — Opening state in the meta line for the branch's hours now: «Открыто до …», before opening «Закрыто · откроется в 09:00», a day off «Сегодня выходной» (not while the panel shows free time today); ky «… чейин ачык», «Жабык · 09:00 ачылат».
- [ ] M3 — A day with no free time: «Сегодня мест нет» + «ближайшее: завтра, 10:00»; tapping it switches the panel title to «Завтра · свободное время» with the strip; the queue entry (if the branch has one) sits under the services.
- [ ] M3 — Panel failure (airplane mode after the page loaded, or S not yet on prod): «Не удалось загрузить свободное время» + «Повторить»; the services, the master chip and the summary bar still work.
- [ ] M3 — «Выбрать время» passes the same branch, services, master chip and day to the flow (since M4 it lands on «Время», see the M4 lines).
- [ ] M3 — Header: empty while the identity is visible; the salon name fades in once it scrolls away (RM on: appears at once). The anchor tabs stick under the header.
- [ ] M3 — A salon with a cover: tapping the 72 thumb opens the photo full-screen, «×» and Android back close it. Without a cover: logo or one-letter monogram, never an empty box.
- [ ] M3 — TalkBack: a service row reads «Стрижка, 45 мин, 600 сом» and «отмечено» when ticked; a dimmed row reads «Нельзя совместить с выбранным» and is disabled; the branch switch is a radio group; the panel text is read under the strip.
- [ ] M4 — «Выбрать время» opens «Время» directly (no Филиал/Услуга/Мастер steps); progress «Шаг 2 из 3: Время»; chips show the service, «Любой мастер ▾» and (two branches) the branch.
- [ ] M4 — Master chip → sheet with «Любой мастер» and the masters who do the services; choosing one closes the sheet and reloads days and times. Branch chip → only branches with those services.
- [ ] M4 — Day ribbon: 14 days, month caption above, count bars; days off and full days struck through and not tappable; TalkBack «Ср, 9 декабря, 12 свободных окон» / «…, выходной» / «…, нет свободного времени».
- [ ] M4 — Selected day: heading, «12 окон» equals the number of time buttons below; strip and its text match the buttons; groups Утро / День / Вечер with labels on the left (ky «Эртең менен» fits).
- [ ] M4 — «Любой мастер» shows one button per time (no duplicates with master names); after choosing, the summary bar names the assigned master.
- [ ] M4 — Slot tap: ink fill, haptic; the summary bar slides up «9 дек. • 14:00–15:00 · 600–900 сом» with «Дальше». Empty day: «На этот день мест нет» + «Ближайшее: …» selects that day.
- [ ] M4 — «Проверка»: «Изменить» on Услуга returns to the salon page with the services ticked; on Мастер / Где opens «Время» with the sheet open. «Записаться» on a **test salon** → «Вы записаны» (ring, success vibration). Cancel that booking afterwards.
- [ ] M4 — An old deep link / promotions «Записаться» without services lands on the salon page, not on an empty flow.
- [ ] M4 — From «Тестовый бизнес 2» (barber, men, a Monday with free time): tick a service → «Выбрать время» lands on «Время» on the salon page's day (or the first day with free time) with that branch; Back returns to the salon page with the service still ticked.
- [ ] M4 — Progress line under the header: at «Время» two thirds show orange → magenta (not the whole gradient squeezed), at «Проверка» the full ribbon; TalkBack «Шаг 2 из 3: Время».
- [ ] M4 — Day bars: the chosen day's bar and «N окон» change to the real number of buttons after the times load; with S not on prod yet (503) there are no bars and the days still work (not a blank ribbon, no error).
- [ ] M4 — Two-branch salon: branch chip → sheet lists only branches with the same services; switching keeps the day, maps the services (the chip name stays), and a master who does not work there becomes «Любой мастер».
- [ ] M4 — «Записаться снова» (cabinet) of a visit whose master still takes online bookings → «Время» on the master's nearest free day with the green notice; without that master → «Любой мастер» with the warning notice.
- [ ] M4 — en: prices read «400–600 som» on the salon page, «Время» and «Проверка» (no «KGS»); ky at 130 %: chips «Каалаган чебер ▾», «Эртең менен» and the summary bar «Улантуу» fit.
- [ ] M4 — Staff quick-booking (Смена → new booking) and the reschedule sheet in booking details still work as before (they do not use the client flow).
- [ ] M5 — Booking details and «Мои записи» in graphite with ink buttons; «Повторить» / «Записаться снова» opens «Время» with the same services and master at the nearest free day.
- [ ] M5 — «Перенести запись»: the sheet shows the day ribbon with counts and the C slot grid; moving a **test** booking works.
- [ ] M6 — Map card: nearest time on the right for a salon with free time today; list rows like home without strips. Promotions: magenta cards, «Выбрать услуги» opens the salon page services. Sign-in: outline method buttons on graphite, no indigo anywhere.
- [ ] M6 — Search the client screens for leftover indigo, blue-black cards or orange promotions; none remain (or they are listed in the status note).
- [ ] RM on overall: no scale on press, sheets fade instead of sliding, strips and day bars appear at their final size; haptics still fire.
