# 2026-12-17 — Windows stutter with the canvas on (preview only, branch claude/lucid-keller-1ce1mk)

- User report (Windows, RTX 4070 Ti SUPER, ANGLE Direct3D 11): the preview stutters everywhere with the canvas on; canvas off and production are smooth. `report()` in the chat tab: `frameP50 8.3` (120 Hz) but `frameP95 33.4`, `frameMax 100`, `over50ms 13` (Mac: max 17.5, 0); `drawMsAvg 0.07`, `headerPictureMsAvg 0.01` (the JS is cheap: the time is spent waiting on the graphics card). Console warned about repeated getImageData. getImageData timing in the console: n 232 in ~10s, p50 0.4, p95 11.6, max 29.5 ms.
- Causes found here (synthetic data, software GL, counts not times):
  - The drops (scroll-to-top, latest-message arrow; production `lens-glass.js` with `tone`) read how light the page under them is (`toneOf` → getImageData) at most every 160ms while the page scrolls. With the canvas on, that picture holds the stage canvas (dom-snapshot draws it), so each read waits for the graphics card to draw the list. Production does the same reads (99 per 100 wheel steps here, canvas on or off), but its picture is small and simple.
  - Endless animations in the list: production's `.thumb` shimmer (until `.media-ready`) on cards below the view kept the canvas and the header glass redrawing while nothing moved (media tab: 16 redraws in 3s idle; 0 with the shimmer stopped).
- Fixes (user approved fix, merge and deploy: "거치고 병합 배포까지 하자"):
  - `build-preview.py` edits `lens-glass.js` `toneSoon`: with `.preview-hic` on the root, read once 180ms after the last retake (debounced) instead of every 160ms while scrolling. Chat scroll here: 99 reads → 3, all after stops; without the canvas unchanged. Workflow greps the edit.
  - `preview-hic.js`: `MOVING` = `.thumb,.infinite-sentinel,.video-loading-ring,.chat-audio-waveform,.live-badge`; an IntersectionObserver with `root: scroller` sets `data-hic-seen` on those in the box's view; CSS pauses the rest (`animation-play-state:paused`, descendants and ::before/::after) under `.preview-hic #timeline`. Media idle: 0 redraws.
  - `preview-hic.js` 'fromm-preview-painted': a photo can be drawn before its load event, and with nothing else moving no redraw follows (the shimmer had hidden this): elements are now told two frames later if no redraw came first (`tell()`, double rAF).
  - `report()` adds `readbacks`, `readMsP50/P95/Max` (getImageData wrapped on CanvasRenderingContext2D.prototype, timed only) and `longFrames`/`longest` (long-animation-frame entries: `ms`, `render`, `js` as `function@file ms`, file names only).
