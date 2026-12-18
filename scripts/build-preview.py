#!/usr/bin/env python3
"""Build the experimental preview from a read-only copy of the production source.

Only these differ from production (fffdsaw/fromm-viewer at SOURCE_SHA):
- its storage is kept apart from the production Viewer on the same origin: a localStorage prefix
  (preview-storage.js, loaded first), its own IndexedDB names, cross-tab storage events, service worker
  cache and scope, and PWA manifest;
- a visible 실험용 badge;
- every tab through HTML-in-Canvas (preview-hic.js), with the header glass drawn from that canvas, the page's
  IntersectionObservers measuring list items against the canvas's box (preview-observe.js), production's
  glass retaking its picture after the canvas draws a loaded photo (lens-glass.js, card-glass.js), and the
  drops reading how light the page under them is only once it stops while the canvas is on (lens-glass.js);
- production's paused glass (the scroll-to-top drop faded out at the top) drawn again when it resumes
  (js/web-webgl-glass.js; a production bug, fixed here only);
- the WebGL glass engine copy whose frost shows the colour split and whose rim reflection can be retaken with
  every redraw, without a fade (vendor/liquid-glass-webgl/engine.js);
- script and style versions tagged with this build, so a deploy never mixes with cached files.
The production repository is never written.
"""
from pathlib import Path
import json
import re
import shutil
import sys

SOURCE_SHA = "7b38ba7e46db9371f16820798c96b82fcf51fce6"
STORAGE_PREFIX = "fromm.preview.v1::"

if len(sys.argv) != 4:
    raise SystemExit("usage: build-preview.py UPSTREAM_DIR SITE_DIR WORKFLOW_SHA")
upstream = Path(sys.argv[1]).resolve()
site = Path(sys.argv[2]).resolve()
workflow_sha = sys.argv[3]
version = workflow_sha[:12]
preview = Path(__file__).resolve().parents[1]

if not (upstream / "index.html").is_file() or not (upstream / "js").is_dir():
    raise SystemExit("missing production source checkout")
site.mkdir(parents=True, exist_ok=True)

# What the production site serves (its tests, docs, helpers' sources and the extension's source are not).
for name in ("index.html", "manifest.webmanifest", "sw.js"):
    shutil.copy2(upstream / name, site / name)
for directory in ("js", "css", "assets", "vendor", "downloads"):
    shutil.copytree(upstream / directory, site / directory, dirs_exist_ok=True)
shutil.copy2(preview / "vendor" / "liquid-glass-webgl" / "engine.js", site / "vendor" / "liquid-glass-webgl" / "engine.js")
for filename in ("preview-storage.js", "preview-observe.js", "preview-banner.js", "preview-hic.js"):
    shutil.copy2(preview / "overrides" / filename, site / filename)


def replace_exact(value, old, new, why):
    if value.count(old) != 1:
        raise AssertionError(f"{why}: expected exactly one source occurrence, got {value.count(old)}")
    return value.replace(old, new, 1)


def edit(name, *changes):
    path = site / name
    text = path.read_text(encoding="utf-8")
    for old, new, why in changes:
        text = replace_exact(text, old, new, why)
    path.write_text(text, encoding="utf-8")


charset = '<meta charset="utf-8" />'
edit("index.html",
     ("<title>Fromm Viewer</title>", "<title>Fromm Viewer · 실험용</title>", "title"),
     (charset, charset + f'\n<script src="preview-storage.js?v={version}"></script>'
               f'\n<script src="preview-observe.js?v={version}"></script>', "storage kept apart and watchers that see through the canvas, before any other script"),
     ("</body>", f'<script src="preview-banner.js?v={version}"></script>\n'
                 f'<script type="module" src="preview-hic.js?v={version}"></script>\n</body>', "badge and HTML-in-Canvas"))

manifest_path = site / "manifest.webmanifest"
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
manifest.update({"id": "/fromm-viewer-preview/", "name": "Fromm Viewer 실험용", "short_name": "실험용",
                 "start_url": "/fromm-viewer-preview/", "scope": "/fromm-viewer-preview/"})
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

# The conversation database keeps the name the earlier preview used (its saved conversations stay).
edit("js/web-conversation-core.js",
     ("name='fromm-conversations-v1'", "name='fromm-preview-conversations-v1'", "conversation database"))
edit("js/web-conversation.js",
     *[(expression, "event.key==='" + STORAGE_PREFIX + "'+" + expression[len("event.key==="):], "cross-tab storage event")
       for expression in ("event.key===epochKey(c.storageAccount,c.host)", "event.key===storageKey(c.storageAccount)")])
edit("js/web-save-folder.js",
     ("indexedDB.open('fromm-viewer-save-folders', 1)", "indexedDB.open('fromm-preview-save-folders', 1)", "save-folder database"))

pwa_path = site / "js" / "web-pwa.js"
pwa = pwa_path.read_text(encoding="utf-8")
if pwa.count("/fromm-viewer/") != 3:
    raise AssertionError("PWA registration paths changed; review isolation")
pwa_path.write_text(pwa.replace("/fromm-viewer/", "/fromm-viewer-preview/"), encoding="utf-8")
edit("sw.js",
     ("fromm-viewer-public-art-", "fromm-viewer-preview-public-art-", "service worker namespace"),
     ("const CACHE_NAME = CACHE_PREFIX + 'v2';", f"const CACHE_NAME = CACHE_PREFIX + 'build-{version}';", "service worker cache per build"))

