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
  drops reading how light the page under them without the page waiting for the graphics card while the canvas
  is on (lens-glass.js, through preview-hic.js: a snapshot read by a worker);
- production's paused glass (the scroll-to-top drop faded out at the top) drawn again when it resumes
  (js/web-webgl-glass.js; a production bug, fixed here only);
- with the canvas on, what lies under the header and the sidebar looked at between frames, 2ms at a time
  (js/web-glass-light.js);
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
# read, a stutter every few frames. With the canvas on, every retake's picture is read without the page waiting
# instead (FrommPreviewTone, preview-hic.js: a snapshot read by a worker; the same bytes a frame or two later, which
# toneData() weighs as toneOf() does); without a worker it reads once the page has stopped (180ms after the last
# retake), as before.
edit("vendor/liquid-glass-webgl/lens-glass.js",
     ("  const toneSoon = (...args) => {\n    tones.args = args;\n",
      "  // Preview: the same lightness from bytes read without waiting (FrommPreviewTone, preview-hic.js).\n"
      "  const toneData = (d) => {\n"
      "    const carrier = also || host, under = 0.2126 * surface[0] + 0.7152 * surface[1] + 0.0722 * surface[2];\n"
      "    let sum = 0, n = 0;\n"
      "    for (let i = 0; i < d.length; i += 16) { const a = d[i + 3] / 255; sum += a * (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255 + (1 - a) * under; n++; }\n"
      "    const light = n ? sum / n : under, was = carrier.dataset.webglUnder;\n"
      "    const now = light < 0.42 ? 'dark' : light > 0.55 ? 'light' : was || 'light';\n"
      "    if (now !== was) carrier.dataset.webglUnder = now;\n"
      "  };\n"
      "  const toneSoon = (...args) => {\n    tones.args = args;\n"
      "    if (document.documentElement.classList.contains('preview-hic')) {\n"
      "      clearTimeout(tones.timer); tones.timer = 0;\n"
      "      const [x, y, cw, ch] = args;\n"
      "      if (window.FrommPreviewTone?.read(page.canvas, x + (cw >> 2), y + (ch >> 2), Math.max(1, cw >> 1), Math.max(1, ch >> 1), toneData, tones)) return;\n"
      "      tones.timer = setTimeout(() => { tones.timer = 0; tones.at = performance.now(); toneOf(page.ctx, ...tones.args); }, 180);\n"
      "      return;\n"
      "    }\n",
      "lens-glass.js: with the canvas on, read the drop's lightness without waiting for the graphics card"))

# Production bug, fixed here only: a control whose glass is paused (the scroll-to-top drop faded out at the top)
# has its glass hidden from the engine (view.visible = false). Resuming did not show it again, and the glass's own
# IntersectionObserver never fires (the drop stays on screen; only its opacity changes), so the drop kept the last
# picture it drew: one flat colour that no longer followed the page. Resuming shows it again while on screen.
edit("js/web-webgl-glass.js",
     ("resume(){face.suspended=false;glass.refresh?.();glass.view.dirty=true;},",
      "resume(){face.suspended=false;const r=el.getBoundingClientRect();glass.view.visible=r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;glass.refresh?.();glass.view.dirty=true;},",
      "web-webgl-glass.js: a resumed glass is drawn again"))

