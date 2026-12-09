---
name: visual-asset-selection
description: Capture live web UI via CDP, index assets with regions/rights, fuzzy-search libraries, and zoom onto detail.
---

# Visual Asset Selection

## When & Why
Use to ground talking points in genuine product screenshots, UI recordings, charts, diagrams, or verified B-roll — never generic placeholders when real visuals exist or can be captured.

## Capabilities (`capture.ts`, `library.ts`, `acquire.ts`)
- **Automated Signed-Out Browser Capture (`action:"capture"` / `"fulfill"`)**:
  - Uses Playwright if installed, otherwise FRAME's Chromium/Edge CDP backend (`captureWithCdp`) with SSRF, DNS-rebinding, redirect, and download blocking.
  - Supports `deviceScaleFactor` (default 2), `mobile`, `colorScheme`, `fullPage`, `waitFor`, `scrollTo`, `selector`, `redact`, clean `highlightBox` metadata (without burning outlines unless requested), up to 200 DOM `regions` with labels/boxes, multi-step scripted `steps` + `markers`, and MP4 recording (`encodeCapturedFrames`).
  - Automatically detects sign-in walls (`sign-in` / `login` gates) instead of silently saving an auth screen.
- **Asset Library (`video_import {library}` & `video_inspect {what:"library"}`)**:
  - Actions: `list`, `search`, `locate` (deep asset + `regions`/`markers`/`segments` lookup), `dups` (64-bit `dhash` near-duplicate check), `recommend`.
  - Search supports Damerau-Levenshtein `<= 1` fuzzy matching and `aliases`, indexed across title, description, tags, regions, markers, and segments.
- **Framing & Region Zoom**:
  - `media_focus` preset / `focus` beat crops directly onto a named library `region` or `{x,y,w,h}` box, animating a clean zoom-in without distorting aspect ratio.

## Common Mistakes & Prohibitions
- **Never claim mocked illustrations are real product demos**: keep `provenance` and `genuine` truthful, and supply `rightsHolder`/`permission` in `licence` when needed.
- **Resolution & blankness**: minimum dimension `>= 270px` and max `>= 480px`; multi-frame check rejects blank white/dark captures.

## Required Validation
Verify captured/selected assets in `video_inspect {what:"library", action:"locate"}` and inspect rendered `review` frames to confirm crisp cropping (`Lanczos` scaling), aspect fidelity, and spoken relevance (`product-not-demonstrated` clear).
