# Mobile UI guide

**Status:** current engineering guidance, reviewed 2026-12-08 (direction C «Ритм», package M1: tokens and primitives).
**Audience:** anyone (people or agents) building or polishing a screen of `apps/mobile`.
**Prerequisites:** [CONTRIBUTING.md](../../CONTRIBUTING.md); the product-wide visual direction is in [UI_SYSTEM_FOUNDATION.md](../UI_SYSTEM_FOUNDATION.md), and this guide is its concrete mobile implementation. Client screens additionally follow [CLIENT_DESIGN_DIRECTION.md](../design/CLIENT_DESIGN_DIRECTION.md) (it wins there).
**Source of claims:** the code in `apps/mobile/src/constants/theme.ts`, `apps/mobile/src/constants/colors.ts` and `apps/mobile/src/components/ui/*`, checked by `apps/mobile/src/__tests__/components/designSystem.test.tsx`, `clientDesignPrimitives.test.tsx`, `rhythmPrimitives.test.tsx` and `themeContrast.test.ts`.
**Outcome:** every screen uses the same gutter, rhythm, surfaces, type and controls, so the app reads as one product.

## 1. The rules in one screen

1. **The navigation header carries the title.** A screen never starts with a second big title that repeats the header ("Новая услуга" under "Новая услуга"). If context helps, one muted `ScreenIntro` line ("Low Fade · Бишкек").
2. **One gutter: 16dp.** `Screen` applies it. Never add `padding: 20/24/26` to a screen container.
3. **Vertical rhythm:** 24 between sections (`layout.sectionGap`, the `Screen` default), 12 between items of a section, 16 between form fields.
4. **One card level.** A card never contains a card. Inside a card use rows, separators, `KeyValueRow`, fields. A section title sits on the page, above its card, not inside it.
5. **At most one primary button per screen** (ink: `#f1f3f6` fill, `#0b0c0f` text — no gradient anywhere on buttons; gate DC1 made this the primary on staff and owner screens too). Other actions are `outline`, `secondary`, `ghost`, `dangerText`, a `ListRow`, or a `Section` text action. An icon inside a primary button uses `colors.accent.onFill`.
6. **Copy:** short labels (1–2 words for tabs and chips, nouns for section titles). Helper text only when it prevents a mistake ("Квадратное фото до 5 МБ"), never a sentence under every heading. No developer words on client screens ("Live", "Режим данных", "синхронизирован"). Kelchi is not only for salons: the words for the place itself are in [GLOSSARY](../GLOSSARY.md#как-называть-место-куда-записываются).
7. **Dates and times are picked, never typed.** `DateField`, `TimeField`, `DateRangeField`, `DateNavigator`. No `YYYY-MM-DD` / `HH:MM` placeholders.
8. **Units live in the field:** `suffix="сом"`, `suffix="мин"`, `suffix="%"`. Paired values (price from/to, start/end) go side by side in a `FieldRow`.
9. **Touch targets ≥ 44dp** (`MIN_TOUCH_TARGET`), every icon-only control has an `accessibilityLabel`, every string comes from the i18n dictionaries in ru, ky and en.
10. **States:** loading = `SkeletonList`/`SkeletonCard` (a spinner only for a tiny inline wait), empty = `EmptyState`, failure = `ErrorState` with retry (FE-08: a failure is never shown as empty data).

## 2. Tokens

Import from `src/constants/theme.ts` (scales) and `src/constants/colors.ts` (palette). The older `colors.layout.*` and `typography.*` stay for existing code; new code uses the scales below.

| Token | Values | Use |
| --- | --- | --- |
| `space` | `xxs 2 · xs 4 · sm 8 · md 12 · lg 16 · xl 20 · xxl 24 · xxxl 32 · huge 48` | All paddings, margins and gaps. No other numbers. |
| `layout` | `gutter 16`, `sectionGap 24`, `itemGap 12`, `fieldGap 16`, `tabBarClearance`, `actionBarHeight` | Page structure; `Screen` applies most of it. |
| `radii` | `card 12 · chip 8 · sheet 16`; legacy `xs 6 · sm 8 · md 12 · lg 16 · xl 20 · xxl 28 · pill 999` | Direction C: cards, rows, panels, tiles, buttons, inputs `card`; chips, slots, 48 thumbs, status pills `chip`; sheet top corners `sheet`. `lg` stays on staff/owner cards. |
| `typeScale` | `display 28/34 · title 24/28 · time 20/24 tabular · headline 17/22 · bodyStrong 15/600 · bodyMedium 15/500 · body 15/22 · button 15/20 · callout 14/20 · caption 13/18 · label 12/16 · micro 11/14 tabular`, weights 400–600, all in Geist (`FONT_FAMILY`); `overline` and `metric` stay for staff/owner | `tabular` (`fontVariant: ['tabular-nums']`) for times, prices, day numbers and counts. At most three sizes on one card. |
| `surface` | graphite `canvas #0b0c0f = page < card #15171c < raised #1d2026 = emphasis`, `overlay rgba(0,0,0,.6)` | Depth comes from a lighter fill, not from borders or shadows. Page = `surface.page`; a card = `surface.card`; a pressed row, segmented track, sheet content block or skeleton = `raised`. |
| `text` | ink `primary #f1f3f6` · ink2 `secondary #a6acb8` · ink3 `tertiary #878d99` · `onAccent` (= on-ink) · `accent` · `success · warning · danger` | `tertiary` only for meta next to readable text. Hairlines: `border.subtle #262a31` (separators, bar tops), `border.light #343943` (hairline strong: outline controls). |
| `colors.tone.<accent/success/warning/danger/info/neutral>` | `{ fg, bg, border }` | Badges, status pills, tinted icons, error text. Each `fg` is AA on a card and on its own `bg` (tested). |
| `colors.accent.fill` / `fillPressed` / `onFill` / `text` | ink `#f1f3f6` / `#d4d8df` / `#0b0c0f` / `#f1f3f6` | The primary button; `text` (weight 600) for text actions («Изменить», «Все акции»). `accent.primary` is the same ink for the tab bar and timelines (switches: `colors.switch`). |
| `colors.selected` | `fill #f1f3f6` · `border #f1f3f6` · `onFill #0b0c0f` · `track` | Selection is ink: a chosen chip, segment, day or slot fills with `fill` and its text turns `onFill`; a chosen row (`OptionRow`, `ServiceToggleRow`) keeps its surface and gets a 1.5 dp `border` ring. Never put `text.primary` on `selected.fill`. |
| `colors.availability` | `free #a888f2 · freeSoft #221b33 · busy #2a2e36 · now #fc9619 · nowText #ffb457` | The colours of a time axis and nowhere else (the violet front of the home has its own, `colors.home`): violet = free time (strip cells, slot text, day bars), orange = now (the strip tick, the word «сегодня»). Violet never means selected. |
| `colors.switch` | `trackOn · trackOff · thumbOn · thumbOff` | Switches: green track with a light thumb when on, dark track with a grey thumb when off (pass `thumbColor={on ? thumbOn : thumbOff}`). Android draws the thumb wider than the track, so it must also be seen on the card. |
| `colors.brand.violet` | `#a888f2` | **Only** the booking progress line and the success ring. Never buttons, cards, borders, text or backgrounds. The mark has its own colours ([brand](../brand/README.md)). |
| `colors.home` | `front #3f1a8f · onFront · onFront2 · veil · field · rope #7a5bc4 · sign #ffb547 · onSign #2c1166 · signDeep #3f1a8f · signButton` | **Only** the Home tab and its header («Живые таблички»): the violet front, the ropes, the amber signs. No other screen takes these colours. Sizes of the screen are in `screens/home/homeScreenStyles.ts`. |
| `colors.tone.promo` | `{ fg #ff7db8, bg #3a1627, border }` | Magenta = offer: promotions only («Акция», benefit lines, the tag icon). |
| `colors.monogram` | six muted `{ bg, fg }` pairs | Salon monograms and avatar initials (`monogramColors(name)`). |
| `tone.accent`, `accent.indigo` | indigo | Legacy, staff/owner screens only (client screens are swept, M6). Do not add new uses. The indigo→pink gradient tokens (`colors.gradient`, `brand.primaryFrom/To`, `primary.*`) were removed in M9. |
| `colors.fill` | `input · track · skeleton · pressed · selected` | Control fills. |
| `elevation` | `none · card · raised · floating` | No shadows on cards (direction C). Shadows only for floating things (tab bar, toast); sheets and bottom bars use a surface fill and a hairline. |

```tsx
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';

const styles = StyleSheet.create({
    title: { ...typeScale.headline, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    box: { padding: space.lg, borderRadius: radii.lg, backgroundColor: colors.surface.card },
});
```

## 3. Components

All live in `src/components/ui/` and are re-exported from `src/components/ui/index.ts`. Existing APIs (`Card`, `Input`, `Button`, `EmptyState`, `SegmentedTabs`) stay backward compatible.

| Component | When to use | Notes |
| --- | --- | --- |
| `Screen` | The root of every screen | Page background, 16dp gutter, 24dp gaps, pull to refresh (`refreshing` + `onRefresh`), bottom room for the floating tab bar (`tabBar`), sticky `footer`, `keyboard` for forms. `scroll={false}` when the screen owns a `FlatList`. |
| `ScreenList` | A page whose rows can be many (history, bookings) | The same page with virtualized rows: `data` + `renderItem`, everything above and below the rows as `header` and `footer` **elements**. Never put a `FlatList` inside a `Screen` that scrolls. |
| `ScreenIntro` | Optional first line of context | One muted line, max two lines. Not a title. |
| `Section` | A titled group on the page | `title`, optional `caption`, a text action (`actionLabel` + `onAction`) or `right`. No box. |
| `Card` | One grouped surface | Variants: `plain` (default for new work: filled, no border), `elevated` (legacy default), `outlined`, `accent` (the one highlighted block), `muted`. Padding `md` (16) for new work. Never nested. |
| `ListGroup` + `ListRow` | Menus, settings, short lists, people | Row = icon or `leading` (Avatar), title, subtitle, `value` / `trailing` / chevron / switch (`switchValue` + `onSwitchChange`). `destructive` for sign out / delete. A group draws hairline separators; `inset` indents them past the icon. |
| `KeyValueRow` | Label – value lines (booking details, payouts) | `emphasis` for a total, `tone` for a colored value; `leading` puts an element before the value (Avatar 32 for «Мастер»), `detail` a grey second line (short address), `onPress` makes the row a 44 dp button with a chevron (branch → map). |
| `StatTile` + `StatGrid` | KPIs | `StatGrid columns={2|3}`. Value colored by `tone`. Optional `onPress` to drill down. |
| `Badge` / `StatusPill` | A short label / a record state with a dot | Tones from `colors.tone`. Do not invent new pill styles. |
| `ChipGroup` | Filters and small single/multi choices | One line that scrolls sideways (bleeds to the screen edges) — chips never wrap into ragged rows. A chip is never wider than the row: a long label wraps to two lines inside it. `layout="wrap"` only for a short fixed set inside a form. Radius 8, surface + hairline; selected chip = ink fill + on-ink check. `count` shows a number. |
| `ChoiceChips` | The current choice of the time step that opens its editor | «**Женская стрижка** 1 ч», «Любой мастер ▾»: wrap row, 36 visual / 44 touch, radius 8; each chip is a button. |
| `SegmentedTabs` | 2–4 views of one screen; the C day switch | Surface track with a hairline, 44 high; the chosen segment sits on the canvas with a hairline-strong ring and ink text (`callout`). No sliding pill. Labels never wrap (one line, scales down slightly). More than three tabs scroll. Keep labels to one word ("Календарь", "Ресепшен", "Список"). |
| `FormField` | A text field | `label`, `required`, `hint`, `error`, `prefix`/`suffix` units, `multiline`. Built on `Input` (which also gained these props). |
| `PhoneField` | Every phone number (the website has the same `components/ui/PhoneField`) | «+996» is already shown, the person types 9 digits; `+` starts a number of another country (`forCode` where a WhatsApp code is sent: only +996 gets one). `value`/`onChangeText` carry the E.164 text, a saved number is not rewritten until edited. Rules: `packages/shared-client/src/phoneInput.ts`; send with `phoneToSend`, check with `isPhoneIncomplete`. Never a plain field with a «+996…» placeholder; search boxes stay plain. |
| `FieldRow` | Two or three short fields side by side | Price from/to, percent master/salon, lat/lon. |
| `FieldGroup` | A titled block of fields inside a form | Overline title ("НАЗВАНИЕ", "ВРЕМЯ И ЦЕНА"); use several groups instead of one long flat stack. |
| `CheckboxRow` / `RadioRow` / `SwitchRow` | Choices with labels | The whole row toggles. `CheckboxRow` accepts `leading` (an Avatar) and `accessibilityLabel`, when the label alone does not say what the tick means («Понедельник: Рабочий день»). Use `SwitchRow` for on/off settings, checkboxes for "which of these". |
| `TickList` | Ticks in a list: a master's services, a service's masters | One line says how many are ticked and ticks or clears all of them; `all={false}` where every tick is saved at once. |
| `Fold` | A part of a form most people leave as it is («Дополнительно») | Folded under its name with a hint of what is inside; `keepOpen` while something inside needs attention. |
| `DateField` | One date | Shows "Чт, 26 ноября 2026" in the app language, opens the native calendar (Android dialog, iOS sheet with inline calendar), `minDate`/`maxDate`, `clearable`, `timeZone` (business tz decides "today"). Values are `YYYY-MM-DD` business dates. |
| `TimeField` | A time of day | 24-hour native clock, `minuteInterval`, `compact` for schedule rows ("09:00 – 18:00"). Values are `HH:MM`. |
| `DateRangeField` | A period | Two DateFields side by side; the end follows the start. |
| `DateNavigator` | Day-by-day stepping **where the website also steps** | ‹ date › + "Сегодня" (its slot stays laid out on today, so the arrows never move); the date label opens the calendar. `step={7}` for weeks, `format` for a custom label. The opsKit `Stepper` (`pickDate` prop) and manageStaff `DateStepper` now open the calendar the same way. |
| `useNativePicker` | A custom control that needs the picker | `const picker = useNativePicker(); picker.open({ mode, value, onPick })` and render `{picker.sheet}`. |
| `LanguageSwitcher` / `LanguageRow` (`src/components/LanguageSwitcher.tsx`) | The app language | Globe + the language's own name; opens a `Sheet` with three `RadioRow`s. The button is in the Home header (white there: `color`) and on sign-in, the row is first in Profile. Same control as in the website's header. Do not add flags or KG / RU / EN codes. |
| `Avatar` | A person | Photo (`uri`) fading in (180 ms) over initials on a stable muted colour; falls back to initials if the photo fails. Sizes: 32 dense, 40 list, 44 cards, 56–64 headers, 88 profile. `ring` for selected / "you". |
| `SkeletonList` / `SkeletonCard` / `SkeletonBlock` | Loading | Blocks on `raised`, pulse 1.2 s opacity 0.6 ↔ 1; the pulse stays with reduced motion (it is opacity only). |
| `MotionPressable` | Anything pressable | Press-in 100 ms ease-out to `scale`: `firm` 0.97 (buttons), `subtle` 0.98 (rows, cards), `small` 0.95 (tiles, slots, day chips, +/✓); springs back on release (220 ms, 0.7). Reduced motion: dims to 0.85 instead. `style` styles the inner view — flex on it does nothing to the outer pressable, wrap it in a `View`; its opacity is the press feedback, so put a dim on an inner view. `animateColors` fades bg/border changes over 160 ms. |
| `OptionRow` | A choice in a list of cards (branch, master, service) | Title, `meta`, `detail` (price), `leading` (Avatar). Single choice shows a check, `multiple` a checkbox; selected = surface with a 1.5 dp ink ring; selection haptic. |
| `ServiceToggleRow` | A service on the salon page | Name (2 lines), duration, price, a 40 dp +/✓ toggle; the whole row is a checkbox. Chosen: ink ring + ink ✓ (pop). `notCombinable`: dimmed, no toggle, «Нельзя совместить с выбранным», not tappable. |
| `SalonThumb` | A salon's square visual (map and favourites rows 48, salon page 72; the plates of the home have the logo or the icon of the service) | Cover (centre crop) → logo (contained, 6 dp inside) → one-letter monogram; never an empty box; a failed image falls to the next source. Radius 8 at 48, 12 at 72. `onPress` + label for the salon page photo. |
| `SalonLogo` | A salon (older screens) | Logo in a soft square (radius = size/4) or the first-letter monogram on a muted fill; 32 recent, 56 cards. The monogram skips quotes and «салон», «красоты», «барбершоп», «студия» (`monogramLetter`). |
| `AvailabilityStrip` | A branch's day rhythm on the salon page (`big`; not on the time step since 22.12.2026: the day ribbon and the count say it, audit U22; not in lists since 28.12.2026: a plate says one time, `small` has no user) | 30-min cells over the working window: free = tall violet bar, busy = thin line, the orange now tick (today), axis «9 12 15 18 21» (hidden below 280 dp). Data from props (package S). Reads as «Свободно 14:00–16:00, …» (`formatFreeRanges`); `decorative` inside a row, `showText` on the salon page. `animateOnMount` fills it once (≤ 600 ms). |
| `SummaryBar` | The bottom action bar of the salon page and the time step | Render only while there is a choice; slides up / down. `inline`: summary + ink button on the right; `stacked`: time + price, caption, full-width button. A region with a polite live summary. |
| `Sheet` | Master, branch, day and search sheets | Bottom sheet on `Modal`: surface, 16 top corners, scrim, `headline` title, «×» 44, scrolling content; spring up, 180 ms down, drag down to close. Keep it mounted and drive `visible`. |
| `EnterView` | First appearance of a list item or step content | Fade + 8 dp rise, 220 ms, stagger 30 ms for the first six (`index`). Mount-only, so refreshes do not replay it. Reduced motion: fade only. |
| `RibbonProgress` | The booking flow progress | 3 dp line, brand violet fill, 280 ms; a `progressbar` named «Шаг 2 из 5: Услуга». |
| `DayStrip` | Picking a day (the C day ribbon) | 56×72 chips radius 12, no words inside (weekday, number, month only where it changes); `count` draws the free-time bar (violet, min(count/12, 1); `null` = loading skeleton). Chosen day = ink. A day without free time is transparent with a hairline, disabled, its number struck through in ink3, with a full screen-reader label. |
| `SlotGrid` | Picking a time | Groups (Утро / День / Вечер), 44 dp slots radius 8, violet time on free-soft, chosen = ink; `columns` per row, tabular digits. `layout="rows"` puts the group label in an 86 dp column with hairlines between groups (the C time step). |
| `SuccessCheck` | The booking-created moment | Brand violet ring + check (ring 420 ms, check spring); fade only with reduced motion. The caller plays `successHaptic()`. |
| `Logo` | The brand ([rules](../brand/README.md)) | `variant`: `wordmark` (the sign and the word, top bars), `mark` (the sign alone, sign-in). |
| `EmptyState` | Nothing here yet | Ink icon 24 in a 48 raised circle, `headline` title, one ink2 `body` line, one action (ink primary when it is the only action on the screen, else outline). `compact` inside sections. |
| `ErrorState` | A failed read | Defaults to "Не удалось загрузить / Проверьте соединение / Повторить" in the app language; pass `onRetry`. |
| Toast (`useToast().showToast`) | A short result of an action ("Запись перенесена") | Opaque raised surface with a tone edge, below the navigation header (`layout.headerHeight`), stays for the time its text needs (min 3 s, errors and warnings min 5 s, max 10 s), closes on tap. A form error belongs under its field (`FormField error`), not in a toast. |
| `ButtonRow` | Two or more buttons of one choice («Отмена · Сохранить», the actions of a card) | Equal shares while every label fits; a longer one (Kyrgyz, a narrow phone, large letters) takes its own line instead of being shrunk and cut. The buttons inside have no `fullWidth`. `mainLast` when the main button follows «Отмена»: one under another it comes first; `mainLast="wide"` in forms and sheets, where it also takes the room «Отмена» does not need. `columns={2}` makes a 2×2 grid of four. Never a plain row with `flex: 1` around buttons. |
| `ActionBar` | Sticky bottom actions of a stack form or a flow step | One primary + optional secondary (left). Pass as `footer` of `Screen`. **Not on tab screens** (the floating tab bar covers it) — put the save button at the end of the content there. |

## 3a. Motion and haptics

Tokens in `src/constants/motion.ts` (direction C §6: `press` with its `release` spring, `pressScale`, `select`, `check`, `strip`, `dayBar`, `enter`, `swap`, `progress`, `autoAdvance`, `sheet`, `headerTitle`, `skeleton`, `success`), Reanimated easings `reEasing.out` / `reEasing.inOut` / `reEasing.strip` and CSS-transition curves `cssEasing`. New work animates with Reanimated 4 (`react-native-reanimated`): CSS transitions for state changes, layout animations (`motionPresets.ts`) for enter, shared values only for press and gestures. Never animate tab switches, scrolling, refreshes or text; never ease-in.

Reduced motion (`useReducedMotion()`): keep opacity and colour, drop translate, scale, stagger and overshoot. Every primitive above already does this.

Haptics go through `src/lib/haptics.ts` (`selectionHaptic`, `successHaptic`, `errorHaptic`), never `expo-haptics` directly: the helper is a no-op on a build without the native module. Selection on a chosen chip/day/slot/row, success when a booking is created, error when creation fails.

Tests: `jest.setup.js` mocks Reanimated (animations jump to their target; `useReducedMotion` is a `jest.fn`) and `expo-haptics`.

## 4. Layout recipes

### A list screen

```tsx
<Screen refreshing={refreshing} onRefresh={refresh}>
    <ScreenIntro>{business.name}</ScreenIntro>
    <Button title={t('manageStaff.staff.addStaff')} onPress={add} fullWidth />
    <Section>
        <Input value={query} onChangeText={setQuery} leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />} />
        <ChipGroup options={filters} value={status} onChange={setStatus} />
        {loading ? <SkeletonList /> : error ? <ErrorState onRetry={retry} /> : (
            <ListGroup>
                {rows.map((row) => (
                    <ListRow key={row.id} leading={<Avatar name={row.full_name} uri={row.avatar_url} />}
                        title={row.full_name} subtitle={row.branch}
                        trailing={<StatusPill label={t('…active')} tone="success" />}
                        onPress={() => open(row)} />
                ))}
            </ListGroup>
        )}
    </Section>
</Screen>
```

Reference: `screens/manageStaff/ManageStaffListScreen.tsx` (each row keeps its quick actions under a hairline because the website offers them in the list).

### A form

```tsx
<Screen keyboard footer={<ActionBar primary={{ title: t('…save'), onPress: save, loading: saving }} />}>
    {formError ? <FeedbackBanner variant="danger" message={formError} compact /> : null}
    <FieldGroup title={t('…group.name')}>
        <FormField label={t('…langRu')} required value={name} onChangeText={setName} error={errors.name} />
    </FieldGroup>
    <FieldGroup title={t('…group.pricing')}>
        <FormField label={t('…durationLabel')} suffix={t('…unitMin')} keyboardType="number-pad" … />
        <FieldRow>
            <FormField label={t('…priceFrom')} suffix={t('…unitSom')} keyboardType="decimal-pad" … />
            <FormField label={t('…priceTo')} suffix={t('…unitSom')} keyboardType="decimal-pad" … />
        </FieldRow>
    </FieldGroup>
    <Section title={t('…group.availability')} actionLabel={t('…selectAll')} onAction={selectAll} gap={0}>
        <Card variant="plain" padding="md">
            {branches.map((b) => <CheckboxRow key={b.id} label={b.name} checked={…} onChange={…} />)}
            <SwitchRow label={t('…activeTitle')} value={active} onChange={setActive} />
        </Card>
    </Section>
</Screen>
```

Reference: `screens/manage/catalog/ServiceEditScreen.tsx`.

### A hub (tab screen)

Hero (the entity with an `accent` card), then the sections as an even grid of equal tiles (2 columns, icon in a tinted square + label), then the live list, then secondary links as a `ListGroup`. Reference: `screens/dashboard/DashboardScreenSections.tsx`. Use `Screen tabBar`.

### A client flow step (booking)

`screens/booking/BookingStepLayout.tsx` (direction C §4.1, §5.3): services are chosen on the salon page, then two steps — `BookingStepScreen step="time"` («Время», `BookingStep5Time`) and `step="review"` («Проверка», `BookingStep6Confirm`). The frame draws the 3 dp `RibbonProgress` («Шаг 2 из 3: Время»), the context line (salon · branch) and the content; the header holds back and «×» (`BookingCancelButton`, which asks only when something was chosen). No footer «Назад». «Время» passes its own `footer` (`SummaryBar`); «Проверка» passes `next`. Master and branch are `ChoiceChips` that open `MasterSheet` / `BranchSheet` (options are `BookingOptionRow`). The entry `BookingScreen` never shows a step: it applies the preset and replaces itself with «Время» or the salon page. After «Записаться», `BookingDoneScreen` («Вы записаны») replaces the flow. (The old branch / service / master steps were removed in M9.)

### A settings / profile screen

Hero (Avatar + name), then `Section` + `Card variant="plain"` per topic, links as `ListGroup` with `ListRow`s, sign out as a `destructive` row. Reference: `screens/profile/ProfileScreenSections.tsx`.

## 5. Dates and time zones

- A business date is `YYYY-MM-DD` on the business calendar (`businesses.tz`, default Asia/Bishkek), a time is `HH:MM` on the business clock ([Модель дат](../DATE_HANDLING_MODEL.md)).
- The pickers carry the value as a device-local `Date` with the same calendar fields (`utils/pickerValues.ts`) and read it back field by field, so the phone's own zone never shifts the day.
- "Today" for an empty field and the "Сегодня" shortcut come from the business time zone: pass `timeZone`.
- Booking day strips stay as horizontal day chips (the booking window is a short fixed list, as on the website): the client flow uses `DayStrip` on its «Время» step, the staff create booking its own chips.

## 6. Photos

`screens/staff/StaffAvatarEditor.tsx` is the master's own photo (website `/staff` avatar block): gallery with the system square crop (`allowsEditing`, `aspect [1,1]`), the website limits (image, ≤ 5 MB) checked before upload, upload with progress (`lib/staffAvatar.ts`, XHR multipart to `POST /api/staff/avatar/upload` with `X-Kezek-Staff-Id`), remove with confirmation (`POST /api/staff/avatar/remove`). Show people with `Avatar` and their `avatar_url` wherever the data has it.

## 7. Checklist for a polished screen

- [ ] Root is `Screen` (with `tabBar` on tab screens); no own container padding.
- [ ] No second title; at most one `ScreenIntro` line.
- [ ] Sections titled on the page; one card level; no bordered box around every block.
- [ ] One primary button; others outline/ghost/rows.
- [ ] Chips on one scrolling line; tabs single-line with short labels.
- [ ] Forms grouped (`FieldGroup`), units as suffixes, pairs in `FieldRow`, checkboxes/switches as rows, sticky `ActionBar` on stack forms.
- [ ] Every date/time is a picker.
- [ ] Skeleton while loading, `EmptyState` when empty, `ErrorState` with retry on failure.
- [ ] People shown with `Avatar`.
- [ ] Strings in ru/ky/en; touch targets ≥ 44; labels for icon-only controls.
- [ ] `pnpm -C apps/mobile typecheck`, `npx jest`, `pnpm -C apps/mobile lint` pass; render tests updated for changed texts.
