# liquid-glass-webgl (engine only)

- `engine.js` is copied from `fffdsaw/fromm-viewer` commit `8f601f2` (`vendor/liquid-glass-webgl/engine.js`), which holds the library's engine with only its types removed: https://github.com/bilalgursen/liquid-glass (MIT, `LICENSE`).
- One preview change (2026-12-16): `frostedRadial` splits each tap's colours when `dispersion` is set (as `bent()` does), so the Settings 색수차 slider shows through the header's frost. Production's copy is unchanged.
- Used only by `overrides/preview-hic.js` for the header glass over the canvas-drawn list (every tab).