# While the canvas draws the list, the header's glass is preview-hic.js's (its picture is that canvas):
# production's own header glass steps aside (it watches the root's classes already).
edit("js/web-card-glass.js",
     ("return !failed&&header&&webglGlassAllowed()", "return !failed&&header&&!document.documentElement.classList.contains('preview-hic')&&webglGlassAllowed()",
      "production header glass off while the canvas stage is on"))
# Production's glass (lenses, panels, sheets) retakes its picture of the page when a photo under it loads or a fade
# ends. With the canvas on, that change shows only after the canvas's next redraw, so preview-hic.js sends
# 'fromm-preview-painted' from the same element right after the redraw, and the glass treats it like the load.
for glass_file in ("lens-glass.js", "card-glass.js"):
    edit(f"vendor/liquid-glass-webgl/{glass_file}",
         ("document.addEventListener('animationend', onLoad, true);",
          "document.addEventListener('animationend', onLoad, true);\n  document.addEventListener('fromm-preview-painted', onLoad, true);",
          f"{glass_file}: retake after the canvas draws a loaded photo"),
         ("document.removeEventListener('animationend', onLoad, true);",
          "document.removeEventListener('animationend', onLoad, true); document.removeEventListener('fromm-preview-painted', onLoad, true);",
          f"{glass_file}: stop listening with the rest"))
# A drop (scroll-to-top, the chat's latest-message arrow) reads how light the page under it is (getImageData) at
# most every 160ms while the page scrolls. With the canvas on, that picture holds the list's canvas, and the read
# waits for the graphics card to finish drawing the list: on Windows (Direct3D 11, a separate card) up to ~30ms a
# read, a stutter every few frames. With the canvas on, it reads once the page has stopped (180ms after the last
# retake) instead.
edit("vendor/liquid-glass-webgl/lens-glass.js",
     ("  const toneSoon = (...args) => {\n    tones.args = args;\n",
      "  const toneSoon = (...args) => {\n    tones.args = args;\n"
      "    if (document.documentElement.classList.contains('preview-hic')) {\n"
      "      clearTimeout(tones.timer);\n"
      "      tones.timer = setTimeout(() => { tones.timer = 0; tones.at = performance.now(); toneOf(page.ctx, ...tones.args); }, 180);\n"
      "      return;\n"
      "    }\n",
      "lens-glass.js: with the canvas on, read the drop's lightness once the page stops"))

# Production bug, fixed here only: a control whose glass is paused (the scroll-to-top drop faded out at the top)
# has its glass hidden from the engine (view.visible = false). Resuming did not show it again, and the glass's own
# IntersectionObserver never fires (the drop stays on screen; only its opacity changes), so the drop kept the last
# picture it drew: one flat colour that no longer followed the page. Resuming shows it again while on screen.
edit("js/web-webgl-glass.js",
     ("resume(){face.suspended=false;glass.refresh?.();glass.view.dirty=true;},",
      "resume(){face.suspended=false;const r=el.getBoundingClientRect();glass.view.visible=r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;glass.refresh?.();glass.view.dirty=true;},",
      "web-webgl-glass.js: a resumed glass is drawn again"))

# Every script and style URL carries this build's version (production tags change only when a file does).
tagged = 0
# preview-hic.js imports the engine with the same URL as production's glass: one engine, one WebGL context.
for path in [site / "index.html", site / "sw.js", site / "preview-hic.js", *sorted((site / "js").glob("*.js")),
             *sorted((site / "css").glob("*.css")), *sorted((site / "vendor" / "liquid-glass-webgl").glob("*.js"))]:
    text = path.read_text(encoding="utf-8")
    text, count = re.subn(r"(\.(?:js|css)\?v=)[A-Za-z0-9._-]+", rf"\g<1>preview-{version}", text)
    tagged += count
    path.write_text(text, encoding="utf-8")
if tagged < 100:
    raise AssertionError(f"only {tagged} versioned script/style URLs found; review the tagging")

for filename in ("index.html", "js/web-glass.js", "js/web-card-glass.js", "js/web-webgl-glass.js", "vendor/liquid-glass-webgl/engine.js",
                 "vendor/meapri/liquid-glass.js", "preview-storage.js", "preview-observe.js", "preview-banner.js", "preview-hic.js"):
    if not (site / filename).is_file():
        raise AssertionError(f"required preview file missing: {filename}")

(site / "preview-build.json").write_text(json.dumps({
    "purpose": "Experimental copy of the production Fromm Viewer (not production)",
    "sourceRepository": "fffdsaw/fromm-viewer",
    "sourceCommit": SOURCE_SHA,
    "previewWorkflowCommit": workflow_sha,
    "previewPath": "/fromm-viewer-preview/",
    "storageNamespace": STORAGE_PREFIX,
    "indexedDB": ["fromm-preview-conversations-v1", "fromm-preview-save-folders"],
    "previewHic": "every tab drawn via HTML-in-Canvas (Chrome 157+); header glass from that canvas, following Settings > 유리 효과",
    "glassEngine": "production's (liquid-glass WebGL, MIT) with the frost colour split; Meapri only as production's fallback",
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"preview built from {SOURCE_SHA[:7]}: {tagged} versioned URLs tagged preview-{version}")
