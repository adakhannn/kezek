# Client redesign plan — work packages

**Status:** current plan, written 2026-12-07.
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
| A9 / W9 | both | all above | no | — |

App and website pairs (A1↔W1/W2, A2↔W3, A3↔W4, A4↔W5) should be reviewed side by side before each pair is called done: same order, same copy, same component shapes.

---

## Status — app packages (paused 2026-12-07)

The owner asked for a stopping point on 2026-12-07; the app work resumes from here. Lead decisions already made: **D1 = yes** (one 5-step order on both platforms, the review step is the confirmation, then «Вы записаны»), **D2 = yes** (the shared primary `Button` becomes solid accent `#4f46e5` with white text everywhere, staff and owner screens included).

**Done:** nothing user-visible yet.

**In progress: A0, slice 1 of 2 shipped** (`d798087e`, `chore(mobile): A0 slice 1 …`):

- `react-native-reanimated` ~4.1.7 + `react-native-worklets` 0.5.1, `expo-haptics`, `expo-font` in `apps/mobile/package.json`. `babel-preset-expo` adds the worklets Babel plugin by itself, so `babel.config.js` stays unchanged.
- Geist Regular/Medium/SemiBold/Bold static TTFs in `apps/mobile/assets/fonts/` (OFL, v1.800, Kyrgyz letters covered; `provenance.json`), embedded by the `expo-font` plugin in `app.json` as one Android XML family `Geist` with weights 400–700 and as iOS fonts. Code then uses `fontFamily: 'Geist'` + `fontWeight`.
- `assets/logo-wordmark{,@2x,@3x}.png` (logo without «CRM СИСТЕМА») and `assets/logo-mark{,@2x,@3x}.png` (people mark only).
- No code imports any of this yet: the app looks the same. The next EAS build carries the native modules. Gates: tsc, jest (134 suites), the pre-commit catalog/OpenAPI/i18n/encoding checks, `expo export --platform android` all pass. expo-doctor reports only the two problems that were there before (patch-version drift of expo/expo-constants/expo-dev-client/expo-web-browser/babel-preset-expo, and metro `watchFolders`).

**Next steps (A0 slice 2, then A1 → A2a/A2b → A3 → A4 → A9):**

1. Jest mocks in `apps/mobile/jest.setup.js`: a small hand-written `react-native-reanimated` mock (the package's own `mock.js` imports the full library), covering `Animated.View/Text`, `useSharedValue`, `useAnimatedStyle`, `withTiming/withSpring/withDelay/withSequence/withRepeat`, `Easing.bezier`, `useReducedMotion` (a `jest.fn`), and layout-animation builders. Also an `expo-haptics` mock.
2. `src/lib/haptics.ts`: a guarded `require('expo-haptics')`, so a dev client built before this slice does not crash on import.
3. Tokens: `colors.brand.ribbon` `#fc9619 → #e32790 → #6d35d0`, `colors.tone.promo`, `accent.text #a5b4fc`, `selected` fill/border, a six-hue muted monogram palette (add every pair to `themeContrast.test.ts`). `theme.ts` type scale per direction §2.3 with `fontFamily: 'Geist'`, plus a `tabular` helper. `typography.ts` and the components that set raw `fontSize` (`Button`, `Badge`, `ChipGroup`, `EmptyState`, `FeedbackBanner`, `Input`, `ConfirmDialog`, `SegmentedTabs`, nav header/tab styles) get the family too. `motion.ts` gets the §2.7 tokens with Reanimated easings.
4. Primitives: `Button` primary solid (pressed `#4338ca`, the loading spinner placed absolutely so the width stays the same, disabled stays grey); `MotionPressable` and `Skeleton` on Reanimated with reduced motion; `ChipGroup` and `SelectionRow` with one selection style + selection haptic; `Avatar` with the muted palette and an image fade-in. New: `EnterView`, `RibbonProgress` (an animated width with `LinearGradient` fill, role `progressbar`), `SuccessCheck` (no SVG dependency: a ribbon ring with fade+scale, a check spring), `SalonLogo`, `DayStrip` (56×64 chips with no words; an unavailable day shows its number struck through), `SlotGrid`. `Logo` with `variant` `full | wordmark | mark`. Export them from `ui/index.ts`, add tests in `designSystem.test.tsx`, and update `docs/mobile/UI_GUIDE.md`.
5. After slice 2: the lead makes an EAS preview build and checks it on the device (press scale, chip selection, skeleton with Android «Remove animations» on/off, primary buttons on staff/owner screens).

## Status — website packages (paused 2026-12-07)

Stopped at a logical point on the owner's request; work continues later from here.

- **W0 web foundation — done** (commit «feat(web): client design foundation (W0)»). The shared primary button is solid `#4f46e5` with white text in light and dark (D2), on every page including dashboard and staff; a loading button keeps its label. `globals.css` has the client tokens (`--accent-fill`, `--accent-on-fill`, `--accent-text`, `--selected-*`, `--promo-*`, `--surface-raised`, `--brand-ribbon`, `--radius-card/control/logo/sheet`), the direction's dark surfaces, and CSS-only motion (`kz-enter` with `--kz-i` stagger, `kz-fade-in`, `kz-sheet-in`, `kz-press`, `kz-select`, `kz-tabular`, keyframes `kz-pop` / `kz-check-draw`) on `--motion-*` tokens that `prefers-reduced-motion` collapses. New primitives in `apps/web/src/components/ui/`: `SalonLogo`, `RibbonProgress`, `SuccessCheck`, `SegmentedControl`, `DayStrip`, `SlotGrid` (tests: `apps/web/src/__tests__/components/ClientDesignPrimitives.test.tsx`). No page uses the primitives yet. All 11 visual baselines pass unchanged (Playwright v1.58.0 container, own local stack).
- **W1 shell and home — not started.** Nothing of W1–W5 or W9 is on `main`.
- **Next steps:** W1 (header burger below 1024 px fixes the ~800 px overflow; home without template blocks; salon cards with `SalonLogo`; replace the remaining hand-written gradient buttons in `HomeClientComponents`, `app/page.tsx`, `MobileHeaderMenu`, `StaffCabinetButton`, `AuthStatusServer`, `FullScreenStatus` with `buttonStyles`) → W2 → W3a/W3b (D1 = yes: Филиал → Услуга → Мастер → Время → Проверка, remove `BookingConfirmModal`, success state «Вы записаны»; read `app/b/[slug]/view.tsx` and `hooks/useBookingSteps.ts` first) → W4 → W5 → W9. Each package re-shoots the baselines it changes; the full e2e runs locally before W3b is pushed.
