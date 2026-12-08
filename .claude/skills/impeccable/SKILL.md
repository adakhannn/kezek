---
name: impeccable
description: "Structured design passes for Kezek screens (website and native app): critique against a rubric, audit (accessibility, responsiveness, performance), polish, layout, typography, copy (clarify), simplify (distill, quieter), harden (errors, i18n, edge cases), onboard (empty and first-run states), adapt (screen sizes, iOS/Android). Text guidance only. Load with kezek-client-design and kezek-award-design when you review or refine a screen."
license: Apache 2.0 (upstream pbakaus/impeccable v4.13.1; see LICENSE)
---

# Impeccable (Kezek cut, text guidance only)

A trimmed copy of the upstream `impeccable` skill, installed 8 Dec 2026 after a security read.

**What was left out and why.** The upstream skill runs a launcher (`scripts/impeccable`) that downloads and runs a
native binary, installs hooks into Claude Code / Codex / Cursor settings, injects a live-editing script into the
app, and can save reports to an external Impeccable account. None of that is installed here. So:

- There is no `scripts/` folder. Skip every step in the references that runs `scripts/impeccable …` (`context`,
  `detect`, `shot`, `font-fetch`, `critique-storage`, `audit-storage`, `live`, `pin`, `hooks`, `doctor`), mentions
  `npx impeccable` / `impeccable login` / «Saved to Impeccable», or starts `live-server`. Do the check by hand instead:
  screenshots via the repo's Playwright or the `playwright-cli` skill (website), tests and the end-of-batch device
  pass (app).
- Links to reference files that are not in `reference/` (new-work*, craft, routing, critique, animate, colorize,
  bolder, overdrive, live, generate, hooks, doctor, init, document, foundations, visualize, …) were left out on
  purpose: they need the CLI or push gradients, shaders, large colour fields or long entrances that conflict with
  Kezek's rules. Ignore those links.
- Context: there is no PRODUCT.md. Read `kezek-client-design` (rules), `kezek-award-design` (quality bar),
  `docs/design/CLIENT_DESIGN_DIRECTION.md` and, for the app, `docs/mobile/UI_GUIDE.md`.

**Authority.** Owner decisions → `kezek-client-design` → `kezek-award-design` → this skill. In particular, ignore
advice here to add coloured rails or tinted grounds, Dynamic Color, blur/glass, or entrances longer than 300 ms.

## Modes

Kezek client screens are **Operate** (the visitor completes a task: find a salon, book, manage a visit) — see
[operate.md](reference/operate.md) and [mode-operate.md](reference/mode-operate.md). Legal pages and help are
**Read** — [mode-read.md](reference/mode-read.md). Scanability, consistency, native expectations and the real
usage scene outrank expression; brand lives in precise details.

Before any UI edit, read [craft-floor.md](reference/craft-floor.md): the quality floor and the absolute bans.

## Passes

| Pass | Use when | Reference |
| --- | --- | --- |
| critique | Score a screen (cognitive load, hierarchy, heuristics) | [critique-rubric.md](reference/critique-rubric.md) |
| audit | Accessibility, responsiveness, performance — website / native | [audit.md](reference/audit.md) · [audit.native.md](reference/audit.native.md) |
| polish | Final pass before shipping | [polish.md](reference/polish.md) |
| layout | Spacing, rhythm, hierarchy | [layout.md](reference/layout.md) |
| typeset | Type hierarchy (keep Geist; no new fonts without the owner) | [typeset.md](reference/typeset.md) |
| clarify | Labels, errors, UX copy (ru/ky/en) | [clarify.md](reference/clarify.md) |
| distill | Strip to essentials | [distill.md](reference/distill.md) |
| quieter | Tone down a loud screen | [quieter.md](reference/quieter.md) |
| harden | Errors, i18n, edge cases, long Kyrgyz text | [harden.md](reference/harden.md) |
| onboard | Empty states, first run | [onboard.md](reference/onboard.md) |
| delight | Small memorable touches — within the motion vocabulary of kezek-award-design | [delight.md](reference/delight.md) |
| adapt | Screen sizes; native platforms | [adapt.md](reference/adapt.md) · [adapt.native.md](reference/adapt.native.md) · [ios.md](reference/ios.md) · [android.md](reference/android.md) |
| optimize | UI performance | [optimize.md](reference/optimize.md) |
| shape | Plan UX before code | [shape.md](reference/shape.md) |
| extract | Pull repeated UI into the design system | [extract.md](reference/extract.md) |

`android.md` mentions `adb shell settings put` for checks on the emulator: restore every setting afterwards, and
follow `kezek-device-testing` (one build per batch).

## How to design (upstream principles that apply)

- **The brief wins.** Kezek's pinned rules (tokens, one accent, Geist, dark-first) are the brief.
- **Refinement preserves.** Keep the incumbent identity, behaviour, copy and anything outside scope; ask before
  replacing factual copy. A redesign of the visual world is a proposal for the lead/owner, not a side effect.
- **Verify by looking** at the rendered result at the sizes it ships at; batch the checks.