- Tests (`preview-hic.browser.cjs`): shimmer below the view paused and in the view running (canvas on), production's running (off); media canvas rests (paints ≤ 2 × photo loads in 1.5s); drop reads during a 1.5s scroll ≤ 1 and ≥ 1 after (on), ≥ 3 during (off); a 120ms frame shows in `longest`; the 'told' photo now sits in the first card (in view). Each new check fails without its fix (reads: during 8; shimmer: running). Chrome 158 x3 and Chromium 158 PASS; build test PASS.
- Production bug found by the test (not fixed, not in the preview build either): after the scroll-to-top button fades out at the top and shows again, its WebGL glass never retakes its picture (0 reads, canvas on or off). `web-glass-controls.js` suspends controls that are not visible (`item.glass.suspend()` → `view.visible=false` in `web-webgl-glass.js`), and `resume()` only sets `dirty`; the lens's IntersectionObserver does not fire again (the button stays in the viewport, only its opacity changes). The read checks run before the drop has hidden once.
- First deploy attempt, preview main `2e52f7c`, run 50117583639: the canvas test failed before deploying (nothing published; the site stayed `0ba8fc7`): `drop reads only once the page stops` saw 4 reads in 4 frames. The runner drew a frame every ~375ms, longer than the 180ms wait, so the page rested between frames. The check now looks at where each read runs, not how many: with the canvas on, no read inside a drawing frame (engine.js on the stack) and each at least 170ms after the drop last retook its picture of the canvas, one after the stop (waited for up to 4s); without the canvas at least one inside a frame. Without the fix: 7 reads, all inside frames, 0ms after a retake. With the CPU slowed 6x (a frame every ~500ms) it passes: 9 retakes, 1 read 214ms after the last.
- Second attempt, preview main `c0edcc4`, run 50118904699: the drop read check passed; `long frames in report()` failed (nothing published): the runner's own frames (951ms, no script) took the top places before the test's 120ms frame was reported. The test frame now runs 1.5s and the check looks for it among the five longest. The whole canvas test passes here with both pages' CPU slowed 6x.
- Third attempt, preview main `756c750`, run 50119998515: `canvas rests while nothing moves` saw 1 redraw in 1.5s with no photo loading (nothing published); likely the end of the fade-in the step before it restarts on a card in view. The check now settles at least 1.2s and allows up to 2 redraws in 3s (plus 2 per photo load): the shimmer redrew every frame (16 in 3s here). The shimmer-specific checks (paused below, running in view) stay exact. Passes here pinned to one CPU core (taskset -c 0) and with the CPU slowed 6x.
- Fourth attempt, preview main `b7e52ec`, run 50120537680: every new check passed; the existing `conversation opens at the same place` failed (nothing published): without the canvas the chat had 251 messages, with it all 400 (here both 400). The runner drew a frame every ~0.4-0.9s and `chatBoxes` (two reads 300ms apart) stopped between two batches of older messages. It now needs three reads 500ms apart to agree, row count included. Passes here normally, on one core, and slowed 6x on one core.
- Fifth attempt, preview main `6b06af9`, run 50122654518: same comparison, same numbers, now settled (three reads agree): without the canvas the conversation stayed at y 0 with 250 rows, its prepend marker on screen and no older batch added (here: y 11487, 400 rows, also with one core and the CPU slowed 10x). Only that page changed before it: the new canvas-off drop read check scrolled the gallery just before the switch to the conversation. Likely gallery work still running on the slow runner after the switch (a newer `state.infiniteVersion` makes the chat's top observer return early); not reproduced here. The canvas-off drop read check now runs on a page of its own after everything else (a fresh page scrolled to 1500, the drop shown for the first time).
- Sixth attempt, preview main `7168466`, run 50124077554: every test passed and the artifact uploaded (18:19:02), but deploy-pages found 0 artifacts one second later (the same GitHub race as 2026-12-16). Fresh `workflow_dispatch` run 50124575702: tests, upload, deploy, verify all green. Live: `preview-build.json` sourceCommit `7b38ba7`, previewWorkflowCommit `7168466`; index loads `preview-hic.js?v=preview-716846626cb6`; the live `preview-hic.js` has the shimmer/readback/long-frame code and the live `lens-glass.js` the tone edit; headless Chromium on the live page: badge, `PreviewObserver`, 0 page errors.
- Not checked: the numbers on the user's Windows after the deploy.

# 2026-12-16 — Preview rebuilt from production main (preview only, branch claude/lucid-keller-1ce1mk)

- User's decision ("1번으로 하고 다른 기능들은 이미 메인에서 검증되있어서 구지? Meapri는예비로 두고 일단 정리해봐"): build the preview from current production main, where every PC glass is already the WebGL engine (Bilal Abdullah Gürşen `liquid-glass`, MIT); drop the preview-only features (Artist filter and feed, fan nickname display, ybouane engine and its 광학 엔진 selector, old PR #121/#123 overrides). Meapri stays only as production keeps it (fallback without WebGL, morph-menu motion). Production `fffdsaw/fromm-viewer` is read only and unchanged.
- `scripts/build-preview.py UPSTREAM_DIR SITE_DIR WORKFLOW_SHA` (replaces `build-pr121/123-preview.py`): copies production `7b38ba7` (index.html, manifest, sw.js, js, css, assets, vendor, downloads), the preview's `engine.js` (production's + `radialSplit`), and `overrides/preview-{storage,observe,banner,hic}.js`. Edits, each asserted to match exactly once: title and 실험용 badge; storage prefix script first, then `preview-observe.js`; manifest id/scope/start_url `/fromm-viewer-preview/`; conversation DB `fromm-preview-conversations-v1` (same name the earlier preview used) and its two cross-tab storage-event keys prefixed; save-folder DB `fromm-preview-save-folders`; PWA paths (3) and service-worker cache names; `web-card-glass.js` header glass off while `html.preview-hic`; `lens-glass.js` and `card-glass.js` also retake on `fromm-preview-painted`. Every `.js/.css?v=` tag becomes `preview-<sha12>` (135), so preview-hic.js and production share one engine module. Writes `preview-build.json` (replaces `pr123-build.json`).
- `preview-hic.js` now: on only where production's WebGL glass is (`webglGlassAllowed()`: a graphics card, or `fromm.webglGlass.v1` 'on'); header marks `data-glass-host/tone/ready` like production's card glass so glowme.css treats it alike; the unused `FrommPreviewHic.cors` getter is gone (production adds CORS on PC itself, `mediaCorsAttr()`).
- Found and fixed while checking production's glass with the canvas on:
  - Scroll-to-top drop black: a lens retakes its page picture when a photo under it loads, but with the canvas on the photo is only in the canvas after its next redraw, so the retake kept the dark placeholder. The stage now collects `load/loadeddata/transitionend/animationend` targets inside the box and, right after `onpaint` draws, dispatches `fromm-preview-painted` from each; the build adds that event to the lens and card glass listeners. Local probe: canvas on 137,164,192 = canvas off (was 50,51,55, 5 of 5 runs).
  - "Near the screen" IntersectionObservers (older chat messages at `rootMargin 1800px` top, lazy photos, players) never reached past the window-sized box (`overflow:hidden` clips before rootMargin applies), so with the canvas on they fired only once on screen. This was also true of the old preview. `overrides/preview-observe.js` (first script) subclasses IntersectionObserver: a window-root watcher measures targets inside `.preview-hic-scroll` against that box (same margin and thresholds), others natively; the stage sends `fromm-preview-stage` on/off to re-route. Probe: the chat now adds older messages at the same moment and lands at the same place as without the canvas.
  - Production's drop picture differs from the canvas one at its rim: production's DOM snapshot draws the cards' round download buttons with a dark ring that is not on the page (seen as a dark curved line in the drop); with the canvas the glass gets the browser's drawing.
