#!/usr/bin/env python3
"""Build a PR #123-only preview with persistent data isolated from production.

This script intentionally does NOT copy the historical preview-chat or PR #121
visual overrides. Production remains untouched, as do existing preview DB keys.
"""
from pathlib import Path
import json
import re
import shutil
import sys

SOURCE_SHA = "a21ced8d34bab7b4d3d7662babb106cbd144cad3"
STORAGE_PREFIX = "fromm.preview.v1::"

if len(sys.argv) != 4:
    raise SystemExit("usage: build-pr123-preview.py UPSTREAM_DIR SITE_DIR WORKFLOW_SHA")
upstream = Path(sys.argv[1]).resolve()
site = Path(sys.argv[2]).resolve()
workflow_sha = sys.argv[3]
version = workflow_sha[:12]
preview = Path(__file__).resolve().parents[1]

if not (upstream / "index.html").is_file():
    raise SystemExit("missing pinned PR #123 upstream checkout")
site.mkdir(parents=True, exist_ok=True)

for pattern in ("index.html", "*.js", "*.css", "*.webmanifest", ".nojekyll"):
    for source in upstream.glob(pattern):
        shutil.copy2(source, site / source.name)
for directory in ("assets", "vendor"):
    shutil.copytree(upstream / directory, site / directory, dirs_exist_ok=True)
shutil.copytree(preview / "vendor" / "ybouane", site / "vendor" / "ybouane", dirs_exist_ok=True)
# Production WebGL glass engine (fromm-viewer 8f601f2, MIT) for the media-tab HTML-in-Canvas header.
shutil.copytree(preview / "vendor" / "liquid-glass-webgl", site / "vendor" / "liquid-glass-webgl", dirs_exist_ok=True)
for filename in ("preview-storage.js", "preview-artist-banner.js", "preview-artist.css", "preview-artist.js", "preview-nickname.js", "preview-artist-feed.css", "preview-artist-feed.js", "preview-neutral-glass.css", "preview-artist-posts.js", "preview-artist-posts.css", "preview-glass-optics.js", "preview-glass-backdrop.js", "preview-glass-settings.js", "preview-glass-optics.css", "preview-hic.js"):
    shutil.copy2(preview / "overrides" / filename, site / filename)

def replace_exact(value, old, new, why):
    if value.count(old) != 1:
        raise AssertionError(f"{why}: expected exactly one source occurrence, got {value.count(old)}")
    return value.replace(old, new, 1)

html_path = site / "index.html"
html = html_path.read_text(encoding="utf-8")
# Preview-only direct integration: when the copied Channel renderer builds
# its grid, consult the verified artist subset. Never change upstream files.
channel_visible_original = '''function visibleChannelPosts(){
  const type=channelVideoState.mediaType;
  return collectionOrderedPosts((channelVideoPage()?.posts||[]).filter(p=>type==="all" ? p.type==="video"||p.type==="image" : p.type===type),"channel");
}'''
channel_visible_preview = '''function visibleChannelPosts(){
  const type=channelVideoState.mediaType;
  const posts=collectionOrderedPosts((channelVideoPage()?.posts||[]).filter(p=>type==="all" ? p.type==="video"||p.type==="image" : p.type===type),"channel");
  return window.FrommPreviewArtist?.filterPosts ? window.FrommPreviewArtist.filterPosts(posts) : posts;
}'''
html = replace_exact(html, channel_visible_original, channel_visible_preview,
                     "preview mixed-media Artist filtering inside Channel renderer")
# The copied renderer owns the initial trigger and count. Make Artist visible
# at render time, not only after an asynchronous MutationObserver correction.
html = replace_exact(
    html,
    '${({all:"전체",video:"영상",image:"사진"})[s.mediaType]} ${filterChevronIcon()}',
    '${(window.FrommPreviewArtist?.state?.category==="artist" ? "Artist" : ({all:"전체",video:"영상",image:"사진"})[s.mediaType])} ${filterChevronIcon()}',
    "preview Artist filter trigger label")
