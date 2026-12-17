---
name: MotionSites
description: Use when designing award-style animated landing pages — MotionSites premium prompt templates via its MCP server, plus the generic motion-pattern checklist (aurora mesh backgrounds, oversized display type, staggered blur reveals, spotlight glass cards, magnetic CTAs).
---

# MotionSites

Library of premium, copy-paste website design prompts/templates ("award-level
websites in minutes"), sold on paid plans at https://motionsites.ai.

## MCP server (installed globally)

MotionSites ships an MCP server with OAuth (no API key):

- Endpoint: `https://studio.motionsites.ai/api/mcp`
- Installed with: `opencode mcp add motionsites --global --url https://studio.motionsites.ai/api/mcp`
- Finish connecting: run `/mcps` in OpenCode, select `motionsites`, sign in
  with a MotionSites account (paid plan required to unlock designs/code).
- After connecting, ask the agent for a website design: it finds matching
  MotionSites designs, you pick one, and it builds from the real design.
  Tools appear as `tools.motionsites_<tool>(...)` in Code Mode.

Do not reproduce MotionSites' premium template code/prompts without the
user's plan/access. Generic patterns below are safe to apply anywhere.

## Motion pattern checklist (distilled)

1. **Hero**: oversized display type (often behind/around the subject),
   aurora or mesh-gradient background, subject as the main character.
2. **Entrances**: staggered letter/word reveals (blur + rise), cards fading
   up with blur as they enter the viewport (`IntersectionObserver`).
3. **Surfaces**: glassmorphism cards (translucent fill, hairline border,
   backdrop blur) with a cursor-tracking spotlight glow on hover.
4. **CTAs**: magnetic pull toward the cursor, shine-sweep on the primary
   action, soft colored shadow lifting on hover.
5. **Depth**: subtle mouse/scroll parallax between background type, subject,
   and foreground UI.
6. **Rhythm**: full-viewport sections, generous spacing, smooth scrolling,
   one clear scroll cue; honor `prefers-reduced-motion` everywhere.
7. **Performance**: animate `transform`/`opacity`/`filter` only; keep blur
   radii and blob counts modest on low-power devices.

Applied in this repo: `website/index.html` (see comments citing the pattern
per block).
