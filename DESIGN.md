# DESIGN.md — ЛапаКлиринг

## Visual Direction
Clean Belarusian fintech-clarity meets warm human impact (T-Bank-native confidence, zero charity-guilt clutter). Mobile-first (`390px` for jury smartphones scanning QR) + crisp projector layout (`1440×900` for `/demo` and `/case/[id]`).

## Palette
- **Canvas:** `#F7F7F8` (subtle warm neutral), **Surface/Cards:** `#FFFFFF` with `1px solid #E5E7EB` (no nested double borders).
- **Primary Ink:** `#111315`, **Muted Ink:** `#5C6370`.
- **Primary Accent (CTA / Brand):** `#FFDD2D` (T-Yellow) with `#111315` text, hover `#F2CF1D`.
- **Paid / Verified:** `#10B981` (emerald) on `#ECFDF5` tint.
- **Held / Pending:** `#F59E0B` (amber) on `#FFFBEB` tint.
- **Antifraud Block / Alert:** `#EF4444` (crimson) on `#FEF2F2` tint.

## Typography
- **UI:** `IBM Plex Sans` (400, 500, 600, 700).
- **Numbers / BYN / UNP / ERIP codes:** `IBM Plex Mono` with `font-variant-numeric: tabular-nums`.
- **Live counters:** animate debt countdown (`paid_byn` / remaining `BYN`) with `@number-flow/react`.

## Components & Motion
- **UI primitives:** `shadcn/ui` + `@phosphor-icons/react` (no hand-drawn SVG icons).
- **Motion:** `motion/react` (`bounce: 0`, fast `180–240ms` transitions) — smooth emerald highlight when an SSE `lot_paid` event arrives on screen.
- **Stories Card (9:16 PNG):** bold editorial poster look (high-contrast photo + yellow pill badge + witty quote from the pet + bottom QR), generated on HTML5 Canvas / `html-to-image`.

## Anti-Slop Rules
- **Banned:** AI indigo/blurple (`#4f46e5`, `#6366f1`), `Inter` + `JetBrains Mono` cliché, sparkle emojis (`✨`), heavy drop-shadows, decorative gradients, or fake marketing filler.