html = replace_exact(
    html,
    '${s.mediaType === "all" ? "미디어" : s.mediaType === "image" ? "사진 게시물" : "업로드된 비디오"} ${posts.length}개',
    '${window.FrommPreviewArtist?.state?.category==="artist" ? "Artist" : s.mediaType === "all" ? "미디어" : s.mediaType === "image" ? "사진 게시물" : "업로드된 비디오"} ${posts.length}개',
    "preview Artist list count label")
# Ensure every Channel grid re-render updates the retained trigger and
# member control; the source renderer deliberately reuses the previous toolbar.
html = replace_exact(
    html,
    '  updateSelectedCount();\n  if (selected?._streamUrl && !s.playerError) {',
    '  updateSelectedCount();\n  window.FrommPreviewArtist?.syncUI?.();\n  window.FrommPreviewArtistPosts?.sync?.();\n  if (selected?._streamUrl && !s.playerError) {',
    "preview Artist UI sync on Channel render")
html = replace_exact(html, "<title>Fromm Viewer</title>",
                     "<title>Fromm Viewer · 실험용 · Artist</title>", "title")
charset = '<meta charset="utf-8" />'
html = replace_exact(html, charset, charset + "\n"
                     + f'<script src="preview-storage.js?v={version}"></script>',
                     "early storage isolation")
html = replace_exact(html, "</body>",
                     f'<script src="preview-artist-banner.js?v={version}"></script>\n</body>',
                     "preview badge")
# Keep copied current production UI and gallery controls unchanged.
# Only the preview feature and storage isolation are appended.
html = replace_exact(html, "</head>",
                     f'<link rel="stylesheet" href="preview-artist.css?v={version}">\n</head>',
                     "preview Artist styles")
html = replace_exact(html, "</body>",
                     f'<script src="preview-artist.js?v={version}"></script>\n</body>',
                     "preview Artist controller")
html = replace_exact(html, "</body>",
                     f'<script src="preview-nickname.js?v={version}"></script>\n</body>',
                     "preview fan nickname renderer")
html = replace_exact(html, "</head>",
                     f'<link rel="stylesheet" href="preview-artist-feed.css?v={version}">\n</head>',
                     "preview Artist source panel styles")
html = replace_exact(html, "</body>",
                     f'<script src="preview-artist-feed.js?v={version}"></script>\n</body>',
                     "preview Artist official-feed source discovery")
html = replace_exact(html, "</head>",
                     f'<link rel="stylesheet" href="preview-artist-posts.css?v={version}">\n</head>',
                     "preview-only official Artist styles")
html = replace_exact(html, "</body>",
                     f'<script src="preview-artist-posts.js?v={version}"></script>\n</body>',
                     "preview-only official Artist reader")
# Loaded after all upstream theme/optics CSS and after preview Artist styles.
html = replace_exact(html, "</head>",
                     f'<link rel="stylesheet" href="preview-neutral-glass.css?v={version}">\n</head>',
                     "preview-only untinted header and morph glass")
html = replace_exact(html, "</head>",
                     f'<link rel="stylesheet" href="preview-glass-optics.css?v={version}">\n</head>',
                     "preview optical engine styles")
html = replace_exact(html, "</body>",
                     f'<script type="module" src="preview-glass-settings.js?v={version}"></script>\n</body>',
                     "preview optical engine selector")
# Media-tab header glass through HTML-in-Canvas (Chrome 157+). The canvas leaves cross-origin pictures
# without CORS out, so media-tab photos and videos load with crossorigin while it is on.
html = replace_exact(html, "</body>",
                     f'<script type="module" src="preview-hic.js?v={version}"></script>\n</body>',
                     "preview media-tab HTML-in-Canvas header")