# What lies under the header and the sidebar (web-glass-light.js): at most every 120ms while the page scrolls, a grid
# of up to 36 hit tests (elementsFromPoint, about 1ms each on a long list) in one frame. Production scrolls apart from
# the main thread, so that frame does not show; with the canvas on, the list moves only when the main thread draws a
# frame, and every such frame came late (Windows: one frame in twenty at 25ms). With the canvas on, the points are
# looked at between frames, at most 2ms at a time, and the result applied once all are seen.
edit("js/web-glass-light.js",
     ("""function look(bar,r,tally){
 let media=0;
 for(let row=0;row<bar.rows;row++)for(let col=0;col<bar.cols;col++){
  const x=r.left+(col+.5)*r.width/bar.cols,y=r.top+(row+.5)*r.height/bar.rows;
  if(x<0||y<0||x>=innerWidth||y>=innerHeight)continue;
  // Only what paints beneath the bar counts; overlays above it (e.g. the rail over the header) do not.
  let beneath=false;
  for(const el of document.elementsFromPoint(x,y)){
   if(bar.el.contains(el)){beneath=true;continue;}
   if(!beneath)continue;
   // The other bar is glass too: look through it.
   if(bars.some(other=>other!==bar&&other.el.contains(el)))continue;
   if(el.closest(MEDIA)){media++;break;}
   const lum=brightness(el);
   if(lum!==null){tally.sum+=lum;tally.count++;break;}
   if(el===root)break;
  }
 }
 return media/(bar.cols*bar.rows);
}""",
      """// One point of one grid: 1 if a photo or video lies under it; a solid background's brightness goes into tally.
function lookAt(bar,r,row,col,tally){
 const x=r.left+(col+.5)*r.width/bar.cols,y=r.top+(row+.5)*r.height/bar.rows;
 if(x<0||y<0||x>=innerWidth||y>=innerHeight)return 0;
 // Only what paints beneath the bar counts; overlays above it (e.g. the rail over the header) do not.
 let beneath=false;
 for(const el of document.elementsFromPoint(x,y)){
  if(bar.el.contains(el)){beneath=true;continue;}
  if(!beneath)continue;
  // The other bar is glass too: look through it.
  if(bars.some(other=>other!==bar&&other.el.contains(el)))continue;
  if(el.closest(MEDIA))return 1;
  const lum=brightness(el);
  if(lum!==null){tally.sum+=lum;tally.count++;return 0;}
  if(el===root)break;
 }
 return 0;
}
function look(bar,r,tally){
 let media=0;
 for(let row=0;row<bar.rows;row++)for(let col=0;col<bar.cols;col++)media+=lookAt(bar,r,row,col,tally);
 return media/(bar.cols*bar.rows);
}
// Fromm preview, canvas on (preview-hic.js): the list moves only when the main thread draws a frame, so the grid is
// looked at between frames, at most 2ms at a time, and applied once every point is seen (a pass still running
// takes the next change after it).
let pass=0,passing=false;
function sliced(theme){
 if(passing){toneDirty=true;later();return;}
 passing=true;
 const run=++pass,tally={sum:0,count:0},jobs=[];
 for(const bar of bars){
  const box=bar.el.checkVisibility()?bar.el.getBoundingClientRect():null;
  if(!box||!box.width||!box.height){for(const name of['data-backdrop','data-glass-scheme'])bar.el.removeAttribute(name);bar.share=null;continue;}
  jobs.push({bar,box,media:0,i:0});
 }
 const step=()=>{
  if(run!==pass){passing=false;return;}
  const until=performance.now()+2;
  for(const job of jobs){
   const n=job.bar.cols*job.bar.rows;
   for(;job.i<n;job.i++){
    if(performance.now()>until){setTimeout(step,0);return;}
    job.media+=lookAt(job.bar,job.box,Math.floor(job.i/job.bar.cols),job.i%job.bar.cols,tally);
   }
  }
  passing=false;
  for(const job of jobs){const share=job.media/(job.bar.cols*job.bar.rows),was=job.bar.share==='media';job.bar.share=(was?share>=LEAVE:share>=ENTER)?'media':'page';}
  apply(tally,theme);
 };
 setTimeout(step,0);
}""",
      "web-glass-light.js: one grid point at a time"),
     (""" const tally={sum:0,count:0};
 for(const bar of bars){
  const box=bar.el===header?r:bar.el.checkVisibility()?bar.el.getBoundingClientRect():null;""",
      """ if(root.classList.contains('preview-hic')){sliced(theme);return;}
 const tally={sum:0,count:0};
 for(const bar of bars){
  const box=bar.el===header?r:bar.el.checkVisibility()?bar.el.getBoundingClientRect():null;""",
      "web-glass-light.js: canvas on, look between frames"),
     (""" const mean=tally.count?tally.sum/tally.count:null,fallback=scheme||(theme==='classic'?'dark':'light');""",
      """ apply(tally,theme);
}
function apply(tally,theme){
 const mean=tally.count?tally.sum/tally.count:null,fallback=scheme||(theme==='classic'?'dark':'light');""",
      "web-glass-light.js: the result applied by both"),
     ("""function clear(){
 scheme=null;""",
      """function clear(){
 pass++;
 scheme=null;""",
      "web-glass-light.js: a pass still running is dropped when the bars clear"))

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
