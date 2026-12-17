---
name: React Bits
description: Use when building animated landing pages with React Bits components (SplitText, BlurText, Aurora, SpotlightCard, Magnet, ShinyText, FadeContent) — install via the shadcn CLI, copy component source, or replicate the patterns in vanilla CSS/JS for static sites.
---

# React Bits

Animated React component library: 237 free components you customize in the
browser, then install as source you own.

- Site: https://reactbits.dev
- Source: https://github.com/DavidHDev/react-bits
- Categories: Text Animations, Animations, Components, Backgrounds, Micro Interactions

## Install (React projects)

Every component installs as source code via the shadcn CLI:

```bash
npx shadcn@latest add @react-bits/SplitText-TS-TW
```

Swap `SplitText` for the component; the suffix picks the variant:
`JS` or `TS`, then `CSS` (plain CSS) or `TW` (Tailwind). Requires a shadcn
setup in the target project (including the `@react-bits` registry). Then
import and render the installed component.

By hand instead: open the component's Code tab on reactbits.dev, pick
language/styling, copy the files, and install the dependencies listed there
(typically `motion`/`gsap` and CSS). Tune props in the on-site customizer first.

## Components worth reaching for

| Component | Effect |
| --- | --- |
| `Aurora` | Animated blurred gradient-mesh background |
| `SplitText` | Per-letter/word staggered rise-in on load |
| `BlurText` | Per-word blur + rise reveal when scrolled into view |
| `ShinyText` | Animated shine sweep across text |
| `SpotlightCard` | Card whose glow + border follow the cursor |
| `Magnet` | Element is magnetically attracted to the cursor |
| `FadeContent` | Fade/blur/translate reveal on scroll into view |
| `ClickSpark` | Spark burst at the click point |

Verify current names/props on the site before use; the catalog grows.

## Static / no-build sites

This repo's `website/` is a dependency-free static page, so React Bits
components are replicated as vanilla CSS/JS patterns instead of installed:

- Aurora -> blurred gradient blobs drifting on transform keyframes (GPU-cheap)
- SplitText -> JS-split letters, staggered `translateY`/`opacity` transitions
- BlurText / FadeContent -> `IntersectionObserver` adding a class that
  transitions `filter: blur()` + `translateY` + `opacity`, staggered per word/card
- SpotlightCard -> `--mx`/`--my` CSS vars from `pointermove`, radial-gradient overlay
- Magnet -> `pointermove` translate toward cursor (max ~6px), reset on leave

If `website/` is ever migrated to React/Vite, replace the vanilla replicas
with the real components above via the shadcn CLI.