html = replace_exact(html, '<img class="gallery-image"\n',
                     '<img class="gallery-image"${window.FrommPreviewHic?.cors||""}\n',
                     "CORS gallery photos for the HTML-in-Canvas media tab")
html = replace_exact(html, 'thumb = `<div class="thumb">\n      <video controls preload="${videoPreload}"',
                     'thumb = `<div class="thumb">\n      <video controls preload="${videoPreload}"${window.FrommPreviewHic?.cors||""}',
                     "CORS gallery videos for the HTML-in-Canvas media tab")
html = replace_exact(html, 'save-sheet-enter 260ms cubic-bezier(.2,.75,.25,1) both',
                     'save-sheet-enter 260ms cubic-bezier(.2,.75,.25,1) backwards',
                     "release the backdrop root after the save sheet's entrance")
html = re.sub(r'(web-glass\.js\?v=)[^"\s]+', rf'\g<1>preview-{version}', html)
html_path.write_text(html, encoding="utf-8")

manifest_path = site / "manifest.webmanifest"
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
manifest.update({
    "id": "/fromm-viewer-preview/",
    "name": "Fromm Viewer 실험용 · Artist",
    "short_name": "실험용 Artist",
    "start_url": "/fromm-viewer-preview/",
    "scope": "/fromm-viewer-preview/",
})
manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                         encoding="utf-8")

core_path = site / "web-conversation-core.js"
core = core_path.read_text(encoding="utf-8")
core = replace_exact(core, "name='fromm-conversations-v1'",
                     "name='fromm-preview-conversations-v1'",
                     "preserve existing preview IndexedDB and isolate production")
core_path.write_text(core, encoding="utf-8")

conversation_path = site / "web-conversation.js"
conversation = conversation_path.read_text(encoding="utf-8")
for expression in ("event.key===epochKey(c.storageAccount,c.host)",
                   "event.key===storageKey(c.storageAccount)"):
    conversation = replace_exact(conversation, expression,
                                 "event.key==='" + STORAGE_PREFIX + "'+" + expression[len("event.key==="):],
                                 "cross-tab preview storage event")
conversation_path.write_text(conversation, encoding="utf-8")

pwa_path = site / "web-pwa.js"
pwa = pwa_path.read_text(encoding="utf-8")
if pwa.count("/fromm-viewer/") < 2:
    raise AssertionError("PWA registration paths changed; review isolation")
pwa_path.write_text(pwa.replace("/fromm-viewer/", "/fromm-viewer-preview/"),
                    encoding="utf-8")

sw_path = site / "sw.js"
sw = sw_path.read_text(encoding="utf-8")
sw = replace_exact(sw, "fromm-viewer-public-art-",
                   "fromm-viewer-preview-public-art-", "service-worker namespace")
sw = replace_exact(sw, "const CACHE_NAME = CACHE_PREFIX + 'v2';",
                   f"const CACHE_NAME = CACHE_PREFIX + 'pr123-{version}';",
                   "invalidate old preview artwork")
sw_path.write_text(sw, encoding="utf-8")

# Preview-only generated copies: neutralize color saturation on the top-bar
# fixed action glass and the liquid filter morph face. The original engine,
# motion, refraction, blur, specular, and user preferences remain unchanged.
fixed_path = site / "web-clear-controls.js"
fixed = fixed_path.read_text(encoding="utf-8")
fixed = replace_exact(
    fixed,
    "...materialOptions(fixedPreset)});builds++;",
    "...materialOptions(el.closest('.viewer-header') ? {...fixedPreset,saturation:100} : fixedPreset)});builds++;",
    "fixed top-bar glass has neutral saturation")
fixed_path.write_text(fixed, encoding="utf-8")

morph_path = site / "web-morph-menu.js"
morph = morph_path.read_text(encoding="utf-8")
morph = replace_exact(
    morph,
    "const settings={...materialOptions(glassPreferences.value),scheme:'adaptive'};",
    "const settings={...materialOptions(glassPreferences.value),saturation:100,tint:'rgba(255,255,255,0)',scheme:'adaptive'};",
    "neutral color on original Meapri filter morph face")