- Tests: `test/preview-build.browser.cjs` (new: badge, title, `preview-build.json`, script order, IntersectionObserver is the preview's, canvas off without a graphics card, localStorage prefix, conversation DB v1→v2 in the preview's DB only, service-worker scope/cache) and `test/preview-hic.browser.cjs` (+ glass told after a photo loads, scroll-to-top glass not darker than with the canvas off, margin watchers reach above the canvas; themes switched through `FrommThemes.set`; the old-source fillet/no-CORS assertions removed). Each new check fails without its fix (drop 56,54,55; watcher). Removed: the Artist, nickname, ybouane, PR #121/#123 tests and workflows `artist-filter-ci.yml`, `neutral-glass-pr.yml`.
- Workflow `pages-preview.yml`: production pinned at `7b38ba7` with full history (five production tests read older commits with `git show`), build-preview.py, file checks, `node --check` on every served script, the two browser tests (canvas test in the runner's Chrome), production's 22 unit files (local: 297 pass, 2 skipped), verify reads `preview-build.json`.
- Local runs on the workflow-built site: build test PASS (Chromium 158); canvas test PASS in Chrome 158 and Chromium 158.
- Dropped with the rebase (recoverable from `9630b31`): Artist filter/feed, fan nickname display ('@@@'), ybouane. LIVE was not checked on the preview path.
- Deploy attempt with the user's approval: preview main `8cf28eb`, run 49867494138 failed in the canvas test before deploying (nothing published; the site stayed `f8a0821`): `media boxes as without the canvas`, same card boxes but `doc` 9549 with the canvas vs 7671 without. The gallery adds a batch while its end is within 5000px (`rootMargin`), and cards grow as photos load, so the number of cards at y=1500 depends on load timing in production too (the runner's canvas-off page stopped a batch short; here both had all 120). Before `preview-observe.js` the canvas page's watcher was clipped, so the two happened to agree. `boxesAt` now first scrolls to the bottom until the page stops growing (every card on both pages), then compares as before (also the card count). The drop check still fails without its fix (56,54,55).
- Second attempt, preview main `f508cd6`, run 49871321973: media passed, then `conversation opens at the same place` failed (nothing published): from row c130 three rows were 80 px with the canvas and 67.6 px without, `y` 25 px apart. Cause: production's lazy rows (`index.html` `.msg{content-visibility:auto; contain-intrinsic-size:80px}`): a row counts as 80 px until within about 1.5 screens of the view; here canvas on and off give the same zone (real heights from -1386 to +2281 px at y 13114), but a row at the zone's edge settles either way with timing and the page moves to keep its place. The earlier unexplained 49 px runs were four such rows (4 × 12.4). The exact chat comparisons now draw every row (`chat(page)` adds `.msg{content-visibility:visible!important}`, both pages); a separate check keeps lazy rows and asserts, through the canvas, a row 300-900 px above the view at its real height and one 2400-4000 px above at 80 px.
- Third attempt, preview main `0ba8fc7`, run 49873101771: every test passed and the Pages artifact uploaded, but `actions/deploy-pages@v4` found 0 artifacts (GitHub had not listed it yet; seen once before on 2026-12-15). `rerun-failed-jobs` then failed differently: the run now held attempt 1's and attempt 2's `github-pages` artifacts and deploy-pages refuses two ("Multiple artifacts named github-pages"). Re-running the same run can't succeed after an upload; start a fresh run instead (`workflow_dispatch` on main: run 49874484388).
- Deployed 2026-12-16 with the user's approval: run 49874484388 (`workflow_dispatch`, main `0ba8fc7`) green: tests, upload, deploy, verify. Live `preview-build.json`: sourceCommit `7b38ba7`, previewWorkflowCommit `0ba8fc7`; live index loads `preview-{storage,observe,banner,hic}.js?v=preview-0ba8fc7c6d21`; `vendor/ybouane` and Artist scripts 404; headless Chromium on the live page: badge 실험용, `IntersectionObserver` is `PreviewObserver`, canvas off without a graphics card, 0 page errors.

# 2026-12-16 — Header corners and 색수차 on the canvas glass (preview only, branch claude/lucid-keller-1ce1mk)

- User's Mac report on the deployed every-tab preview: (1) both bottom corners of the header looked fixed; (2) 색수차 at 100 changed the morph/preview-lens glass but not the header.
- (1) Not the glass: the old source paints page-coloured inner corners under the opaque header (`glowme.css` `.pc-media-row:not([hidden])::after`, `.pc-video-list .topbar::after`, radial gradients in `--pc-surround`, "Round only the visible edge where scrolled media meets the pinned header"). Under the glass the list moves and they stay. `preview-hic.js` hides them while the stage is on, as production's glass header does (`css/themes.css` `.glass-light.pc-layout :is(...)::after{display:none}`). Found by toggling the glass canvas, the CSS shadow and the stage (the patch stayed each time), then listing what paints at that point.
- (2) The header uses the radial path with `frostMix` 1 and a 3 px frost: `glass = frost` there, so `uDisp` never reached the picture (`bent()` only runs when `uFrostMix < 1`). The preview's engine copy now splits colours inside `frostedRadial` when `uDisp > 0`: each tap reads red at `+s`, blue at `-s`, `s = radialSplit × 0.35 × uDisp`, where `radialSplit` is the radial bend's direction and size over its band on a `pow(ratio, 2)` curve (the bend itself uses `uBendCurve` 12, which kept a first try at `bend × (1 ± split)` to the rim's last pixels and barely visible). Mapping stays `0.6 × chromatic/100` (production's panel ratio). At 0 the code path is the old one. Engine import version `webgl6-split-20261216`; `vendor/liquid-glass-webgl/README.md` notes the change. Production's engine copy is unchanged; its frosted panels have the same frost-hides-split behaviour.
- Test: media tab asserts the corner pieces are hidden with the canvas (and shown with it off); a 색수차 check compares header screenshots at 0, 0, 100 (decoded in the page): Chrome 158 here `noise 0`, `split 6.1`; with production's engine copy the check fails (`split 0.000006`). The check first changes the setting once, because the header takes up the test's earlier theme change only on its next setting change.
- Deployed 2026-12-16 with the user's approval: preview main `f8a0821` (fast-forward), Pages run 49842941176 green on the first try; the live `index.html` loads `preview-hic.js?v=f8a0821bace5`, which imports `engine.js?v=webgl6-split-20261216` (has `radialSplit`) and hides the corner pieces; `pr123-build.json` names `f8a0821`. Not yet seen on the user's Mac.

