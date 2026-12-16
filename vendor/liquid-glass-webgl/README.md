# liquid-glass-webgl (engine only)

- `engine.js` is copied from `fffdsaw/fromm-viewer` commit `8f601f2` (`vendor/liquid-glass-webgl/engine.js`), which holds the library's engine with only its types removed: https://github.com/bilalgursen/liquid-glass (MIT, `LICENSE`).
- One preview change (2026-12-16): `frostedRadial` splits each tap's colours when `dispersion` is set (as `bent()` does), so the Settings 색수차 slider shows through the header's frost. Production's copy is unchanged.
- The build (`scripts/build-preview.py`) puts this file over production's copy, so production's own glass in the preview (buttons, menus, panels) and `overrides/preview-hic.js`'s header glass use it alike. Production's copy at `7b38ba7` is the same as `8f601f2`.