morph_path.write_text(morph, encoding="utf-8")

# Route optic creation through the preview adapter without changing the copied
# app's native controls, selection logic, or the pinned source checkout.
material_path = site / "web-glass-material.js"
material = material_path.read_text(encoding="utf-8")
material = replace_exact(
    material, 'export function createGlass(Engine,element,options){',
    "import {createPreviewGlass} from './preview-glass-optics.js';\n"
    "export function createGlass(Engine,element,options){\n"
    " return createPreviewGlass(element,options,next=>createMeapriGlass(Engine,element,next));\n"
    "}\nfunction createMeapriGlass(Engine,element,options){", "preview engine adapter")
material_path.write_text(material, encoding="utf-8")
for name in ("web-glass.js", "web-glass-controls.js", "web-clear-controls.js", "web-capsule-materialize.js", "web-morph-menu.js", "preview-glass-settings.js"):
    asset = site / name
    code = asset.read_text(encoding="utf-8")
    code = re.sub(r"(web-glass-material\.js\?)(?:v=[^'\s]+|PREVIEW_MATERIAL_VERSION)", rf'\g<1>v=preview-{version}', code)
    if name == "web-glass.js":
        code = re.sub(r"((?:web-morph-menu|web-clear-controls|web-glass-controls|web-capsule-materialize)\.js\?v=)[^'\s]+", rf'\g<1>preview-{version}', code)
    asset.write_text(code, encoding="utf-8")

# Keep source (including new theme/settings/compact-player assets) untouched
# other than explicit project-path and storage isolation. Never import PR #124/125.
required = ("index.html", "web-compact-player.js", "compact-player.css",
            "web-themes.js", "themes.css", "settings-panel.css",
            "web-glass-controls.js", "web-glass-settings.js",
            "web-chat-audio.js", "web-pwa.js", "sw.js",
            "preview-storage.js", "preview-artist-banner.js", "preview-artist.css",
            "preview-artist.js", "preview-nickname.js", "preview-artist-feed.js", "preview-artist-posts.js", "preview-artist-posts.css", "preview-neutral-glass.css", "web-channel-photos.js", "web-morph-menu.js",
            "preview-hic.js", "vendor/liquid-glass-webgl/engine.js")
for filename in required:
    if not (site / filename).is_file():
        raise AssertionError(f"required PR #123 preview asset missing: {filename}")

(site / "pr123-build.json").write_text(json.dumps({
    "purpose": "Current operating source copied for isolated Artist preview (not production)",
    "sourceRepository": "fffdsaw/fromm-viewer",
    "sourceCommit": SOURCE_SHA,
    "previewWorkflowCommit": workflow_sha,
    "previewPath": "/fromm-viewer-preview/",
    "storageNamespace": STORAGE_PREFIX,
    "indexedDB": "fromm-preview-conversations-v1",
    "containsExperimentalOptics124or125": False,
    "galleryPlayerMode": "copied-current-source-unchanged",
    "previewArtist": "attributed-channel-mixed-media-filter",
    "previewNickname": "hasNick-and-marker-room-scoped",
    "previewArtistFeed": "official-feed-url-discovery-only",
    "previewOfficialArtistPosts": "read-only GET /posts first page; GET /posts/{id} detail; live auth unverified",
    "previewNeutralGlass": "header-toggles-and-morph-no-color-tint",
    "previewHic": "every tab drawn via HTML-in-Canvas (Chrome 157+), header glass by the production WebGL engine 8f601f2, following Settings > glass",
    "previewOpticalEngines": {"default": "meapri", "ybouane": "1.0.3", "ybouaneCommit": "2c8ff3de131fbd29e34ce389979f8d025a61c1a9"},
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
