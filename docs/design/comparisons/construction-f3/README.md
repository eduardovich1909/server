# REGAL CONSTRUCTION · F3

Approved editable Figma frame [2:9](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=2-9), 1440×810. High-fidelity context and screenshot inspected. No static assets in this frame. Runtime CEF uses existing local Inter font; transparent scene, panel 1032×578, left 440×424 and right 528×424, red #D6293E, no fake raster. Neutral #393d42 background is deliberately injected **only** by the browser fixture.

Compared actual 1280×720 and 2560×1080 browser captures against the Figma render: panel proportions, header, 24px padding, card gaps, text hierarchy, requirements container and primary/native-map buttons match; unchanged small font rendering differences are browser rasterization. Exact per-state text is conditional on real kit availability, Important is disabled if no school. When both professions are returned, an additional compact switch is necessary for real navigation; courier retains its original lime styling. The builder's right card explicitly uses the native GTA fallback.

[1920×1080](../../implemented/construction-f3/construction-f3-1920x1080.webp) · [1280×720](../../implemented/construction-f3/construction-f3-1280x720.webp) · [1366×768](../../implemented/construction-f3/construction-f3-1366x768.webp) · [2560×1080](../../implemented/construction-f3/construction-f3-2560x1080.webp).

Playwright checked all four sizes, focus/ESC, server-only bridge IDs, mark/map buttons, unavailable state, mixed profession switching and school tabs. Existing courier, school and embedded map browser checks passed at the same four sizes (fixed old screenshot test selector to target the decorative image specifically). Native GTA waypoint, pause menu and NPC acceptance still pending.
