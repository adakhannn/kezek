---
name: kezek-award-design
description: The quality bar for Kezek client screens — an award-level rubric (Awwwards / Apple Design Awards criteria adapted to a booking product), Kezek's signature elements, photo and motion rules, the "AI-made" tells to remove, and the process (references → 2–3 options → score → build → screenshot check). Load with kezek-client-design whenever you design, redesign or review a client-facing screen in the app or on the website.
---

# Kezek award-level design

`kezek-client-design` says **how** Kezek looks (tokens, components). This skill sets **how good** it must be.
The owner's words (8 Dec 2026): professional, not AI-looking, with animation where it helps — and above all
**convenient, clear and easy**. A screen that is calm but bland is not done; a screen that is striking but slower
to book from is wrong.

Order of authority on a conflict: the owner's decisions → `kezek-client-design` → this skill → `impeccable` →
the documents in `references/`.

## 1. Rubric — score every screen before you call it done

Score 1–10 on each line, with one sentence of evidence per score. **Any line below 8 → keep working.**

| Criterion | What 8+ looks like on Kezek |
| --- | --- |
| Clarity (usability) | A first-time client in Osh knows in 3 seconds what this screen is and what to press. One primary action. Nothing to read twice. |
| Speed to booking | No step, effect or modal that adds time on the way to «Записаться». Tap targets ≥ 44, thumb-reachable primary action. |
| Content | Real answers up front: salon photo, price «от …», rating or «Новый салон», nearest free time, address in one line. No filler text, no empty boxes. |
| Craft (design) | Consistent rhythm (4-pt), aligned edges, max three type sizes per card, tabular digits, light/dark both checked, ky text fits. |
| Character (creativity) | The screen is recognisably Kezek without the logo — through the signature elements below — and does not look like a template. |
| Motion | Movement explains (where a thing came from / went), ≤ 300 ms, never blocks input; reduced motion gives a calm fallback. |
| Accessibility | Contrast per `themeContrast`, labels for screen readers, 130 % font still fits, no meaning carried by colour alone. |

Put the table with your scores in the report for every screen you touched.

## 2. Signature elements (what makes it Kezek, not a template)

Use these consistently; do not invent new decoration per screen.

1. **Real photos, sized to the job.** Lists are compact rows (direction C): a 48 × 48 thumb (cover crop,
   logo or monogram from `monogram.ts`), radius 8 — the time, not the picture, leads the row. The salon page
   shows a 72 × 72 thumb; a 16:9 cover only at the top of the desktop side column and on the map card. Masters
   with photos; without one — the muted monogram, never an empty placeholder. Sizes: `CLIENT_DESIGN_DIRECTION.md`.
2. **Time as the headline.** Dates and times set large in Geist with `tabular-nums` (booking hero, next visit,
   «Вы записаны»). Free time is the most valuable content — show the nearest free slot wherever it is known.
3. **Warmth at moments of joy only.** The brand ribbon colours (`#fc9619 → #e32790 → #6d35d0`) stay restricted
   by `kezek-client-design`. Proposals to use the warm tone in more places (success, «Топ», selected category)
   are **proposals for the lead/owner** with 2–3 options and screenshots — do not change tokens on your own.
4. **One motion vocabulary.** Press = 0.97 scale; selection = colour fade + check pop + haptic tick; entering
   content = rise 8 px + fade, staggered for the first six items; navigation from a card to its page keeps the
   image in place (shared transition) where the platform allows. Use `motion.ts` / `motionPresets.ts` and the
   web `kz-*` keyframes — no ad-hoc durations.

## 3. "Made by AI" tells — remove on sight

- Gradients, glows, glassmorphism, neon borders, drop shadows on dark cards.
- Every block the same grey card with the same padding; three identical sections in a row.
- Empty containers: tall cards with one line, image boxes without an image, sections with a title and nothing useful.
- Generic hero copy («Лучший сервис для вас»), emoji as icons, badges that say nothing («Проверено», «Онлайн»).
- Centred everything; random icon styles; more than one filled button on a screen.
- Placeholder data shown as design («LIVE TEST Service»): judge with realistic content — long Kyrgyz names,
  no photo, one branch, many branches.

## 4. Process

1. **References.** Look at how strong products solve the same job. Kezek-relevant DESIGN.md analyses are in
   `references/` (Airbnb — marketplace with photos; Cal.com — booking; Revolut — mobile consumer app; Apple —
   type and motion; Linear — restraint). Take principles, never another brand's colours, fonts or logos.
   More in the upstream collection (VoltAgent/awesome-design-md, MIT).
2. **Options.** For a new or reworked screen, sketch 2–3 directions (in code or as annotated screenshots) and
   score each with the rubric. Pick one, say why; keep the best idea of the runner-up if it fits.
3. **Build** inside the design system (`kezek-client-design`, `kezek-engineering`): tokens, primitives, tests.
4. **Check by screenshots, not by reading code**: 375 px and desktop, light and dark, ru and ky, reduced motion on
   and off, empty / loading / error states. Website: Playwright (`playwright-cli` skill or the repo's Playwright).
   App: tests only during a batch; the device check happens once at the end of the batch
   (`kezek-device-testing`, the «Проверка на устройстве» list) — no EAS builds mid-batch.
5. **Report** the rubric table, before/after screenshot paths and what you left with the reason.

## 5. Using the general design skills

- `impeccable` — use its critique/audit/polish commands for a structured pass over a screen. Its scripts are not
  installed; use the text guidance only.
- Taste Skill is **not** installed as a skill (it registers a hook and runs Node/Chrome scripts, and it targets
  marketing sites). Two of its documents are in `references/`: `taste-system.md` (one accent, targets, contrast,
  no gradient buttons) and `taste-copy-tells.md` (phrases that read as machine-written). Its effects library
  (backgrounds, 3D, glow, animated components) is not for Kezek.
- `playwright-cli` — screenshots and checks of the website. Never attach it to the owner's browser
  (`attach --extension/--cdp`), never read or save cookies/tokens of real accounts, never touch prod data.

When any of them contradicts `kezek-client-design` (colour, gradients, density, motion amount), Kezek wins.