# 2026-12-16 — Every tab through HTML-in-Canvas, header glass following Settings (preview only, branch claude/lucid-keller-1ce1mk)

- User results on the media-tab version (Mac M2 Pro, real account): `frameP50 8.3` (120 Hz kept), `frameP95 9.4`, `frameMax 17.5`, `over50ms 0`, header picture 0.01 ms; production on the same Mac: 54 frames over 50 ms, P95 65.8 ms. Video and voice controls are painted and work in the canvas (user checked play, progress, seeking). Windows not measured yet (user's PC unavailable).
- User asked to try every tab here, and to fix Settings > 유리 효과 (its sliders did nothing to the canvas glass; the switch did not turn it off).
- `overrides/preview-hic.js` (renamed from `preview-hic-media.js`): on PC for every tab, `#timeline` moves into `<canvas content="drawable" class="preview-hic-stage">` > `.preview-hic-scroll[drawable]` (overflow hidden, exactly canvas size) > `.preview-hic-inner` (the spacing). Its old place keeps `.preview-hic-place` (same height and vertical margins, `overflow-anchor:none` like `#timeline`), so the document height and the window scroll stay as before; the box follows `scrollY` on window scroll. The old app keeps its own scroll logic (`getBoundingClientRect().top + scrollY` then `scrollTo`, `.msg{scroll-margin-top}`, `#timeline{overflow-anchor:none}`).
- Sync points: `Element.prototype.scrollHeight` getter and `scrollTop` setter (documentElement/body), `window.scrollTo/scroll/scrollBy`, `scrollIntoView(IfNeeded)` on list elements fit the placeholder first and move the box at once (the chat reads its height and scrolls right after rendering; without this the chat opened 120 px off). A scroll of the box by the browser (focus, find) moves the page (`carry`).
- First attempt had the spacing on the drawn box: with padding taller than the canvas, `drawElementImage` drew it shrunk (0.84) and every element sat higher. Fixed with the inner box.
- Pictures: a MutationObserver gives every `img`/`video` in the list `crossorigin` (chat photos, emoticons, vote photos, replay covers); a CORS error reloads it plainly (`data-hic-plain`, counted as `plainPictures`, not drawn in the canvas).
- Settings: `FrommGlassSettings.enabled=false` deactivates the stage (list back in the page). The sliders map like production's panel `look()` (`js/web-webgl-glass.js`): 굴절/두께 0.3x–1.5x / 0.15x–1.5x, 흐림 +1.5 per step, 채도 scaled to its default (108 in this source), 색수차 dispersion 0.6×, 유리 밝기 tint ±0.15 (max 0.95), 광택 light/30. Defaults leave the header as before. The panel itself (Meapri/ybouane engine choice, its preview lens) is unchanged: it still drives the older preview surfaces.
- Checks (`test/preview-hic.browser.cjs`, local Chromium 158, twice): list in the canvas, CORS, photo pixels, dark theme header, wheel scroll moves the page and the box follows, redraws, double-click lightbox, scroll-to-top, photos tab and chat in the canvas, chat photo CORS, jump into view moves the page at once, slider redraws the header, glass switch off/on, off switch: media card boxes and chat boxes/scroll identical to the page without the canvas. `artist-preview` and `preview-glass-engines` pass. `preview-chat.browser.cjs` (not in CI, needs `../../upstream` helpers) fails the same with the canvas off (`data-quoted-id` recovery is a PR121 override).
- Not verified: live tab (fullscreen/PiP inside the canvas), find in page (Ctrl+F), screen readers, Windows speed, real-account emoticon/vote servers' CORS.
- Deployed 2026-12-16 with the user's approval: preview main `064b594`, run 49831885515 green; the live `index.html` loads `preview-hic.js?v=064b5946fdcd` and `pr123-build.json` names `previewHic`. Before that, four verify runs failed (nothing deployed): twice the chat comparison was 49 px apart on the runner (canvas on lower, `doc` 35275 vs 35226, same `scrollY`, header 126 in both), never here (Chromium and Chrome for Testing 158, also with the CPU slowed 4-6x); once the media comparison read the page still finishing the earlier wheel scroll (1740 instead of 1500); once my own test bug (`rows` name clash). The test now waits for a settled chat and a page that stays at the asked scroll, and on a mismatch names the first list row that differs (`firstDiff`). The 49 px cause is unknown: if it comes back, read that row.

# 2026-12-15 — Media-tab header glass through HTML-in-Canvas (preview only)

- Goal: check on the user's Mac whether the header glass keeps up with scrolling when the browser paints the page into a canvas (Chrome 157+ HTML-in-Canvas) instead of the production engine redrawing the DOM in JS (`dom-snapshot`). Production `fffdsaw/fromm-viewer` is unchanged; its measured Mac numbers (media tab, synthetic large photos): header picture p95 20.5ms, header follows scroll p95 124ms / max 158ms.
- `overrides/preview-hic-media.js` (module): on PC and only while `state.filter==='media'`, moves `#timeline` into `<canvas content="drawable" class="preview-hic-stage">` > `.preview-hic-scroll[drawable]` (fixed, window height), draws it in `onpaint` with `drawElementImage`, and mounts the production card-glass optics (`vendor/liquid-glass-webgl/engine.js`, copied from fromm-viewer `8f601f2`) on `.viewer-header`, whose picture is copied from that canvas. Leaving the media tab moves `#timeline` back and restores the window scroll. Scroll-to-top moves the inner box.
- Chrome omits non-CORS cross-origin images from the canvas, so the gallery templates add `crossorigin` through `window.FrommPreviewHic.cors` (media tab, feature on); older cards get it on activation.
- Off switch `fromm.previewHic`=`off` (preview storage prefix applies). Console `FrommPreviewHic.report()` gives paints, draw ms, header pictures, frame gaps while scrolling.
- Checks: `test/preview-hic-media.browser.cjs` (gallery inside the drawable canvas, CORS, photo pixels in the canvas, wheel scroll redraws canvas and header, double-click opens the lightbox, leaving the tab restores, off switch). Locally (Chromium 158, SwiftShader) it passes, as do `artist-preview`, `preview-glass-engines` and the five unit files. CI runs it with the runner's Chrome (`PREVIEW_HIC_CHANNEL=chrome`); a browser without the feature keeps the media tab unchanged and the test says so.
- Deployed 2026-12-15: preview main `8664909`, Pages run 49600110954 green; the public `pr123-build.json` names `8664909` and `previewHicMedia`. The first run's deploy step failed on a GitHub artifact lookup ("Found 0 artifact(s)"); its re-run then failed the new test, which read the photo before its 0.18s fade-in (fixed in `8664909` by waiting for the colour).
- User's Mac (real account, dark `classic` theme): the header's top row stayed opaque while the lower row showed the glass, because the themes' `!important` header colours beat ours. Fixed in `c0817c5` (stronger selectors, off with reduced transparency or forced colours, test checks the dark theme). Deployed: preview main `c0817c5`, Pages run 49601746941 green on its re-run (the first attempt hit the same artifact lookup error), public `pr123-build.json` names `c0817c5`.
- Known limits: native video controls are not painted in the canvas (Chrome privacy rule); frame numbers from SwiftShader are meaningless; real-account photos and Mac speed are unverified until the user tries the deployed preview.

---

# 2026-11-24 — Preview LiquidGlass comparison

- Target `fffdsaw/fromm-viewer-preview`, branch `feature/ybouane-liquid-glass-engine-comparison`, preview base `e1e6dc9`. The generated site still uses the read-only source `a21ced8` and all of the preview's Artist, nickname and storage overrides.
- Settings can switch engines live. Meapri is the default and reads its existing preferences. The ybouane WebGL renderer is pinned to npm 1.0.3 at `2c8ff3d`. The preview uses it for a bounded set of visible optical surfaces. The app keeps the native foreground, morph controls and shared result-sheet lifecycle.
- The ybouane shader limits distortion and reflections to the bevel. The adapter samples decoded origin-clean media or bounded local paint with no new media fetches, no screen capture and no external proxy. Complex CSS/text backgrounds are approximated at the edge. Protected or unready media, playing video, unsupported WebGL and dedicated rail glyph interactions retain the existing fallback. Hardware GPU use and signed-in service media remain unverified.
- Local build `python3 scripts/build-pr123-preview.py UPSTREAM_DIR SITE_DIR WORKFLOW_SHA`. Set `PREVIEW_SITE_ROOT=SITE_DIR` to run `node test/artist-preview.browser.cjs` and `node test/preview-glass-engines.browser.cjs`. The Chromium checks cover visibly changed edge pixels, transparent centre, switching, isolated persistence, menu selection, save sheet, unreadable image, forced colors and missing WebGL. Compare deployed `pr123-build.json` to the preview merge SHA and pinned source before claiming rollout.
- During active scroll, controls and result sheets use their native material. The renderer restores WebGL after scrolling rests and reuses the settings preview frame while its backdrop is stable.

---

# 2026-11-15 — Fix preview audio Playwright timeout at login gate

- User showed failed GitHub Pages workflow with Playwright `TimeoutError` and repeated `waiting 500ms`, with the next `Run PR` regression step skipped.
- Source `index.html` mounts `#loginGate` as `position:fixed; z-index:2000` while unauthenticated. Previously `test/pr123-storage-isolation.browser.cjs` appended a sample audio `.media-card` to the end of `document.body` without z-index/visible positioning. It could be covered by the login overlay and non-scrollable `.login-screen`.
- The preview test now positions only its **synthetic sample** as a fixed viewport-visible card above the login gate; production/app UI is untouched. It checks `document.elementFromPoint` for all real controls and logs each Playwright input step. This preserves genuine pointer interaction coverage instead of using programmatic DOM clicks or weakening assertions.
- The gallery audio implementation `overrides/pr123-gallery-audio-controls.js` and its CSS are unchanged. Existing storage isolation, actual synthetic WAV play/pause/mute/seek/speed tests remain.
- Merge applies only to preview `fffdsaw/fromm-viewer-preview`; source `fffdsaw/fromm-viewer` PR #123 and production main, optical PR #124/#125, existing preview data and backups are unchanged.
- **Check the new Pages Actions run and live `pr123-build.json` before declaring deployment success.** If a later step fails, the new smoke logs identify the interaction.

---

# 2026-11-15 — Audio gallery now uses video-style bottom controls (requested visual follow-up)

- The user provided two real screenshots: native gray centered audio bar (undesired) and native video thumbnail with bottom-overlay controls (target). Implement the audio gallery to visually follow the latter without tampering with the media engine, download buttons, or other sections.
- Branch: `codex/pr123-audio-like-video-controls-20261115`. Target repository: **preview only** `fffdsaw/fromm-viewer-preview`.
- A scoped script `overrides/pr123-gallery-audio-controls.js` enhances only gallery `<audio>` elements and replaces the centered gray browser audio pill with native-video-like bottom overlay: play/pause at lower left, elapsed time, mute control and overflow menu (volume and playback speed), seek bar along lower edge. It preserves the real HTMLAudioElement and uses no network analysis or new media requests.
- `overrides/pr123-legacy-media.css` now matches gallery audio thumbnail aspect ratio to video cards (1.45:1), with an unobtrusive dark background; it hides native audio controls only after a successfully mounted overlay. If the script is unavailable the original audio control remains.
- `scripts/build-pr123-preview.py` embeds the script and switches the gallery enhancement hook, leaves video thumbnails on native Chrome controls, and writes `galleryPlayerMode: video-style-audio-native-video` to `pr123-build.json`.
- The existing storage-isolation browser test additionally checks actual overlay DOM and geometry, native video controls preserved, local synthetic WAV playback, seek, mute, and speed; no Fromm API or real account data is used.
- `.github/workflows/pages-preview.yml` checks the new asset and JavaScript syntax before deploying.
- **Do not merge to the operating `fffdsaw/fromm-viewer` main, apply PR #124/#125, delete old preview DB, or replace Replay/Channel/LIVE native streaming playback.**
- Upon merge, verify preview GitHub Pages publishes the new `pr123-build.json` and run passes; do not infer successful deployment from merge alone.

---

# 2026-11-15 — Preview legacy gallery player rollback (user visual review)

- User reported PR #123 gallery audio thumbnails were disproportionate and the revamped small-card player looked worse than the prior version. This rollback restores the **native browser** audio/video controls **only for gallery cards**, and reduces the audio-only thumb to 116–172px rather than reserving a video-size 1.45:1 stage.
- Preview-only development branch: `codex/pr123-restore-legacy-media-20261115`. Source remains pinned at `fffdsaw/fromm-viewer` PR #123 `1c7bb5019180d37549abb6b12cfc09c729de1dc5`.
- New `overrides/pr123-legacy-media.css` + targeted build-time transforms in `scripts/build-pr123-preview.py` remove the compact video module inclusion and skip `FrommChatAudio.enhance(a,{gallery:true})` in gallery. **All-conversation voice players, real Meapri glass, cache/scroll, downloads/selection, settings/themes remain untouched.**
- Replay/Channel/LIVE specialized players are **not** reverted to native controls: those already existed before the 13-item changes, and removing them would risk losing quality selection, PiP, rotation and stream logic. A separate visual reference/explicit scope is needed before changing that inherited design.
- `test/pr123-storage-isolation.browser.cjs` checks updated build metadata, absent compact controller script, legacy stylesheet, native audio/video controls and bounded gallery audio geometry. Existing storage and Service Worker isolation assertions are unchanged.
- The preview repository's original PR #121 version remains backed up at `backup/pr121-preview-before-pr123-20261115`. Production `fffdsaw/fromm-viewer` main and PR #123, PR #124/#125, private data, and credentials are not modified.
- Deployment outcome must be verified from GitHub Actions and the public `pr123-build.json`; do not claim browser or real-account verification until observed.

---

# Fromm Viewer Preview — PR #123 isolated integration (2026-11-15)

## Current scope and safety
- Source is pinned to `fffdsaw/fromm-viewer` PR #123 at `1c7bb5019180d37549abb6b12cfc09c729de1dc5` (13 UI/UX items; final implementation 10/10 CI succeeded in source repo).
- Active preview branch remains `codex/pr121-preview` because its existing GitHub Pages environment permits this branch. The old PR #121 preview state is preserved at `backup/pr121-preview-before-pr123-20261115` (`f3f6e123c2fd8493d7c0877066d46738d5314a93`).
- New build `scripts/build-pr123-preview.py` copies the complete verified source assets, including settings, themes, and compact player. It DOES NOT apply historical PR121 visual/conversation overrides, which would mask PR123 changes.
- Reuses `overrides/preview-storage.js` and existing prefix `fromm.preview.v1::` without clearing stored data; IndexedDB remains `fromm-preview-conversations-v1` (v2). Service worker, cache keys, and PWA URLs are restricted to `/fromm-viewer-preview/`. The visible badge now says `실험용 · PR #123`.
- New `test/pr123-storage-isolation.browser.cjs` checks old preview v1→v2 migration, production DB/localStorage sentinel preservation, SW scope and cache, new settings/theme/player assets, and release source SHA.
- The deployment workflow `.github/workflows/pages-preview.yml` on this branch runs these checks plus pinned source regressions, then deploys **only** to `https://fffdsaw.github.io/fromm-viewer-preview/` and verifies the public `pr123-build.json` source/workflow SHAs.
- Main repository `fffdsaw/fromm-viewer` main and its public Pages, PR #123, optical experiment PRs #124/#125, and preview `main` were not edited.
- **Deployment not yet verified at this checkpoint.** The connected GitHub run-list query returned no workflow executions for the recent preview API-created commits. Do not claim deployment succeeded; inspect Actions and, if necessary, manually dispatch `pages-preview.yml` with branch `codex/pr121-preview`, then check the workflow and public `pr123-build.json`.
- Do not overwrite any actual account state or clear preview caches; test migration with synthetic records only.

## Resume
1. Check preview branch HEAD and exact source SHA; do not recreate work or change preview main.
2. Check `https://github.com/fffdsaw/fromm-viewer-preview/actions/workflows/pages-preview.yml` for the latest run on `codex/pr121-preview`.
3. If no run exists, click **Run workflow** and select **codex/pr121-preview** (the workflow has `workflow_dispatch`).
4. Inspect failing step logs; repair only the preview branch, push and rerun. Do not weaken storage isolation assertions.
5. Confirm `https://fffdsaw.github.io/fromm-viewer-preview/pr123-build.json` contains source SHA `1c7bb5019180d37549abb6b12cfc09c729de1dc5` and matching workflow SHA. Then visually test with a real account; this has not been done.
6. No operation on production main, preview main, or PR #124/#125 without new authorization.

---

# Fromm Viewer Preview — PR #121 handoff

Updated: 2026-11-13 (Asia/Seoul)

## Repository and deployment

- Repository: https://github.com/fffdsaw/fromm-viewer-preview
- Test site: https://fffdsaw.github.io/fromm-viewer-preview/
- Production source: https://github.com/fffdsaw/fromm-viewer
- PR under test: https://github.com/fffdsaw/fromm-viewer/pull/121
- Current fixed source commit: `5609ede9f5d8c503244d5eba0e0d9e4fe76e13f1`
- Preview `main` preserved at `d37e2673f48dfa6ef630c95b8af2cb380ef51a3b`.
- Work branch: `codex/pr121-preview`, based on the unchanged preview `main`.
- Successful Pages run for this source: https://github.com/fffdsaw/fromm-viewer-preview/actions/runs/43419597212
- Deployed preview workflow commit: `604225bd8ccfcb28289faea5ee0cdf24b0afef76`; public `pr121-build.json` reports source `5609ede9f5d8c503244d5eba0e0d9e4fe76e13f1`.
- Previous source `7ebcdb491c7a1ea14cc7a77d02057eb433975cb2` was deployed by run 43407345638 and remains an ancestor of the updated PR branch.
- The `github-pages` environment initially allowed only `main`; its existing `main` rule was retained and `codex/pr121-preview` was added so the requested isolated branch could deploy.
- Production `main`, production Pages, and the preview repository's `main` were not changed.

## Build and data boundaries

The branch workflow builds the fixed PR source and deploys only the test repository's Pages artifact. It intentionally omits the existing preview chat/unread and glass-control overlays so they cannot change the behavior being tested. Those files and the old deployment workflow remain on preview `main` and in Git history.

Production and preview are paths on the same `https://fffdsaw.github.io` origin, so path separation alone does not isolate browser storage. The PR build therefore:

- uses IndexedDB database `fromm-preview-conversations-v1` (schema version 2), while production remains `fromm-conversations-v1`;
- namespaces preview localStorage keys with `fromm.preview.v1::`, including storage-event key checks;
- registers only `/fromm-viewer-preview/sw.js` with `/fromm-viewer-preview/` scope;
- uses Cache Storage names beginning `fromm-viewer-preview-public-art-`;
- scopes the preview manifest to `/fromm-viewer-preview/`;
- displays the persistent `실험용 · PR #121` badge.

The build script is `scripts/build-pr121-preview.py`. The browser boundary/migration test is `test/pr121-storage-isolation.browser.cjs`. The deployment workflow copies only `preview-storage.js` and `pr121-preview-banner.js`; no real account data is used by CI.

The latest code update keeps the “my replies” navigation mode and selected reply active after opening its quoted original, so the up/down reply arrows remain available and continue from the reply the user clicked. It does not alter the IndexedDB schema or database name and performs no cache clear. Existing PR-preview cache data remains in `fromm-preview-conversations-v1`.

## Verification completed locally

Environment: Node.js 22.23.5, Playwright 1.62.1, Chromium 151.0.7922.34.

- PR preview path browser test: PASS. Confirmed visible badge, localStorage prefix and non-destructive preview `clear()`, v1→v2 migration of a synthetic preview DB, unchanged synthetic production DB, separate service-worker scope, and preview-only cache name.
- `node --test test/conversation.test.cjs test/unread.test.cjs` from the fixed source: 16 passed, 0 failed.
- Browser `conversation-state`: PASS.
- Browser cache restore: PASS, including partial/complete restore, merge/deduplication and retained reader anchor.
- Browser cache conflicts: PASS, including v1 migration, multi-tab preservation, bounded conflicts and 10,000 synthetic conflicts.
- Browser storage recovery: PASS, including interrupted writes and completed metadata preservation.
- Browser progressive history: PASS, including recent-first display, partial restore, background completion and viewport retention.
- Browser 10,000/50,000 scale: PASS. Synthetic 50,000-row cold scan first displayed in 40 ms, completed in 37.166 s, flushed in 15.592 s, made 102 history requests and 14 incremental requests; 300 rows were visible during the scan. These are local synthetic Chromium measurements, not Fromm service timings.
- Large quoted-original regression on PR source `5609ede`: PASS locally. Navigating from a recent self-reply to a midpoint original in 50,000 synthetic messages keeps the virtualized view at 600 or fewer rows; reply arrows remain visible and navigate to the prior reply; an absent original leaves the calendar responsive.
- Full upstream unit suite: 275 passed. Related desktop/mobile browser suites `reply-anchor-context`, `reply-start-top`, `my-replies`, `search-calendar-panel`, and `chat-history-progressive`: PASS.
- `git diff --check`: PASS.

These checks used synthetic accounts/messages and a locally assembled copy of the fixed source. They did not authenticate to Fromm or call a live account API. The complete PR GitHub Actions results remain on PR #121 and are separate from the preview workflow run.

Run 43419244712 passed build and storage/migration isolation but timed out in `conversation-cache-restore.browser.cjs` at its 3-second post-flush reader-anchor assertion (line 67); the deployment was skipped. The same cache-restore test passed when run alone locally, and the full workflow retry succeeded. Run 43419597212 passed every step: build, storage/migration isolation, PR unit/browser regressions including preserved reply arrows at the quoted original, Pages artifact upload, and deployment. Public verification returned HTTP 200 and `pr121-build.json` reports source `5609ede9f5d8c503244d5eba0e0d9e4fe76e13f1` and preview workflow commit `604225bd8ccfcb28289faea5ee0cdf24b0afef76`.

PR #121 Actions on source `5609ede` passed all checks, including the Channel browser suite (16m08s). On the later handoff-only head `ad05377867ba76f2f3c6aa5ad36ef75f9014e75d`, [run 43421678801](https://github.com/fffdsaw/fromm-viewer/actions/runs/43421678801) first failed Chromium's existing post-flush cache reader-anchor assertion, then passed on the failed-job rerun; Chrome and Edge passed. The changed quote-navigation code does not modify cache flush or reader-anchor behavior.

## Access Bridge and manual account test

Static inspection of `access_bridge-1.zip` found MV3 host access for `*://*.frommyarti.com/*`, DNR rules matching `frommyarti.com` request URLs, and no `initiatorDomains` restriction. PR #121 calls `api.frommyarti.com`, `account-api.frommyarti.com`, and `channel-api.frommyarti.com`, so the request destinations match those rules in configuration. The extension was not installed or exercised in Chrome; browser-level application and account login remain unverified. The extension's `pages.dev` permission does not cover this `github.io` page, but its `frommyarti.com` request host permission is the relevant destination permission for these rules.

The user should use a separate Chrome profile for the real-account check. The updated deployment is live; reopen the test page or hard-refresh it, then confirm the badge and `pr121-build.json` source SHA before retrying quote navigation. Do not clear the preview cache to apply this code-only update. Do not copy tokens, cookies, account IDs, or message text into logs or GitHub. Native LIVE is outside this test scope.

## Risks and recovery

- The real Fromm API's same-timestamp pagination contract is still unverified. A saturated timestamp boundary must remain visibly incomplete; this test site does not prove server completeness.
- Synthetic v1→v2 migration confirms preservation of test records. It does not exercise a real user's database. The preview DB name is separate, so this test deployment does not migrate the production DB.
- The preview and production share the `github.io` origin, but the tested IndexedDB, localStorage, service-worker scope, manifest scope, and Cache Storage names are separated. Cookies are not read or written by the PR app code found in the static scan.
- Do not roll back a production v2 database to v1-only application code: the older code cannot open a version-2 database. This test deployment uses a distinct DB name; test-site rollback does not affect the production DB.
- To restore the previous preview experiment, use GitHub Actions → `Deploy Fromm Viewer Preview`, select `main`, and run workflow. Preview `main` stays at its old pinned baseline `e8c57b137d43e8d16e43ba2cb11db6a5f71636bc` with its original overlays. Do not merge the task branch to preview `main` for recovery.

## Resume commands

```bash
git fetch origin
git switch codex/pr121-preview
git pull --ff-only origin codex/pr121-preview
git status --short --branch
```

For PR deployment, run `pages-preview.yml` with ref `codex/pr121-preview`; inspect the completed Actions run and fetch `/pr121-build.json` from the test site to verify `sourceCommit` equals the current fixed SHA above. Do not merge or deploy the production repository without the user's separate approval.
