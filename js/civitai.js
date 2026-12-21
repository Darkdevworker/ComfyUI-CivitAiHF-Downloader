import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import { installSidebarLogo, makeLogo, TAB_LOGOS, svgIcon } from "./logo.js";
import {
  CONTENT_BANDS, BAND_ORDER, parseBandSelection, needsNsfwQuery,
  bandIdOfModel, bandIdOfImage, bandOfModel, filterByBands,
  makeBandBadge, buildBandCheckboxes, buildBlurThresholdSelect,
  applyBlur, reapplyBlur, isBlurred, DEFAULT_BLUR_THRESHOLD,
} from "./rating.js";

// Bumped whenever the panel UI changes. If the browser console does not show
// this line, ComfyUI is still serving a cached copy of this file — hard-refresh.
var UI_BUILD = "2026-12-20.1 (v2 polish)";
console.log("[CivitAiHF-Downloader] UI build " + UI_BUILD);

// Convenience wrapper: rating.bandMatches() bound to a selection array
function bandMatchesSelection(bandId, selectedIds) {
  if (!selectedIds || !selectedIds.length) return true;
  return selectedIds.indexOf(bandId) >= 0;
}

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k === "class") node.className = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (typeof v === "boolean") { if (v) node.setAttribute(k, ""); else node.removeAttribute(k); }
    else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    if (typeof c === "string" || typeof c === "number") node.appendChild(document.createTextNode(c));
    else if (c instanceof Node) node.appendChild(c);
    else if (Array.isArray(c)) c.flat().forEach(x => { if (x instanceof Node) node.appendChild(x); });
  }
  return node;
}

const CIVITAI_TYPES = [
  "", "Checkpoint", "LORA", "LoCon", "DoRA", "TextualInversion",
  "Hypernetwork", "AestheticGradient", "Controlnet", "VAE",
  "Upscaler", "MotionModule", "Poses", "Wildcards", "Workflows", "Other",
];
const CIVITAI_SORTS = [
  "Highest Rated", "Most Downloaded", "Most Liked", "Most Discussed",
  "Most Collected", "Most Images", "Newest", "Oldest", "Relevancy",
];
const CIVITAI_PERIODS = ["AllTime", "Year", "Month", "Week", "Day"];
const CIVITAI_BASE_MODELS = [
  "", "SD 1.4", "SD 1.5", "SD 1.5 LCM", "SD 1.5 Hyper",
  "SD 2.0", "SD 2.0 768", "SD 2.1", "SD 2.1 768", "SD 2.1 Unclip",
  "SDXL 0.9", "SDXL 1.0", "SDXL 1.0 LCM", "SDXL Distilled", "SDXL Lightning",
  "Pony", "Illustrious", "NoobAI",
  "Stable Cascade",
  "Flux.1 D", "Flux.1 S", "Flux.1 Kontext", "Flux.1 Krea",
  "Z-Image", "ZImageBase", "ZImageTurbo",
  "Qwen", "Qwen 2",
  "Hunyuan 1", "Hunyuan Video",
  "Wan Video", "Wan Video 1.3B t2v", "Wan Video 14B t2v", "Wan Video 14B i2v 480p",
  "LTXV", "LTXV 2.3", "CogVideoX", "Mochi", "SVD XT",
  "AuraFlow", "Chroma", "HiDream", "Kolors", "Lumina",
  "PixArt a", "PixArt E", "Playground v2", "ODOR", "Other",
];
const HF_PIPELINES = [
  "", "text-to-image", "image-to-image", "image-to-video",
  "text-to-video", "video-to-video", "image-to-3d", "text-to-3d",
  "depth-estimation", "image-segmentation",
  "automatic-speech-recognition", "text-to-speech",
  "text-generation", "feature-extraction", "sentence-similarity",
];
const HF_LIBRARIES = ["", "diffusers", "transformers", "gguf", "onnx",
                      "sentence-transformers", "peft", "safetensors"];
const HF_SORTS = ["downloads", "likes", "trending_score", "createdAt", "lastModified"];
// ── Content bands (PG / PG-13 / R / X / XXX) live in ./rating.js ─────
//   _matchNsfw / _nsfwFlags / NSFW_RATINGS were removed: they duplicated
//   rating.js and mis-read Civitai's bitmask nsfwLevel (1/2/4/8/16).
//   Use bandIdOfModel() / bandIdOfImage() / filterByBands() / applyBlur().

// ── TTL Cache ─────────────────────────────────────────────────────
var _cache = new (function() {
  this._map = new Map(); this._inflight = new Map(); this._max = 80; this._ttl = 60000;
  this.get = function(k) { var e = this._map.get(k); if (!e) return null; if (e.exp < Date.now()) { this._map.delete(k); return null; } this._map.delete(k); this._map.set(k, e); return e.v; };
  this.set = function(k, v) { this._map.set(k, { v: v, exp: Date.now() + this._ttl }); if (this._map.size > this._max) { var ok = this._map.keys().next().value; this._map.delete(ok); } };
  this.clear = function() { this._map.clear(); this._inflight.clear(); };
  this.del = function(k) { this._map.delete(k); this._inflight.delete(k); };
})();

var _activeJobs = 0;
var _jobsTimer = null;
var _hintTimer = null;
var _localPromptCache = {};
window.__nsfwBlurEnabled = true;

var S = {
  curTab: "civitai", civitai: { items: [], query: "", type: "", sort: "Highest Rated", nsfw: "", period: "AllTime", baseModels: [], username: "", loading: false,
    cursor: "", cursorStack: [], nextCursor: null, limit: 24, pageStarts: [0],
    page: 1, total: 0 },
  hf: { items: [], query: "", sort: "downloads", pipeline_tag: "", library: "", author: "",
    page: 1, done: false },
  downloads: [], dlFilter: "all", local: { models: [], filter: "" },
  settings: { baseUrl: "civitai.com", saveMeta: true, savePrev: true, nsfwBlur: true,
    imageQuality: "balanced" },
  modal: null, lightbox: null,
  root: null,
};

function _api(path, opts) {
  var method = (opts && opts.method || "GET").toUpperCase();
  var cacheKey = method === "GET" ? path : null;
  if (cacheKey) {
    var cached = _cache.get(cacheKey);
    if (cached) return Promise.resolve(cached);
    var pending = _cache._inflight.get(cacheKey);
    if (pending) return pending;
  }
  var p = api.fetchApi(path, opts || {}).then(function(r) {
    if (!r.ok) {
      // Read the body before judging the response. Our own routes explain
      // themselves in a JSON `error` field — "A folder already exists called X",
      // "Nothing to download" — and flattening all of that to "HTTP 400" left
      // the user with nothing to act on and nothing to report.
      return r.text().then(function(text) {
        var msg = "HTTP " + r.status;
        try {
          var parsed = JSON.parse(text);
          if (parsed && parsed.error) msg = String(parsed.error);
        } catch (e) {
          // Plain-text responses (a proxy, or web.Response) are still worth
          // showing when they are short enough to read in a toast.
          if (text && text.length && text.length < 300) msg = text;
        }
        if (typeof console !== "undefined" && console.warn) {
          console.warn("[civitai] " + method + " " + path +
                       " \u2192 " + r.status + ": " + msg);
        }
        var err = new Error(msg);
        err.status = r.status;
        err.transient = [408, 425, 429, 500, 502, 503, 504].indexOf(r.status) >= 0;
        throw err;
      });
    }
    return r.json().catch(function() { return {}; });
  }).then(function(json) {
    if (cacheKey) { var items = json && json.items; if (!items || items.length > 0) _cache.set(cacheKey, json); }
    return json;
  });
  if (cacheKey) { _cache._inflight.set(cacheKey, p); p.then(function() { _cache._inflight.delete(cacheKey); }, function() { _cache._inflight.delete(cacheKey); }); }
  return p;
}

function _fmtBytes(n) { if (!n) return "\u2014"; const u = ["B","KB","MB","GB","TB"]; let i = 0; let s = n; while (s >= 1024 && i < 4) { s /= 1024; i++; } return s.toFixed(i > 1 ? 1 : 0) + " " + u[i]; }
function _fmtNum(n) { if (n == null) return "?"; if (n < 1e3) return String(n); if (n < 1e6) return (n/1e3).toFixed(n<1e4?1:0)+"K"; if (n < 1e9) return (n/1e6).toFixed(n<1e7?1:0)+"M"; return (n/1e9).toFixed(1)+"B"; }
/* ── Image quality ─────────────────────────────────────────────────────
   Civitai's CDN serves a fixed set of width buckets (320 / 450 / 512 / 800
   / 1200 / 1600 / 2200) and, importantly, only SOME quality values. Ask for
   an unsupported one - 65, or 95 - and it silently returns the untouched
   multi-megabyte original instead of an error. Multiples of ten from 40 to
   80 are honoured at every width (30 is refused at width=1200), so every
   quality below is snapped into that safe range.

   Measured on a typical 2200px showcase JPEG:
        card       450/q60   24 KB      320/q50   12 KB      512/q80   43 KB
        gallery    512/q60   29 KB      450/q50   21 KB      800/q80   90 KB
        lightbox  1200/q60  114 KB      800/q50   52 KB     1600/q80  277 KB
        original (what the lightbox used to fetch, untransformed)  839 KB
   The same widths/qualities are passed to our own /civitai/local-preview,
   which now answers with WebP, so the Local tab shrinks too.            */
var _IMG_PRESETS = {
  saver:    { card: 320, cardQ: 50, gallery: 450, galleryQ: 50, lightbox: 800,  lightboxQ: 50 },
  balanced: { card: 450, cardQ: 60, gallery: 512, galleryQ: 60, lightbox: 1200, lightboxQ: 60 },
  high:     { card: 512, cardQ: 80, gallery: 800, galleryQ: 80, lightbox: 1600, lightboxQ: 80 }
};
var _IMG = _IMG_PRESETS.balanced;
function _setImageQuality(name) { _IMG = _IMG_PRESETS[name] || _IMG_PRESETS.balanced; }
function _safeQuality(q) {
  q = Math.round((Number(q) || 60) / 10) * 10;
  return Math.max(40, Math.min(80, q));
}
var _THUMB_QUALITY = _IMG_PRESETS.balanced.cardQ;  // legacy name, kept for callers
function _thumbUrl(url, w, q) {
  if (!url) return url;
  w = w || _IMG.card;
  q = _safeQuality(q || _IMG.cardQ);
  var t = "width=" + w + ",quality=" + q;
  // Civitai CDN uses a path transform segment between the UUID and the filename,
  // e.g. /original=true/ , /width=NNN/ , or /width=NNN,quality=90/ .
  // A smaller width + lower quality dramatically reduces payload (originals are multi-MB).
  if (url.indexOf("image.civitai.com") >= 0) {
    // Already a width= transform (with optional extra params) -> replace it
    if (/\/width=\d+(?:,[^/]*)?(?=\/)/.test(url)) {
      return url.replace(/\/width=\d+(?:,[^/]*)?(?=\/)/, "/" + t);
    }
    // original=true (optionally with extra params) -> replace with width+quality
    if (/\/original=true(?:,[^/]*)?(?=\/)/.test(url)) {
      return url.replace(/\/original=true(?:,[^/]*)?(?=\/)/, "/" + t);
    }
    // No transform segment -> insert before the filename
    return url.replace(/\/([^/]+\.(?:jpe?g|png|webp|gif|avif))(\?|$)/i, "/" + t + "/$1$2");
  }
  var sep = url.indexOf("?") >= 0 ? "&" : "?";
  return url + sep + "width=" + w + "&quality=" + q;
}

/* Ask an image URL for the size a given view needs.
     kind: "card" | "gallery" | "lightbox"
   Our own /civitai/local-preview endpoint resizes server-side, so for those
   URLs the width/quality travel as w/q query parameters instead of the
   CDN's path transform. */
function _imgUrl(url, kind) {
  if (!url) return url;
  var w = kind === "gallery" ? _IMG.gallery : kind === "lightbox" ? _IMG.lightbox : _IMG.card;
  var q = _safeQuality(kind === "gallery" ? _IMG.galleryQ : kind === "lightbox" ? _IMG.lightboxQ : _IMG.cardQ);
  if (url.indexOf("/civitai/local-preview") >= 0) {
    var i = url.indexOf("?");
    var params = new URLSearchParams(i >= 0 ? url.slice(i + 1) : "");
    params.set("w", String(w));
    params.set("q", String(q));
    return (i >= 0 ? url.slice(0, i) : url) + "?" + params.toString();
  }
  return _thumbUrl(url, w, q);
}

/* The untouched original - only fetched when it is explicitly asked for. */
function _fullUrl(url) {
  if (!url) return url;
  if (url.indexOf("/civitai/local-preview") >= 0) {
    var i = url.indexOf("?");
    if (i < 0) return url;
    var params = new URLSearchParams(url.slice(i + 1));
    params.delete("w");
    params.delete("q");
    var s = params.toString();
    return url.slice(0, i) + (s ? "?" + s : "");
  }
  return url;
}

function _flashHint(sb, text) {
  if (_hintTimer) clearTimeout(_hintTimer);
  var h = sb.querySelector(".cvt-flash");
  if (!h) { h = el("div", { class: "cvt-flash" }); sb.appendChild(h); }
  h.textContent = text;
  _hintTimer = setTimeout(function() { h.textContent = ""; }, 4000);
}

function _renderSkeletons(grid, n) {
  n = n || 12;
  grid.innerHTML = "";
  for (var i = 0; i < n; i++) grid.appendChild(el("div", { class: "cvt-skel" }));
}

function _toast(msg, type) {
  let wrap = document.querySelector(".cvt-toast-wrap");
  if (!wrap) { wrap = el("div", { class: "cvt-toast-wrap" }); document.body.appendChild(wrap); }
  const t = el("div", { class: "cvt-toast " + (type || "ok") }, msg);
  wrap.appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; t.style.transition = "opacity .3s"; setTimeout(() => t.remove(), 300); }, 3000);
}

(function injectCSS() {
  if (document.getElementById("cvt-css")) return;
  const link = document.createElement("link");
  link.id = "cvt-css"; link.rel = "stylesheet";
  try { link.href = new URL("civitai.css", import.meta.url).href; }
  catch (e) { link.href = "civitai.css"; }
  document.head.appendChild(link);
})();



const TABS = [
  // [id, label, fallbackEmoji, animationClass, iconName]
  // `iconName` indexes ICONS in js/logo.js. The vector mark wins; the emoji is
  // only what you see if that name is ever missing from the set.
  // Bookmarks is no longer a tab: it lives on the bookmark button in the top
  // bar, next to the grid-density and theme buttons.
  ["civitai", "Civitai", "\uD83C\uDDE8", "emoji-float", "civitai"],
  ["hf", "Hugging Face", "\uD83E\uDD17", "emoji-bounce", "huggingface"],
  ["downloads", "Downloads", "\u2B07", "emoji-pulse", "download"],
  ["local", "Local Models", "\uD83D\uDCC1", "emoji-wiggle", "local"],
  ["settings", "Settings", "\u2699\uFE0F", "emoji-spin", "settings"],
];

function buildUI() {
  var root = el("div", { class: "cvt-root" });
  S.root = root;

  // Custom tab switching events
  root.addEventListener("civitai:show-tab", function(e) {
    var which = e.detail;
    var tab = tabBar.querySelector('[data-tab="' + which + '"]');
    if (tab) tab.click();
  });

  var tabBar = el("div", { class: "cvt-tabs" });
  var panes = {};
  TABS.forEach(function(t) {
    var id = t[0], label = t[1], icon = t[2], anim = t[3], mark = t[4];
    // Vector mark first (js/logo.js ICONS), then the legacy per-tab PNG,
    // and only then the emoji. Every path keeps the same wrapper span so the
    // animation class and the CSS that pauses it on idle tabs still apply.
    var emojiSpan = el("span", { class: "tab-emoji" });
    var markSvg = svgIcon(mark, 22);
    if (markSvg) emojiSpan.appendChild(markSvg);
    else if (TAB_LOGOS[id]) emojiSpan.appendChild(makeLogo(20, label, id));
    else emojiSpan.textContent = icon;
    // Icon over label, the way the mockups draw the five tabs. Civitai uses
    // its wordmark as the label; the rest use the plain tab name.
    var labelEl = el("span", { class: "tab-label" });
    var wordmark = id === "civitai" ? svgIcon("civitai-wordmark", 10) : null;
    if (wordmark) {
      wordmark.setAttribute("width", "50");
      wordmark.setAttribute("height", "9");
      labelEl.appendChild(wordmark);
    } else {
      labelEl.textContent = label;
    }
    var btn = el("button", { class: "cvt-tab" + (id === "civitai" ? " active" : ""),
      dataset: { tab: id }, "aria-label": label, title: label },
      emojiSpan, labelEl);
    // Only the active tab animates (UX guideline: avoid excessive motion)
    if (id === "civitai") emojiSpan.classList.add(anim);
    btn._anim = anim; btn._emoji = emojiSpan;
    btn.onclick = function() { _switchTab(id, tabBar, panes); };
    tabBar.appendChild(btn);
    var pane = el("div", { class: "cvt-pane" + (id === "civitai" ? " active" : ""), id: "cvt-pane-" + id });
    panes[id] = pane;
  });
  // Bookmarks keeps a pane but no tab: the top-bar bookmark button reveals it.
  var bmPane = el("div", { class: "cvt-pane", id: "cvt-pane-bookmarks" });
  panes.bookmarks = bmPane;

  // ── Top bar: saved searches · bookmarks · grid density · theme ─────
  var header = el("div", { class: "cvt-topbar" });

  // Saved searches used to sit in the flow as a full-width row, which the
  // mockups have no room for. Keep the feature, but park it behind a quiet
  // star in the empty left side of the top bar and open it as a popover.
  var savedBtn = el("button", { class: "cvt-iconbtn cvt-saved-toggle", type: "button",
    title: "Saved searches", "aria-label": "Saved searches", "aria-expanded": "false" });
  var savedIc = svgIcon("star", 22);
  if (savedIc) savedBtn.appendChild(savedIc); else savedBtn.textContent = "\u2605";
  savedBtn.onclick = function(e) {
    e.stopPropagation();
    if (typeof S._toggleSaved === "function") S._toggleSaved();
    else _toast("Open the Civitai tab to use saved searches", "error");
  };
  S._savedBtn = savedBtn;
  header.appendChild(savedBtn);
  header.appendChild(el("div", { class: "cvt-topbar-spacer" }));

  var bmBtn = el("button", { class: "cvt-iconbtn cvt-bm-toggle", type: "button",
    title: "Bookmarks", "aria-label": "Bookmarks" });
  var bmIc = svgIcon("bookmark", 24);
  if (bmIc) bmBtn.appendChild(bmIc); else bmBtn.textContent = "\u2B50";
  bmBtn.onclick = function() {
    if (S.curTab === "bookmarks") _switchTab(S._lastTab || "civitai", tabBar, panes);
    else { S._lastTab = S.curTab; _switchTab("bookmarks", tabBar, panes); }
  };
  S._bmBtn = bmBtn;
  header.appendChild(bmBtn);

  var gridBtn = el("button", { class: "cvt-iconbtn cvt-grid-toggle", type: "button",
    title: "Toggle grid density", "aria-label": "Toggle grid density" });
  var _paintGridBtn = function() {
    gridBtn.innerHTML = "";
    var compact = root.classList.contains("compact");
    var ic = svgIcon(compact ? "grid-compact" : "grid-normal", 24);
    if (ic) gridBtn.appendChild(ic); else gridBtn.textContent = "\u25A6";
    gridBtn.title = compact ? "Compact grid on \u2014 switch to normal" : "Normal grid \u2014 switch to compact";
    gridBtn.setAttribute("aria-label", gridBtn.title);
    gridBtn.setAttribute("aria-pressed", compact ? "true" : "false");
  };
  _paintGridBtn();
  gridBtn.onclick = function() {
    root.classList.toggle("compact");
    var isCompact = root.classList.contains("compact");
    _paintGridBtn();
    _api("/civitai/settings", { method:"POST", body:JSON.stringify({ compact_grid: isCompact }) }).catch(function(){});
    _toast(isCompact ? "Compact grid on" : "Normal grid", "ok");
  };
  S._paintGridBtn = _paintGridBtn;
  header.appendChild(gridBtn);

  // Theme toggle button. Show the icon for the theme you would switch *to*:
  // sun while dark, moon while light.
  var themeBtn = el("button", { class: "cvt-iconbtn cvt-theme-toggle", type: "button" });
  var _paintThemeBtn = function(isLight) {
    themeBtn.innerHTML = "";
    var ic = svgIcon(isLight ? "theme-dark" : "theme-light", 24);
    if (ic) themeBtn.appendChild(ic);
    else themeBtn.textContent = isLight ? "\uD83C\uDF19" : "\u2600\uFE0F";
    themeBtn.title = isLight ? "Switch to dark theme" : "Switch to light theme";
    themeBtn.setAttribute("aria-label", themeBtn.title);
  };
  _paintThemeBtn(false);
  themeBtn.onclick = function() {
    root.classList.toggle("light");
    var isLight = root.classList.contains("light");
    _paintThemeBtn(isLight);
    _api("/civitai/settings", { method:"POST", body:JSON.stringify({ theme: isLight ? "light" : "dark" }) }).catch(function(){});
  };
  header.appendChild(themeBtn);
  S._themeBtn = themeBtn;

  // Click-away and Escape close the saved-search popover. Both listeners are
  // installed once and simply no-op when the popover is not open.
  document.addEventListener("pointerdown", function(e) {
    if (!S._savedPop || !S._savedPop.classList.contains("open")) return;
    if (S._savedPop.contains(e.target)) return;
    if (S._savedBtn && S._savedBtn.contains(e.target)) return;
    if (typeof S._toggleSaved === "function") S._toggleSaved(false);
  });
  document.addEventListener("keydown", function(e) {
    if (e.key !== "Escape") return;
    if (S._savedPop && S._savedPop.classList.contains("open") &&
        typeof S._toggleSaved === "function") S._toggleSaved(false);
  });

  root.appendChild(header);
  root.appendChild(tabBar);
  Object.keys(panes).forEach(function(k) { root.appendChild(panes[k]); });

  // Re-blur everything already on screen (cards, gallery, lightbox) when the
  // blur setting changes. We deliberately do NOT re-render the tab: that would
  // rebuild the Settings form you are editing and drop the current results.
  window.__cvtReapplyBlur = function() {
    reapplyBlur(document);
  };
  renderBrowse(panes.civitai); panes.civitai._rendered = true;

  // Keyboard shortcuts
  root.setAttribute("tabindex", "0");
  root.addEventListener("keydown", function(e) {
    var tag = (e.target.tagName || "").toLowerCase();
    var isInput = tag === "input" || tag === "textarea" || tag === "select";
    // "/" to focus search (always)
    if (e.key === "/" && !isInput) {
      e.preventDefault();
      var activePane = root.querySelector(".cvt-pane.active");
      if (activePane) {
        var search = activePane.querySelector("#cvt-q, #cvt-hf-q") || activePane.querySelector("input[type='text']");
        if (search) search.focus();
      }
      return;
    }
    // "?" to show shortcuts help
    if (e.key === "?" && !isInput) { e.preventDefault(); _showKBHelp(); return; }
    // Number keys 1-5 for tabs
    if (!isInput && e.key >= "1" && e.key <= "5") {
      var idx = parseInt(e.key, 10) - 1;
      var tabs = tabBar.querySelectorAll(".cvt-tab");
      if (tabs[idx]) { e.preventDefault(); tabs[idx].click(); }
      return;
    }
    // Alt+C for compact toggle
    if (e.code === "KeyC" && !isInput && e.altKey) {
      e.preventDefault();
      root.classList.toggle("compact");
      var isCompact = root.classList.contains("compact");
      if (typeof S._paintGridBtn === "function") S._paintGridBtn();
      _api("/civitai/settings", { method:"POST", body:JSON.stringify({ compact_grid: isCompact }) }).catch(function(){});
      _toast(isCompact ? "Compact grid on" : "Normal grid", "ok");
      return;
    }
  });

  // Card keyboard navigation (delegate)
  var _NAV_KEYS = ["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"];
  root.addEventListener("keydown", function(e) {
    var card = e.target.closest ? e.target.closest(".cvt-card") : null;
    if (!card) {
      // No card focused yet: an arrow key focuses the first card in the active grid,
      // unless the user is typing in a form field.
      if (_NAV_KEYS.indexOf(e.key) < 0) return;
      var tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      var activePane = root.querySelector(".cvt-pane.active");
      var firstGrid = activePane && activePane.querySelector(".cvt-grid");
      var firstCard = firstGrid && firstGrid.querySelector(".cvt-card");
      if (firstCard) { e.preventDefault(); firstCard.setAttribute("tabindex", "0"); firstCard.focus(); }
      return;
    }
    var grid = card.parentElement;
    if (!grid || !grid.classList.contains("cvt-grid")) return;
    var cards = Array.from(grid.querySelectorAll(".cvt-card"));
    var idx = cards.indexOf(card);
    var cols = Math.round(grid.offsetWidth / (card.offsetWidth + 10));
    var next = -1;
    if (e.key === "ArrowRight") next = idx + 1;
    else if (e.key === "ArrowLeft") next = idx - 1;
    else if (e.key === "ArrowDown") next = idx + cols;
    else if (e.key === "ArrowUp") next = idx - cols;
    else if (e.key === "Enter") { e.preventDefault(); card.click(); return; }
    if (next >= 0 && next < cards.length && cards[next]) {
      e.preventDefault();
      cards[next].focus();
    }
  });

  // Make cards focusable (MutationObserver — modern API)
  var _cardObserver = new MutationObserver(function(muts) {
    muts.forEach(function(m) {
      m.addedNodes.forEach(function(n) {
        if (n.nodeType === 1 && n.classList && n.classList.contains("cvt-card")) {
          n.setAttribute("tabindex", "0");
        }
      });
    });
  });
  _cardObserver.observe(root, { childList: true, subtree: true });

  // Keyboard shortcuts help overlay
  function _showKBHelp() {
    var overlay = el("div", { class: "cvt-kb-overlay" });
    var panel = el("div", { class: "cvt-kb-panel" });
    panel.appendChild(el("h3", {}, "\u2328\uFE0F Keyboard Shortcuts"));
    var shortcuts = [
      [["/"], "Focus search bar"],
      [["\u2190","\u2191","\u2192","\u2193"], "Navigate cards"],
      [["Enter"], "Open model detail"],
      [["Esc"], "Close modal / lightbox"],
      [["1","2","3","4","5"], "Switch tabs"],
      [["Alt","C"], "Toggle compact grid"],
      [["?"], "Show this help"],
    ];
    shortcuts.forEach(function(s) {
      var row = el("div", { class: "cvt-kb-row" });
      var keys = el("div", { class: "cvt-kb-keys" });
      s[0].forEach(function(k) { keys.appendChild(el("span", { class: "cvt-kb-key" }, k)); });
      row.appendChild(keys);
      row.appendChild(el("span", { class: "cvt-kb-desc" }, s[1]));
      panel.appendChild(row);
    });
    panel.appendChild(el("div", { style: { marginTop:"12px", fontSize:"10px", color:"var(--civ-text-mute)", textAlign:"center" } }, "Click anywhere or press Esc to close"));
    overlay.appendChild(panel);
    overlay.onclick = function() { overlay.remove(); };
    document.body.appendChild(overlay);
  }

  // Load saved settings
  _api("/civitai/settings").then(function(cfg) {
    if (cfg.theme === "light") { root.classList.add("light"); _paintThemeBtn(true); }
    if (cfg.compact_grid) { root.classList.add("compact"); _paintGridBtn(); }
    S.settings.saveMeta = cfg.save_metadata !== false;
    S.settings.savePrev = cfg.save_preview !== false;
    S.settings.verifySha = cfg.verify_sha256 !== false;
    S.settings.nsfwBlur = cfg.nsfw_blur !== false;
    window.__nsfwBlurEnabled = S.settings.nsfwBlur;
    S.settings.imageQuality = cfg.image_quality || "balanced";
    _setImageQuality(S.settings.imageQuality);
    S.settings.nameTemplate = cfg.name_template || "";
    S.settings.domain = cfg.network_choice === "red" ? "civitai.red"
                      : cfg.network_choice === "work" ? "civitai.work" : "civitai.com";
    S.settings.savedSearches = cfg.saved_searches || [];
    S.settings.refreshAfterDownload = cfg.refresh_after_download !== false;
  }).catch(function(){});

  return root;
}

/* ── Bookmarks ───────────────────────────────────────────────────────
   Bookmarks from BOTH sources are shown as cards, exactly like the Civitai
   and Hugging Face grids: click a card to open that model's detail view
   (with its download button), and ✕ removes the bookmark.
   ─────────────────────────────────────────────────────────────────── */

function _bmSource(b) {
  var src = String((b && (b.source || (b.repo_id ? "hf" : "civitai"))) || "civitai").toLowerCase();
  return (src === "hf" || src.indexOf("hugging") === 0) ? "hf" : "civitai";
}

function _bmFolderForType(type) {
  switch (type) {
    case "Checkpoint": return "checkpoints";
    case "LORA": case "LoCon": case "DoRA": return "loras";
    case "VAE": return "vae";
    case "Controlnet": return "controlnet";
    case "TextualInversion": return "embeddings";
    case "Hypernetwork": return "hypernetworks";
    case "Upscaler": return "upscale_models";
    default: return "other";
  }
}

/** Open a bookmark's detail view — Civitai model page or Hugging Face repo. */
function _openBookmark(b) {
  if (_bmSource(b) === "hf") {
    if (!b.repo_id) { _toast("This bookmark has no repo id", "error"); return; }
    _hfDetail(b.repo_id, b.repo_type || "model");
    return;
  }
  function open(r) {
    if (r && r.kind === "model" && r.data) { openDetail(r.data); return true; }
    return false;
  }
  function fail(e) { _toast("Lookup failed: " + ((e && e.message) || "unknown error"), "error"); }
  if (b.model_id) {
    _api("/civitai/lookup?model_id=" + encodeURIComponent(b.model_id)).then(function(r) {
      if (!open(r)) _toast("Civitai did not return this model", "error");
    }).catch(fail);
  } else if (b.model_version_id) {
    _api("/civitai/lookup?version_id=" + encodeURIComponent(b.model_version_id)).then(function(r) {
      var mid = r && r.data && (r.data.modelId || (r.data.model && r.data.model.id));
      if (!mid) { _toast("Civitai did not return this model", "error"); return; }
      _api("/civitai/lookup?model_id=" + encodeURIComponent(mid)).then(function(r2) {
        if (!open(r2)) _toast("Civitai did not return this model", "error");
      }).catch(fail);
    }).catch(fail);
  } else {
    _toast("This bookmark has no model id", "error");
  }
}

/** Quick download — HF needs a file path, so it opens the detail view instead. */
function _downloadBookmark(b) {
  if (_bmSource(b) === "hf") { _openBookmark(b); return; }
  var body = {
    model_version_id: b.model_version_id || b.model_id || 0,
    save_as: _bmFolderForType(b.type),
    filename: b.filename || b.name || "model.safetensors",
    subfolder: b.subfolder || "",
    overwrite: false,
    save_metadata: true, save_preview: true
  };
  _api("/civitai/download", { method: "POST", body: JSON.stringify(body) }).then(function() {
    _toast("Queued: " + (b.filename || b.name || ""), "ok");
  }).catch(function(e) { _toast("Download error: " + e.message, "error"); });
}

function _bookmarkCard(b, onChange) {
  var src = _bmSource(b);
  var name = b.name || b.repo_id || "Untitled";
  var card = el("div", { class: "cvt-card", style: { position: "relative" },
    title: "Click to open " + name + " \u2014 details + download" });

  // ---- thumbnail ----
  var thumb = el("div", { class: "thumb", style: { aspectRatio: "3/4", background: "linear-gradient(135deg,#1a1a1a,#0f0f0f)", overflow: "hidden", position: "relative" } });
  if (src === "hf") {
    var ini = String(b.repo_id || name).split("/").filter(Boolean).map(function(s) { return s[0]; })
      .join("").toUpperCase().slice(0, 2) || "HF";
    thumb.style.background = "linear-gradient(135deg,#3a2a5a,#1e3a5a)";
    thumb.style.display = "flex"; thumb.style.alignItems = "center"; thumb.style.justifyContent = "center";
    thumb.style.color = "#fff"; thumb.style.fontSize = "28px"; thumb.style.fontWeight = "700";
    thumb.textContent = ini;
  } else if (b.image) {
    thumb.appendChild(el("img", { src: _imgUrl(b.image, "card"),
      loading: "lazy", decoding: "async",
      style: { width: "100%", height: "100%", objectFit: "cover", display: "block" },
      onerror: function() { this.style.display = "none"; } }));
  } else {
    thumb.appendChild(el("div", { style: { display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", fontSize: "24px", opacity: ".3" } }, "\uD83D\uDDBC"));
  }
  card.appendChild(thumb);

  // ---- content band (Civitai only — HF repos carry no rating) ----
  if (src === "civitai" && b.nsfw_level != null && b.nsfw_level !== "") {
    var band = bandIdOfImage({ nsfwLevel: b.nsfw_level });
    applyBlur(thumb, band);
    card.appendChild(makeBandBadge(band));
  }

  // ---- source chip, bottom-left of the thumbnail ----
  thumb.appendChild(el("span", { class: "cvt-badge",
    style: { position: "absolute", bottom: "4px", left: "4px", zIndex: 2, fontSize: "8.5px", padding: "1px 5px",
             textTransform: "none", letterSpacing: ".02em",
             background: src === "hf" ? "#ff8c42" : "rgba(20,20,20,.85)",
             color: src === "hf" ? "#1a1005" : "var(--civ-text-dim)", borderColor: "rgba(255,255,255,.14)" } },
    src === "hf" ? "HF" : "Civitai"));

  // ---- remove ----
  var rmBtn = el("button", { class: "cvt-bookmark-btn cvt-bm-rm", type: "button",
    title: "Remove bookmark", "aria-label": "Remove bookmark: " + name });
  var _rmIc = svgIcon("clear-history", 14);
  if (_rmIc) rmBtn.appendChild(_rmIc); else rmBtn.textContent = "\u2715";
  rmBtn.onclick = function(e) {
    e.stopPropagation();
    rmBtn.disabled = true;
    _api("/civitai/bookmarks-delete", { method: "POST", body: JSON.stringify({
      id: b.id || "", source: src,
      model_version_id: b.model_version_id || 0, repo_id: b.repo_id || ""
    }) }).then(function(r) {
      if (r && r.success === false) {
        rmBtn.disabled = false;
        _toast("Could not remove: " + (r.message || "not found"), "error");
        return;
      }
      // Expire the cached list and take the card off screen straight away,
      // so a removed bookmark never lingers while the reload is in flight.
      _cache.del("/civitai/bookmarks");
      if (card.parentNode) card.remove();
      _toast("Bookmark removed", "ok");
      if (onChange) onChange();
    }).catch(function(e2) {
      rmBtn.disabled = false;
      _toast("Delete error: " + e2.message, "error");
    });
  };
  card.appendChild(rmBtn);

  // ---- download (Civitai can queue straight away; HF opens detail to pick a file) ----
  var dlBtn = el("button", { class: "cvt-bookmark-btn cvt-bm-dl", type: "button",
    title: src === "hf" ? "Open repo to pick a file" : "Download",
    "aria-label": src === "hf" ? "Open repo to pick a file: " + name : "Download " + name });
  var _bmDlIc = svgIcon("download", 14);
  if (_bmDlIc) dlBtn.appendChild(_bmDlIc); else dlBtn.textContent = "\u2B07";
  dlBtn.onclick = function(e) { e.stopPropagation(); _downloadBookmark(b); };
  card.appendChild(dlBtn);

  card.appendChild(el("div", { class: "body" },
    el("div", { class: "title", style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, name),
    el("div", { class: "meta" },
      el("span", {}, src === "hf" ? (b.repo_id || "HF repo") : (b.type || "Civitai")),
      b.filename ? el("span", { style: { fontSize: "9px", opacity: ".6" }, title: b.filename }, b.filename) : null)));

  card.onclick = function() { _openBookmark(b); };
  return card;
}

function renderBookmarks(pane) {
  pane.innerHTML = "";   // idempotent — a re-render must never stack a second copy

  var head = el("div", { class: "cvt-searchbar" });
  var titleRow = el("div", { class: "cvt-row", style: { alignItems: "baseline", justifyContent: "space-between" } });
  titleRow.appendChild(el("div", { style: { fontSize: "13px", fontWeight: 700 } }, "Bookmarks"));
  var countEl = el("div", { style: { fontSize: "11px", color: "var(--civ-text-dim)" } }, "Loading\u2026");
  titleRow.appendChild(countEl);
  head.appendChild(titleRow);

  var filterRow = el("div", { class: "cvt-row", style: { marginTop: "6px", gap: "4px" } });
  head.appendChild(filterRow);
  pane.appendChild(head);

  var grid = el("div", { class: "cvt-grid", id: "cvt-bm-grid" });
  pane.appendChild(grid);

  var items = [];
  var filter = "all";

  [["all", "All"], ["civitai", "Civitai"], ["hf", "Hugging Face"]].forEach(function(f) {
    var btn = el("button", { class: "cvt-btn ghost cvt-btn-xs cvt-bm-filter", type: "button",
      style: { flex: "0 0 auto", opacity: f[0] === "all" ? "1" : ".6" },
      "aria-pressed": f[0] === "all" ? "true" : "false" }, f[1]);
    btn.onclick = function() {
      filter = f[0];
      filterRow.querySelectorAll("button").forEach(function(b) {
        b.style.opacity = ".6";
        b.setAttribute("aria-pressed", "false");
      });
      btn.style.opacity = "1";
      btn.setAttribute("aria-pressed", "true");
      _render();
    };
    filterRow.appendChild(btn);
  });

  function _render() {
    grid.innerHTML = "";
    var shown = items.filter(function(b) { return filter === "all" || _bmSource(b) === filter; });
    var civ = items.filter(function(b) { return _bmSource(b) === "civitai"; }).length;
    var hf = items.length - civ;
    countEl.textContent = items.length + (items.length === 1 ? " saved" : " saved") +
      " \u00B7 " + civ + " Civitai \u00B7 " + hf + " HF";
    if (!shown.length) {
      var emptyBox = el("div", { class: "cvt-empty", style: { gridColumn: "1/-1" } });
      emptyBox.appendChild(el("div", { class: "cvt-empty-title" },
        items.length
          ? "No " + (filter === "hf" ? "Hugging Face" : "Civitai") + " bookmarks"
          : "No bookmarks yet"));
      emptyBox.appendChild(el("div", { class: "cvt-empty-text" },
        items.length
          ? "Switch the filter above to see your other saved models."
          : "Use the bookmark button on any Civitai or Hugging Face card to save it here."));
      grid.appendChild(emptyBox);
      return;
    }
    var frag = document.createDocumentFragment();
    shown.forEach(function(b) { frag.appendChild(_bookmarkCard(b, function() { _reload(); })); });
    grid.appendChild(frag);
  }

  function _reload() {
    // GETs are cached — a plain _api here would just re-render the old list
    _apiFresh("/civitai/bookmarks").then(function(d) {
      items = d.items || d || [];
      _render();
    }).catch(function(e) {
      grid.innerHTML = "";
      grid.appendChild(el("div", { class: "cvt-empty", style: { gridColumn: "1/-1", color: "#f88" } },
        "Failed to load bookmarks: " + e.message));
    });
  }
  _reload();
}

function _switchTab(id, tabBar, panes) {
  S.curTab = id;
  if (id !== "bookmarks") S._lastTab = id;
  if (S._savedPop && S._savedPop.classList.contains("open") &&
      typeof S._toggleSaved === "function") S._toggleSaved(false);
  if (S._bmBtn) {
    S._bmBtn.classList.toggle("active", id === "bookmarks");
    S._bmBtn.title = id === "bookmarks" ? "Back to browse" : "Bookmarks";
    S._bmBtn.setAttribute("aria-label", S._bmBtn.title);
    S._bmBtn.setAttribute("aria-pressed", id === "bookmarks" ? "true" : "false");
  }
  tabBar.querySelectorAll(".cvt-tab").forEach(function(b) {
    var isActive = b.dataset.tab === id;
    b.classList.toggle("active", isActive);
    var anim = b._anim;
    if (b._emoji && anim) {
      b._emoji.classList.toggle(anim, isActive);
    }
  });
  Object.keys(panes).forEach(function(k) { panes[k].classList.toggle("active", k === id); });
  var pane = panes[id];
  if (!pane) return;
  if (!pane._rendered) {
    pane._rendered = true;
    if (id === "civitai") renderBrowse(pane);
    else if (id === "hf") renderHF(pane);
    else if (id === "downloads") renderDownloads(pane);
    else if (id === "local") renderLocal(pane);
    else if (id === "bookmarks") renderBookmarks(pane);
    else if (id === "settings") renderSettings(pane);
  } else if (id === "downloads") {
    // Always refresh (and restart auto-refresh) when re-opening Downloads
    _pollDl();
  } else if (id === "bookmarks") {
    renderBookmarks(pane);
  }
}

function closeLightbox() { if (S._closeLB) { S._closeLB(); S._closeLB = null; } else if (S.lightbox) { S.lightbox.remove(); S.lightbox = null; } }
function closeModal() { if (S.modal) { S.modal.remove(); S.modal = null; } }
document.addEventListener("keydown", function(e) { if (e.key === "Escape") { closeModal(); closeLightbox(); var kbOv = document.querySelector(".cvt-kb-overlay"); if (kbOv) kbOv.remove(); } });

// ── 1. BROWSE ────────────────────────────────────────────────────────
/* ── Base-model multi-select ─────────────────────────────────────────
   Civitai takes a comma-separated baseModels list, so the filter can hold
   several at once. Like the content-band row, ticking a box only records
   the choice: nothing searches until the Search button is pressed, so
   picking five base models still costs one request.                      */
function buildBaseModelMultiSelect(selected, onChange) {
  var picked = (selected || []).slice();
  var pop = null;

  var btn = el("button", { type: "button", class: "cvt-bm-btn",
    title: "Filter by base model \u2014 pick as many as you like" });
  var wrap = el("div", { class: "cvt-bm" }, btn);

  function _paint() {
    btn.textContent = !picked.length ? "Base Model"
      : picked.length === 1 ? picked[0]
      : picked[0] + " +" + (picked.length - 1);
    btn.classList.toggle("active", picked.length > 0);
    btn.title = picked.length
      ? picked.join("\n") + "\n\nPress Search to apply."
      : "Filter by base model \u2014 pick as many as you like";
    var countEl = pop && pop.querySelector(".cvt-bm-count");
    if (countEl) countEl.textContent = picked.length ? picked.length + " selected" : "";
  }
  function _commit() { _paint(); if (typeof onChange === "function") onChange(); }

  function _close() {
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    pop = null;
    document.removeEventListener("mousedown", _outside, true);
    document.removeEventListener("keydown", _esc, true);
    window.removeEventListener("resize", _close, true);
  }
  function _outside(e) {
    if (!pop) return;
    if (pop.contains(e.target) || btn.contains(e.target)) return;
    _close();
  }
  function _esc(e) { if (e.key === "Escape") { _close(); btn.focus(); } }

  function _rows(list, needle) {
    list.innerHTML = "";
    var q = (needle || "").trim().toLowerCase();
    var shown = 0;
    CIVITAI_BASE_MODELS.forEach(function(name) {
      if (!name) return;
      if (q && name.toLowerCase().indexOf(q) < 0) return;
      shown++;
      var cb = el("input", { type: "checkbox", value: name });
      cb.checked = picked.indexOf(name) >= 0;
      cb.onchange = function() {
        if (cb.checked) {
          if (picked.indexOf(name) < 0) picked.push(name);
        } else {
          picked = picked.filter(function(p) { return p !== name; });
        }
        _commit();
      };
      list.appendChild(el("label", { class: "cvt-bm-item" }, cb,
        el("span", {}, name)));
    });
    if (!shown) {
      list.appendChild(el("div", { class: "cvt-bm-empty" }, "No base model matches"));
    }
  }

  function _open() {
    if (pop) { _close(); return; }
    pop = el("div", { class: "cvt-bm-pop" });
    // The panel lives inside .cvt-root, whose theme variables this popup is
    // outside of, so carry the theme across explicitly.
    if (S.root && S.root.classList.contains("light")) pop.classList.add("light");

    var filter = el("input", { type: "text", class: "cvt-bm-filter",
      placeholder: "Filter\u2026", autocomplete: "off" });
    var list = el("div", { class: "cvt-bm-list" });
    filter.oninput = function() { _rows(list, filter.value); };
    filter.onkeydown = function(e) {
      // Enter must not reach the search bar behind the popup.
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); _close(); }
      if (e.key === "Escape") { e.stopPropagation(); _close(); }
    };

    var clearBtn = el("button", { type: "button", class: "cvt-bm-mini" }, "All");
    clearBtn.title = "Clear the base-model filter (every base model matches)";
    clearBtn.onclick = function() { picked = []; _rows(list, filter.value); _commit(); };
    var doneBtn = el("button", { type: "button", class: "cvt-bm-mini" }, "Close");
    doneBtn.onclick = function() { _close(); btn.focus(); };

    pop.appendChild(filter);
    pop.appendChild(list);
    pop.appendChild(el("div", { class: "cvt-bm-foot" }, clearBtn,
      el("span", { class: "cvt-bm-count" }), doneBtn));
    document.body.appendChild(pop);
    _rows(list, "");

    // Position only once it is in the DOM and the height is known.
    var r = btn.getBoundingClientRect();
    var w = pop.offsetWidth, h = pop.offsetHeight;
    var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    var top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    pop.style.left = left + "px";
    pop.style.top = top + "px";

    document.addEventListener("mousedown", _outside, true);
    document.addEventListener("keydown", _esc, true);
    window.addEventListener("resize", _close, true);
    filter.focus();
  }

  btn.onclick = function(e) { e.stopPropagation(); _open(); };

  wrap._getVal = function() { return picked.slice(); };
  wrap._setVal = function(arr) { picked = (arr || []).slice(); _paint(); };
  wrap._close = _close;
  _paint();
  return wrap;
}

function renderBrowse(pane) {
  pane.innerHTML = "";   // idempotent — a re-render must never stack a second copy
  var sb = el("div", { class: "cvt-searchbar" });

  // ---- Manual entry row (lookup by ID / URL / hash) ----
  var lookupIn = el("input", { class: "cvt-lookup-input", type: "text",
    placeholder: "Paste URL, ID or hash\u2026", autocomplete: "off",
    "aria-label": "Civitai URL, model ID or SHA-256 hash" });
  var lookupBtn = el("button", { class: "cvt-lookup-btn", type: "button",
    title: "Look up this URL / ID / hash", "aria-label": "Look up this URL, ID or hash" });
  var _lookupIc = svgIcon("direct-search", 18);
  if (_lookupIc) lookupBtn.appendChild(_lookupIc); else lookupBtn.textContent = "\uD83C\uDFAF";
  lookupBtn.appendChild(el("span", {}, "Look up"));
  var lookupRow = el("div", { class: "cvt-row cvt-lookup-row" });
  lookupRow.appendChild(lookupIn); lookupRow.appendChild(lookupBtn);
  sb.appendChild(lookupRow);

  lookupBtn.onclick = function() { _lookupCivitai(lookupIn.value, lookupIn); };
  lookupIn.onkeydown = function(e) { if (e.key === "Enter") lookupBtn.click(); };

  // ---- Search row 1: query + sort ----
  var row1 = el("div", { class: "cvt-row cvt-search-row" });
  var qIn = el("input", { type: "text", placeholder: "Search Civitai models", id: "cvt-q",
    "aria-label": "Search Civitai models" });
  var sortSel = el("select", { id: "cvt-sort", class: "cvt-select-sm", title: "Sort by",
    "aria-label": "Sort results by" });
  CIVITAI_SORTS.forEach(function(s) { sortSel.appendChild(el("option", { value: s }, s)); });
  row1.appendChild(qIn); row1.appendChild(sortSel); sb.appendChild(row1);

  // ---- Search row 2: type / period / creator / Search ----
  var row2 = el("div", { class: "cvt-row cvt-filter-controls" });
  var typeSel = el("select", { id: "cvt-type", class: "cvt-select-sm", title: "Type",
    "aria-label": "Model type" });
  CIVITAI_TYPES.forEach(function(t) {
    var label = t
      ? (t === "LORA" ? "LoRA" : t === "TextualInversion" ? "Embeddings" : t)
      : "All types";
    typeSel.appendChild(el("option", { value: t }, label));
  });
  var periodSel = el("select", { id: "cvt-period", class: "cvt-select-sm", title: "Period",
    "aria-label": "Time period" });
  var PERIOD_LABELS = { AllTime: "All Time", Year: "Past Year", Month: "Past Month", Week: "Past Week", Day: "Past Day" };
  CIVITAI_PERIODS.forEach(function(p) {
    periodSel.appendChild(el("option", { value: p }, PERIOD_LABELS[p] || p));
  });
  var userIn = el("input", { type: "text", id: "cvt-creator", placeholder: "Creator\u2026",
    autocomplete: "off",
    "aria-label": "Filter by Civitai creator",
    title: "Only show models by this Civitai user \u2014 or click a creator name on any card" });
  userIn.value = S.civitai.username || "";
  userIn.onkeydown = function(e) { if (e.key === "Enter") { _resetAndSearch(); } };
  var baseCtl = buildBaseModelMultiSelect(S.civitai.baseModels || [], function() {
    S.civitai.baseModels = baseCtl._getVal();
  });
  var goBtn = el("button", { class: "cvt-search-btn", type: "button" });
  var _goIc = svgIcon("search", 20);
  if (_goIc) goBtn.appendChild(_goIc);
  goBtn.appendChild(el("span", {}, "Search"));
  row2.appendChild(typeSel); row2.appendChild(periodSel);
  row2.appendChild(userIn); row2.appendChild(goBtn);
  sb.appendChild(row2);
  // Cards and the detail modal call this to filter by their creator.
  _creatorFilterHook = function(name) {
    S.civitai.username = name || "";
    userIn.value = S.civitai.username;
    _resetAndSearch();
    _scrollResultsTop();
  };
  // ---- Content band row (PG · PG-13 · R · X · XXX) + Base Model ----
  // Ticking a band only records the choice. Nothing searches until the
  // Search button is pressed, so ticking several bands costs one request.
  var ratingRow = buildBandCheckboxes(S.civitai.nsfw || "", function() {
    S.civitai.nsfw = ratingRow._getVal();
  });
  // The five bands share the line with the Base Model picker, matching the
  // mockup: filters on the left, model-family dropdown pinned to the right.
  var filterRow = el("div", { class: "cvt-filter-row" });
  filterRow.appendChild(ratingRow);
  filterRow.appendChild(baseCtl);
  sb.appendChild(filterRow);

  // ---- Active filters, as removable chips ----
  // Five controls can narrow a search and none of them said so once you
  // scrolled away from the search bar. These state what is applied to the
  // results on screen, and drop one without hunting for its control.
  var chipRow = el("div", { class: "cvt-fchiprow", style: { display: "none" } });
  function _renderChips() {
    chipRow.innerHTML = "";
    var chips = [];
    if (S.civitai.type) {
      chips.push({ k: "Type", v: S.civitai.type, clear: function () { typeSel.value = ""; } });
    }
    if (S.civitai.period && S.civitai.period !== "AllTime") {
      chips.push({ k: "Period", v: S.civitai.period,
        clear: function () { periodSel.value = "AllTime"; } });
    }
    if (S.civitai.username) {
      chips.push({ k: "Creator", v: S.civitai.username,
        clear: function () { userIn.value = ""; } });
    }
    var bm = S.civitai.baseModels || [];
    if (bm.length) {
      chips.push({ k: "Base", v: bm[0] + (bm.length > 1 ? " +" + (bm.length - 1) : ""),
        title: bm.join(", "), clear: function () { baseCtl._setVal([]); } });
    }
    var bandSel = parseBandSelection(S.civitai.nsfw);
    // Ticking every band filters nothing out, so it is not a filter.
    if (bandSel.length && bandSel.length < BAND_ORDER.length) {
      chips.push({ k: "Bands", v: bandSel.join(", "),
        clear: function () { ratingRow._setVal(""); } });
    }
    if (!chips.length) { chipRow.style.display = "none"; return; }
    chipRow.style.display = "";
    chips.forEach(function (c) {
      chipRow.appendChild(el("span", { class: "cvt-fchip", title: c.title || c.v },
        el("span", { class: "cvt-fchip-k" }, c.k),
        el("b", {}, c.v),
        el("button", { class: "cvt-fchip-x", type: "button", title: "Remove this filter",
          onclick: function (e) { e.stopPropagation(); c.clear(); _resetAndSearch(); } },
          "\u00D7")));
    });
    if (chips.length > 1) {
      chipRow.appendChild(el("button", { class: "cvt-fchip-clear", type: "button",
        title: "Remove every filter",
        onclick: function (e) {
          e.stopPropagation();
          chips.forEach(function (c) { c.clear(); });
          _resetAndSearch();
        } }, "Clear all"));
    }
  }
  sb.appendChild(chipRow);

  // ---- Saved searches ----
  // A good search is a lot of clicks to rebuild. This keeps the ones worth
  // keeping; the definition is stored server-side so it survives a reload.
  var savedRow = el("div", { class: "cvt-saved-row" });
  var savedSel = el("select", { title: "Saved searches", "aria-label": "Saved searches" });
  var nameIn = el("input", { type: "text", placeholder: "Name this search\u2026",
    "aria-label": "Name for this saved search", style: { display: "none" } });
  var delSavedBtn = el("button", { class: "cvt-btn ghost cvt-saved-del",
    title: "Delete the selected search", "aria-label": "Delete the selected search" }, "\u00D7");

  function _currentSearchDef() {
    return {
      query: qIn.value.trim(),
      type: typeSel.value,
      sort: sortSel.value,
      period: periodSel.value,
      creator: userIn.value.trim(),
      base_models: baseCtl._getVal ? baseCtl._getVal() : "",
      // The band row serialises to a string like "PG,X"; it is the single
      // source of truth for S.civitai.nsfw, so there is no second field.
      rating: ratingRow._getVal ? ratingRow._getVal() : "",
    };
  }

  function _applySearchDef(d) {
    qIn.value = d.query || "";
    typeSel.value = d.type || "";
    sortSel.value = d.sort || "Highest Rated";
    periodSel.value = d.period || "AllTime";
    userIn.value = d.creator || "";
    if (baseCtl._setVal) baseCtl._setVal(d.base_models || []);
    if (ratingRow._setVal) ratingRow._setVal(d.rating || "");
    S.civitai.nsfw = ratingRow._getVal ? ratingRow._getVal() : "";
    _renderChips();
    _resetAndSearch();
  }

  function _saveSearchDef(name) {
    var existing = S.settings.savedSearches || [];
    var replacing = existing.some(function(s2) { return s2.name === name; });
    var list = existing.filter(function(s2) { return s2.name !== name; });
    list.push({ name: name, def: _currentSearchDef() });
    S.settings.savedSearches = list;
    _api("/civitai/settings", { method: "POST",
      body: JSON.stringify({ saved_searches: list }) }).then(function() {
      _renderSaved();
      savedSel.value = name;   // keep it selected, so it can be removed
      _toast((replacing ? "Updated search: " : "Search saved: ") + name, "ok");
    }).catch(function(e) { _toast("Save failed: " + e.message, "error"); });
  }

  function _renderSaved() {
    var list = S.settings.savedSearches || [];
    savedSel.innerHTML = "";
    savedSel.appendChild(el("option", { value: "" }, "Saved searches (" + list.length + ")"));
    list.forEach(function(s2) {
      savedSel.appendChild(el("option", { value: s2.name }, s2.name));
    });
    delSavedBtn.style.display = list.length ? "" : "none";
  }

  // The selection is deliberately left in place after applying, so the row
  // shows which search is loaded and the × has something to remove.
  savedSel.onchange = function() {
    var nm = savedSel.value;
    if (!nm) return;
    var found = (S.settings.savedSearches || []).filter(function(s2) { return s2.name === nm; })[0];
    delSavedBtn.title = "Delete \u201C" + nm + "\u201D";
    if (found) {
      _applySearchDef(found.def || found);
      if (typeof S._toggleSaved === "function") S._toggleSaved(false);
    }
  };
  delSavedBtn.onclick = function() {
    var nm = savedSel.value;
    if (!nm) { _toast("Pick a saved search first", "error"); return; }
    var list = (S.settings.savedSearches || []).filter(function(s2) { return s2.name !== nm; });
    S.settings.savedSearches = list;
    _api("/civitai/settings", { method: "POST",
      body: JSON.stringify({ saved_searches: list }) }).then(function() {
      _renderSaved();
      delSavedBtn.title = "Delete the selected search";
      _toast("Removed: " + nm, "ok");
    }).catch(function(e) { _toast("Remove failed: " + e.message, "error"); });
  };
  var saveSearchBtn = el("button", { class: "cvt-btn ghost cvt-saved-save", title: "Save the current search" }, "\u2605 Save");
  saveSearchBtn.onclick = function() {
    if (nameIn.style.display === "none") {
      nameIn.style.display = "";
      nameIn.focus();
      return;
    }
    var nm = nameIn.value.trim();
    if (!nm) { nameIn.focus(); return; }
    _saveSearchDef(nm);
    nameIn.value = "";
    nameIn.style.display = "none";
  };
  nameIn.onkeydown = function(e) {
    if (e.key === "Enter") { e.preventDefault(); saveSearchBtn.click(); }
    if (e.key === "Escape") { nameIn.value = ""; nameIn.style.display = "none"; }
  };

  savedRow.appendChild(saveSearchBtn);
  savedRow.appendChild(nameIn);
  savedRow.appendChild(savedSel);
  savedRow.appendChild(delSavedBtn);
  _renderSaved();

  pane.appendChild(sb);

  // A popover anchored under the top bar: the mockups have no room for a
  // persistent saved-search row, but the feature is still one click away.
  var rootEl = pane.closest(".cvt-root") || pane.parentElement || document.body;
  var oldPop = rootEl.querySelector(".cvt-saved-pop");
  if (oldPop) oldPop.remove();
  var savedPop = el("div", { class: "cvt-saved-pop", role: "dialog", "aria-label": "Saved searches" });
  savedPop.appendChild(el("div", { class: "cvt-saved-title" }, "Saved Searches"));
  savedPop.appendChild(savedRow);
  rootEl.appendChild(savedPop);
  S._savedPop = savedPop;
  S._toggleSaved = function(force) {
    var open = (force == null) ? !savedPop.classList.contains("open") : !!force;
    savedPop.classList.toggle("open", open);
    if (S._savedBtn) {
      S._savedBtn.classList.toggle("active", open);
      S._savedBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    if (open) {
      nameIn.value = "";
      nameIn.style.display = "none";
    }
  };

  var grid = el("div", { class: "cvt-grid", id: "cvt-grid" });
  var empty = el("div", { class: "cvt-empty cvt-empty-hero" });
  function _setEmpty(kind) {
    empty.innerHTML = "";
    if (kind === "no-results") {
      empty.appendChild(el("div", { class: "cvt-empty-title" }, "No models match these filters"));
      empty.appendChild(el("div", { class: "cvt-empty-text" },
        "Try a different query, or clear the filters and search again."));
      var resetBtn = el("button", { class: "cvt-empty-cta", type: "button" }, "Reset filters");
      resetBtn.onclick = function() {
        qIn.value = ""; typeSel.value = ""; periodSel.value = "AllTime"; userIn.value = "";
        if (baseCtl._setVal) baseCtl._setVal([]);
        if (ratingRow._setVal) ratingRow._setVal("");
        S.civitai.nsfw = "";
        _renderChips();
        _resetAndSearch();
      };
      empty.appendChild(el("div", { class: "cvt-empty-actions" }, resetBtn));
      return;
    }
    empty.appendChild(el("div", { class: "cvt-empty-title" }, "Find models on Civitai"));
    empty.appendChild(el("div", { class: "cvt-empty-text" },
      "Search by name, or press Search to see the top models right now."));
    var actions = el("div", { class: "cvt-empty-actions" });
    var topBtn = el("button", { class: "cvt-empty-cta", type: "button" }, "Show top models");
    topBtn.onclick = function() { _resetAndSearch(); };
    actions.appendChild(topBtn);
    [["Checkpoints", "Checkpoint"], ["LoRAs", "LORA"], ["Embeddings", "TextualInversion"]].forEach(function(pair) {
      var quick = el("button", { class: "cvt-empty-chip", type: "button" }, pair[0]);
      quick.onclick = function() { typeSel.value = pair[1]; _resetAndSearch(); };
      actions.appendChild(quick);
    });
    empty.appendChild(actions);
  }
  _setEmpty("initial");

  function _makePager() {
    var p = el("div", { class: "cvt-pager" });
    var prev = el("button", { class: "cvt-pagebtn", type: "button",
      title: "Previous page", "aria-label": "Previous page" });
    var pIc = svgIcon("chevron-left", 18); if (pIc) prev.appendChild(pIc);
    prev.appendChild(el("span", {}, "Prev"));
    var info = el("span", { class: "cvt-pagenum" }, "1");
    var next = el("button", { class: "cvt-pagebtn", type: "button",
      title: "Next page", "aria-label": "Next page" });
    next.appendChild(el("span", {}, "Next"));
    var nIc = svgIcon("chevron-right", 18); if (nIc) next.appendChild(nIc);
    p.appendChild(prev); p.appendChild(info); p.appendChild(next);
    return { el: p, prev: prev, info: info, next: next };
  }

  var pagerTop = _makePager();
  pagerTop.el.classList.add("cvt-pager-top");
  var metaEl = el("div", { class: "cvt-results-meta", "aria-live": "polite" });
  var pager = _makePager();
  pager.el.classList.add("cvt-pager-bottom");
  pane.appendChild(sb);
  pane.appendChild(metaEl);
  pane.appendChild(pagerTop.el);
  pane.appendChild(grid);
  pane.appendChild(empty);
  pane.appendChild(pager.el);
  var prevBtn = pager.prev, pageInfo = pager.info, nextBtn = pager.next;
  [pagerTop, pager].forEach(function(pg) {
    pg.prev.onclick = function() { _goPage(-1); };
    pg.next.onclick = function() { _goPage(1); };
  });
  _updatePager();

  function _scrollResultsTop() {
    var box = (pane.scrollHeight > pane.clientHeight) ? pane : (pane.parentElement || pane);
    if (box && box.scrollTop != null) box.scrollTop = 0;
  }

  function _resetAndSearch() {
    S.civitai.cursor = "";
    S.civitai.cursorStack = [];
    S.civitai.nextCursor = null;
    S.civitai.page = 1;
    S.civitai.pageStarts = [0];
    S.civitai.total = 0;
    _cache.clear();
    _runSearch(1);
  }

  // Discrete pages: a page replaces the grid and jumps back to the top.
  function _goPage(delta) {
    if (S.civitai.loading) return;
    if (delta > 0) {
      if (!S.civitai.nextCursor) return;
      S.civitai.cursorStack.push(S.civitai.cursor);
      S.civitai.cursor = S.civitai.nextCursor;
      // Pages hold different numbers of models now (a page is full, not a
      // fixed 24), so remember where this page starts instead of assuming.
      var starts = S.civitai.pageStarts || (S.civitai.pageStarts = [0]);
      starts[S.civitai.page] =
        (starts[S.civitai.page - 1] || 0) + (S.civitai.items ? S.civitai.items.length : 0);
      S.civitai.page += 1;
    } else {
      if (!S.civitai.cursorStack.length) return;
      S.civitai.cursor = S.civitai.cursorStack.pop() || "";
      S.civitai.page -= 1;
    }
    _runSearch(1);
    _scrollResultsTop();
  }

  function _updatePager() {
    // Both pagers only appear once there are cards to page through; the
    // search bar and empty state still read as a search page without them.
    var pageNow = S.civitai.page || 1;
    var countNow = S.civitai.items.length;
    var canPage = countNow > 0 && (S.civitai.cursorStack.length > 0 || !!S.civitai.nextCursor);
    pager.el.style.display = canPage ? "" : "none";
    pagerTop.el.style.display = canPage ? "" : "none";
    var page = S.civitai.page || 1;
    var count = S.civitai.items.length;
    var bits = ["Page " + page];
    if (count) {
      var starts = S.civitai.pageStarts || [];
      var first = (starts[page - 1] || 0) + 1;
      bits.push("Showing " + first + "\u2013" + (first + count - 1) +
        (S.civitai.total ? " of " + _fmtNum(S.civitai.total) + " models" : ""));
      // Without nsfw=true Civitai leaves adult models out of the results
      // entirely, so the total here is the safe-for-work count.
      if (!needsNsfwQuery(parseBandSelection(S.civitai.nsfw))) bits.push("adult hidden");
    }
    var detail = bits.join(" \u00B7 ");
    [pagerTop, pager].forEach(function(pg) {
      pg.info.textContent = String(page);
      pg.info.title = detail;
      pg.info.setAttribute("aria-label", detail);
      // The mockups only draw the page box when there are results.
      pg.info.style.visibility = count ? "" : "hidden";
      pg.prev.disabled = !S.civitai.cursorStack.length;
      pg.next.disabled = !S.civitai.nextCursor;
    });
    // The count and range used to live only in a tooltip; show them.
    metaEl.textContent = count ? detail : "";
    metaEl.style.display = count ? "" : "none";
  }

  function _lastParams() {
    var params = new URLSearchParams({
      sort: S.civitai.sort, period: S.civitai.period,
      types: S.civitai.type, limit: String(S.civitai.limit),
    });
    // Ask Civitai for NSFW results only when a mature band is ticked
    if (needsNsfwQuery(parseBandSelection(S.civitai.nsfw))) params.set("nsfw", "true");
    if (S.civitai.query) params.set("query", S.civitai.query);
    if (S.civitai.cursor) params.set("cursor", S.civitai.cursor);
    if (S.civitai.baseModels && S.civitai.baseModels.length) {
      params.set("baseModels", S.civitai.baseModels.join(","));
    }
    if (S.civitai.username) params.set("username", S.civitai.username);
    // Civitai has no per-tier filter, so the bands used to be applied here
    // after the fetch — which left pages of three or four models whenever
    // most of a batch was filtered out. The server applies them now and
    // keeps fetching until the page is full. Ticking every band is the same
    // as ticking none, so there is nothing to send in that case.
    var bandSel = parseBandSelection(S.civitai.nsfw);
    if (bandSel.length && bandSel.length < BAND_ORDER.length) {
      params.set("bands", bandSel.join(","));
      params.set("want", String(S.civitai.limit));
    }
    return params;
  }

  function _runSearch(attempt) {
    attempt = attempt || 1;
    if (S.civitai.loading) return;
    S.civitai.loading = true;
    _renderSkeletons(grid, S.civitai.limit);
    empty.style.display = "none";
    S.civitai.query = qIn.value;
    S.civitai.sort = sortSel.value;
    S.civitai.nsfw = ratingRow._getVal();
    S.civitai.type = typeSel.value;
    S.civitai.period = periodSel.value;
    S.civitai.baseModels = baseCtl._getVal();
    S.civitai.username = (userIn.value || "").trim();
    if (S.civitai.sort === "Relevancy" && !S.civitai.query) {
      S.civitai.sort = "Highest Rated"; sortSel.value = "Highest Rated";
      _flashHint(sb, "\u26A0\uFE0F Relevancy requires a search query \u2014 switched to Highest Rated.");
    }
    var params = _lastParams();
    _api("/civitai/search?" + params.toString()).then(function(d) {
      var items = d.items || [];
      S.civitai.items = items;
      grid.innerHTML = "";
      var frag = document.createDocumentFragment();
      items.forEach(function(m) { frag.appendChild(_card(m)); });
      grid.appendChild(frag);

      var meta = (d && d.metadata) || {};
      if (meta.totalItems) S.civitai.total = meta.totalItems;
      S.civitai.nextCursor = meta.nextCursor || null;
      if (!S.civitai.items.length) {
        _setEmpty("no-results");
        empty.style.display = "";
      } else {
        empty.style.display = "none";
      }
      _updatePager();
      _renderChips();
    }).catch(function(e) {
      _showSearchError(e, attempt, sb, grid, empty, pager);
    }).then(function() { S.civitai.loading = false; });
  }

  function _showSearchError(e, attempt, sb, grid, empty, pager) {
    grid.innerHTML = "";
    pager.el.style.display = "none";
    pagerTop.el.style.display = "none";
    metaEl.style.display = "none";
    var isTransient = !!e.transient;
    var code = e.status || 0;
    var heading = isTransient
      ? (code === 429 ? "You\u2019re being rate-limited" : "Civitai is busy right now")
      : (code === 401 ? "Unauthorized" : code === 404 ? "Not found" : "Search failed");

    var box = el("div", { style: { background:"linear-gradient(135deg,rgba(244,114,182,.08),rgba(96,165,250,.08))", border:"1px solid var(--civ-line-strong)", borderRadius:"var(--civ-radius)", padding:"14px 16px", color:"var(--civ-text)" } });
    box.appendChild(el("div", { style: { fontWeight:700, marginBottom:"6px", background:"var(--civ-grad-primary)", WebkitBackgroundClip:"text", backgroundClip:"text", color:"transparent" } }, heading));
    if (e.message) box.appendChild(el("div", { style: { fontSize:"12px", marginBottom:"10px", color:"var(--civ-text-dim)" } }, e.message));

    var retryBtn = el("button", { class: "cvt-btn" }, "\u21BB Retry now");
    retryBtn.onclick = function() { _runSearch(1); };
    box.appendChild(retryBtn);

    if (isTransient && attempt <= 5) {
      var baseDelay = Math.min(30, 3 * Math.pow(2, attempt - 1));
      var remaining = baseDelay;
      var note = el("span", { style: { marginLeft:"10px", fontSize:"11px", color:"#bba" } }, "Auto-retry in " + remaining + "s");
      box.appendChild(note);
      var retryTimer = setInterval(function() {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(retryTimer);
          _runSearch(attempt + 1);
        } else {
          note.textContent = "Auto-retry in " + remaining + "s";
        }
      }, 1000);
    }

    empty.style.display = "block";
    empty.innerHTML = "";
    empty.appendChild(box);
  }

  goBtn.onclick = function() { _resetAndSearch(); };
  qIn.onkeydown = function(e) { if (e.key === "Enter") { _resetAndSearch(); } };
}

function _lookupCivitai(raw, fieldEl) {
  var v = (raw || "").trim();
  if (!v) { _toast("Paste a model URL, ID, version ID, or SHA-256 hash.", "error"); return; }
  var params = new URLSearchParams();
  if (/^[A-Fa-f0-9]{64}$/.test(v)) {
    params.set("hash", v);
  } else if (/^[A-Fa-f0-9]{10,12}$/.test(v) && /[A-Fa-f]/.test(v)) {
    params.set("hash", v);
  } else if (/^\d+$/.test(v)) {
    params.set("version_id", v);
  } else {
    params.set("model", v);
  }
  if (fieldEl) fieldEl.disabled = true;
  _api("/civitai/lookup?" + params.toString()).then(function(r) {
    if (r.kind === "model") {
      openDetail(r.data);
    } else if (r.kind === "version") {
      var d = r.data;
      var m = d.model || {};
      openDetail({
        id: d.modelId || m.id || 0,
        name: m.name || d.name || "(version " + d.id + ")",
        type: m.type || d.type || "?",
        description: m.description || d.description || "",
        creator: m.creator || {},
        stats: m.stats || {},
        modelVersions: [d],
      });
    } else {
      _toast("Lookup returned unexpected result", "error");
    }
  }).catch(function(e) {
    if (params.get("version_id")) {
      var p2 = new URLSearchParams({ model_id: params.get("version_id") });
      _api("/civitai/lookup?" + p2.toString()).then(function(r) {
        if (r.kind === "model") openDetail(r.data);
        else _toast("Lookup failed", "error");
      }).catch(function(e2) { _toast("Not found: " + e2.message, "error"); });
    } else {
      _toast("Not found: " + e.message, "error");
    }
  }).then(function() { if (fieldEl) fieldEl.disabled = false; });
}

/* The Civitai pane registers a hook here; clicking a creator name fills the
   creator field and runs the search, so "find everything by this person" is
   one click from any card. */
var _creatorFilterHook = null;

function _creatorSpan(name, opts) {
  opts = opts || {};
  if (!name) return el("span", {}, "?");
  return el("span", { class: "cvt-creator",
    title: "Show only " + name + "\u2019s models",
    onclick: function(e) {
      e.stopPropagation();       // the card behind it opens the detail modal
      if (opts.closeModal) closeModal();
      if (_creatorFilterHook) _creatorFilterHook(name);
    } }, name);
}

/**
 * One-click download from a card: the newest version's primary file, into
 * the folder the type implies. Anything more specific is a click away in
 * the detail modal, which is where picking a file belongs.
 */
function _quickDownload(m, version, file) {
  var body = {
    model_version_id: version.id,
    // The picked file's own URL (carries ?fileId=) so the chosen variant is
    // what downloads, not the version's primary file.
    url: (file && file.downloadUrl) || version.downloadUrl || "",
    save_as: _guessFolder(m.type),
    filename: (file && file.name) || "",
    overwrite: false,
    save_metadata: !!S.settings.saveMeta,
    save_preview: !!S.settings.savePrev,
    metadata_only: false,
    subfolder: _sanitizeModelName(m.name || "", 50),
  };
  // One-click downloads honour the naming template too, so a card and the
  // detail modal put the same file in the same place.
  var tplPath = _templateToPath(S.settings.nameTemplate || "",
                                _nameContext(m, version, file));
  if (tplPath) {
    if (tplPath.subfolder) body.subfolder = tplPath.subfolder;
    if (tplPath.filename) body.filename = tplPath.filename;
    // Tell the server the name was chosen here, so Content-Disposition
    // cannot rename the file on the way in.
    body.name_template = true;
  }
  _api("/civitai/download", { method: "POST", body: JSON.stringify(body) }).then(function (job) {
    _toast("Queued: " + (job.filename || job.name || m.name || "download"), "ok");
    _ensureDlPolling();
  }).catch(function (e) {
    _toast("Download failed: " + e.message, "error");
  });
}

/** Human label for Civitai's enum-ish type strings, as shown on the card chip. */
function _typeLabel(type) {
  if (!type) return "Model";
  var map = {
    LORA: "Lora", LoCon: "LoCon", DoRA: "DoRA",
    TextualInversion: "Embeddings", Hypernetwork: "Hypernet",
    Controlnet: "ControlNet", AestheticGradient: "Aesthetic",
    MotionModule: "Motion", Upscaler: "Upscaler",
  };
  return map[type] || type;
}

/** Coloured dot for the content band, matching the mockup's card footer. */
function _bandDot(bandId) {
  var band = CONTENT_BANDS.filter(function(b) { return b.id === bandId; })[0];
  var color = (band && band.color) || "#39d353";
  var label = band ? band.id + " \u2014 " + band.label : "Unrated";
  return el("span", { class: "cvt-band-dot", role: "img", "aria-label": label, title: label,
    style: { background: color, color: color } });
}

function _card(m) {
  var imgs = m.images || (m.modelVersions && m.modelVersions[0] && m.modelVersions[0].images) || [];
  var firstImg = imgs[0];
  // Categorise: the model takes the highest tier of itself + its previews,
  // the thumbnail is blurred only when THAT image is X / XXX.
  var modelBand = bandIdOfModel(m);
  var thumbBand = bandIdOfImage(firstImg, m);
  var imgUrl = firstImg ? (typeof firstImg === "string" ? firstImg : firstImg.url || "") : "";
  var card = el("div", { class: "cvt-card", style: { position:"relative" } });
  // Quick actions: bookmark and download without opening the detail modal.
  // They stay out of the way until the pointer is on the card, so a grid of
  // 24 does not read as 48 buttons.
  var version = (m.modelVersions && m.modelVersions[0]) || null;
  var vFiles = (version && version.files) || [];
  var primary = vFiles.filter(function (f) { return f && f.primary; })[0] || vFiles[0] || null;
  var dlUrl = (primary && primary.downloadUrl) || (version && version.downloadUrl) || "";
  var actions = el("div", { class: "cvt-card-actions" });
  var bookmarkBtn = el("button", { class: "cvt-card-act cvt-act-bm", type: "button",
    title: "Bookmark this model", "aria-label": "Bookmark " + (m.name || "this model") },
    el("img", { src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAACXBIWXMAAAsTAAALEwEAmpwYAAABpUlEQVR4nO2ZvUoDQRSFv2ASBQmCjYUPIIiFYAKiYmmbN7DxAXwFX0GxshTUNIqIYGdnaSGijdj405kuKmKSkZUJjIOZrLszGyT3gwv7c+ecOcvMFrsgCMJAsgTUgGegCaiE1QSegANgMYuJ54HtFBPuVVvaIxghJ6+MEMGWjWl0DMwBxRSaRaAMnBi6bWCBANQMk8jQN0eG/l4A/e8N2zGInrxvyob+YwD9H2+bNMumG0Xr7eQdc/2HQoX0kAAxUBLAgQSIgZIADiRADJQEcCABYqAkgAMJEAMlARxIgBgoCeBRfAW40RUd/5sABWADaFnfejaBYU8eiYgjPgVcWr1mXQMzKT0S00t8DWhYfae6zGsN3ZvEIxXdxMeAfev+O7AO5HTPKvBq9RwC4/0OMA/cW/dugdlfxk8DV1bvA7DcjwB5vVHtfwO7wKhDY0Rv5rYxpqWvFbIMcGGdvwDVP2hV9Rjl0AwawKxzYDKB3gRw5tD1jm3wqZfRUArNnN7sH1kEeDPE74CKR+2K1uzoR17eiZ52HdgBSgH0S1q7rr0EQRgEvgCZsWa8d9MqpQAAAABJRU5ErkJggg==",
      style: { width: "15px", height: "15px", display: "block" } }));
  bookmarkBtn.onclick = function(e) {
    e.stopPropagation();
    var payload = {
      name: m.name || "", model_version_id: (m.modelVersions && m.modelVersions[0] && m.modelVersions[0].id) || m.id || 0,
      model_id: m.id || 0, filename: (m.modelVersions && m.modelVersions[0] && m.modelVersions[0].files && m.modelVersions[0].files[0] && m.modelVersions[0].files[0].name) || (m.name || "").replace(/[^a-zA-Z0-9_-]/g,"_") + ".safetensors",
      source: "civitai", type: m.type || "",
      image: imgUrl || "", nsfw_level: (m.nsfwLevel != null ? m.nsfwLevel : modelBand)
    };
    _api("/civitai/bookmarks", { method:"POST", body:JSON.stringify(payload) }).then(function(r) {
      if (r.success) _toast("Bookmarked: " + (m.name || ""), "ok");
      else _toast((r.message || "Already bookmarked"), "ok");
    }).catch(function(err) { _toast("Bookmark failed: " + err.message, "error"); });
  };
  // Vector bookmark mark, matching the top-bar and mockup line icons.
  bookmarkBtn.innerHTML = "";
  var _bmIc = svgIcon("bookmark", 16);
  if (_bmIc) bookmarkBtn.appendChild(_bmIc); else bookmarkBtn.textContent = "\u2605";
  actions.appendChild(bookmarkBtn);

  var dlLevel = ((m.dl_status || {}).level) || "green";
  var dlTitle = dlUrl ? "Download the latest version's primary file"
                 : ((m.dl_status || {}).reason || "This model has no downloadable file");
  var dlBtn = el("button", { class: "cvt-card-act cvt-act-dl", type: "button",
    title: dlTitle, "aria-label": dlUrl ? ("Download " + (m.name || "this model")) : dlTitle,
    style: dlUrl ? {} : { opacity: ".55", cursor: "not-allowed" } });
  var _dlIc = svgIcon(dlUrl ? "download" : (dlLevel === "yellow" ? "lock" : "clear-history"), 16);
  if (_dlIc) dlBtn.appendChild(_dlIc);
  else dlBtn.textContent = dlUrl ? "\u2193" : (dlLevel === "yellow" ? "\uD83D\uDD12" : "\u26D4");
  dlBtn.onclick = function(e) {
    e.stopPropagation();
    if (!dlUrl || !version) {
      // A locked model is not a broken one — say what would unblock it.
      _toast((m.dl_status && m.dl_status.reason)
             || "No downloadable file on this model", "error");
      return;
    }
    _quickDownload(m, version, primary);
  };
  actions.appendChild(dlBtn);
  card.appendChild(actions);
  var thumbWrap = el("div", { class: "cvt-thumb-wrap" });
  var thumb = el("div", { class: "thumb", style: { aspectRatio: "3/4", background: "linear-gradient(135deg,#1a1a1a,#0f0f0f)" } });
  if (imgUrl) {
    var img = el("img", { src: _imgUrl(imgUrl, "card"), loading: "lazy", decoding: "async",
      alt: m.name || "",
      style: { width:"100%", height:"100%", objectFit:"cover", display:"block" }, onerror: function() { this.style.display = "none"; } });
    thumb.appendChild(img);
  }
  applyBlur(thumb, thumbBand);
  thumbWrap.appendChild(thumb);
  thumbWrap.appendChild(el("span", { class: "cvt-type-badge" }, _typeLabel(m.type)));
  card.appendChild(thumbWrap);
  var baseModel = (version && version.baseModel) || "";
  var rating = m.stats && m.stats.rating;
  card.appendChild(el("div", { class: "body" },
    el("div", { class: "title" }, m.name || "Untitled"),
    baseModel ? el("div", { class: "cvt-base" }, baseModel) : null,
    el("div", { class: "cvt-card-foot" },
      _bandDot(modelBand),
      _creatorSpan((m.creator && m.creator.username) || ""),
      rating ? el("span", { class: "cvt-rating" }, Number(rating).toFixed(1) + "\u2605") : null)));
  card.onclick = function() { openDetail(m); };
  return card;
}

// ── Detail Modal ────────────────────────────────────────────────────
var _curDetailId = 0;
function openDetail(model) {
  closeModal();
  var mid = ++_curDetailId;
  var bg = el("div", { class: "cvt-modal-bg" });
  var wrap = el("div", { class: "cvt-modal-wrap" });
  var closeBtn = el("button", { class: "close" }, "\u00D7");
  var modal = el("div", { class: "cvt-modal" });
  wrap.appendChild(closeBtn); wrap.appendChild(modal); bg.appendChild(wrap);
  S.modal = bg; document.body.appendChild(bg);

  var closer = function() { if (_curDetailId === mid) closeModal(); };
  closeBtn.onclick = closer;
  bg.onclick = function(e) { if (e.target === bg) closer(); };

  var left = el("div", { class: "left" });
  var right = el("div", { class: "right" });
  modal.appendChild(left); modal.appendChild(right);

  left.appendChild(el("h2", {}, model.name || ""));
  left.appendChild(el("div", { class: "sub" }, "by ",
    _creatorSpan((model.creator && model.creator.username) || "", { closeModal: true }),
    " \u00B7 " + (model.type || "")));
  var gallery = el("div", { class: "gallery" });
  gallery.innerHTML = '<div class="cvt-spinner"></div>';
  left.appendChild(gallery);
  right.innerHTML = '<div class="cvt-spinner"></div>';

  // Fetch full model data if incomplete
  var versions = model.modelVersions || [];
  var hasFull = versions.length && versions[0].images && versions[0].files;
  if (!hasFull && model.id) {
    _api("/civitai/model/" + model.id).then(function(data) {
      if (_curDetailId !== mid) return;
      model.description = model.description || data.description;
      model.creator = model.creator || data.creator;
      model.stats = model.stats || data.stats;
      versions = data.modelVersions || [];
      _buildDetailModal(right, gallery, model, versions, mid);
    }).catch(function(e) {
      right.innerHTML = '<div class="cvt-empty">Error: ' + e.message + '</div>';
    });
  } else {
    _buildDetailModal(right, gallery, model, versions, mid);
  }
}

function _buildDetailModal(right, gallery, model, versions, mid) {
  right.innerHTML = "";
  if (!versions.length) { right.innerHTML = '<div class="cvt-empty">No versions</div>'; return; }
  var curVersion = versions[0];

  // ---- Stats (likes + downloads) above version ----
  if (model.stats) {
    var statsRow = el("div", { style: { display:"flex", gap:"10px", fontSize:"11px", color:"var(--civ-text-dim)", marginBottom:"6px" } });
    if (model.stats.thumbsUpCount != null) statsRow.appendChild(el("span", {}, "\u2764 " + _fmtNum(model.stats.thumbsUpCount)));
    if (model.stats.downloadCount != null) statsRow.appendChild(el("span", {}, "\u2B07 " + _fmtNum(model.stats.downloadCount)));
    if (statsRow.children.length) right.appendChild(statsRow);
  }

  // ---- Version selector ----
  var vSel = el("select");
  versions.forEach(function(v) { vSel.appendChild(el("option", { value: v.id }, v.name || "#" + v.id)); });
  right.appendChild(el("label", {}, "Version"));
  right.appendChild(vSel);

  // ---- File selector ----
  right.appendChild(el("label", {}, "File"));
  var fSel = el("select", { size: "1" });
  right.appendChild(fSel);

  // ---- Folder selector ----
  right.appendChild(el("label", {}, "Folder"));
  var folderSel = el("select");
  folderSel.appendChild(el("option", { value: "auto" }, "Auto \u2192 " + _guessFolder(model.type)));
  _api("/civitai/folders").then(function(r) {
    (r.folders || []).forEach(function(f) { folderSel.appendChild(el("option", { value: f }, f)); });
  }).catch(function() {});
  right.appendChild(folderSel);

  // ---- Subfolder + auto checkbox ----
  right.appendChild(el("label", {}, "Subfolder"));
  var subIn = el("input", { type: "text", placeholder: "subfolder\u2026" });
  var autoModelName = _sanitizeModelName(model.name || "", 50);
  var autoCb = el("input", { type: "checkbox", checked: true });
  subIn.value = autoModelName;
  subIn.style.opacity = "0.5";
  autoCb.onchange = function() {
    if (autoCb.checked) { subIn.value = autoModelName; subIn.style.opacity = "0.5"; subIn.readOnly = true; }
    else { subIn.value = ""; subIn.style.opacity = "1"; subIn.readOnly = false; subIn.focus(); }
  };
  var subRow = el("div", { class: "cvt-row", style: { alignItems:"center" } });
  subRow.appendChild(subIn);
  subRow.appendChild(el("label", { style: { display:"inline-flex", alignItems:"center", gap:"2px", fontSize:"9px", color:"var(--civ-text-mute)", flexShrink:0 } }, autoCb, " Auto"));
  right.appendChild(subRow);

  // ---- Checkboxes row ----
  var checksRow = el("div", { style: { display:"flex", gap:"6px", flexWrap:"wrap", marginTop:"4px", fontSize:"9.5px" } });
  var overwriteLbl = el("label", { class: "check", style: { gap:"2px", margin:0 } }, el("input", { type: "checkbox" }), " Re-download");
  var fnameLbl = el("label", { style: { gap:"2px", margin:0, fontSize:"9.5px", display:"flex", alignItems:"center" } }, "Rename:",
    el("input", { type: "text", placeholder: "custom name", style: { width:"90px", marginLeft:"3px", fontSize:"9px", padding:"1px 3px" } }));
  var metaCb = el("input", { type: "checkbox" });
  var prevCb = el("input", { type: "checkbox" });
  metaCb.checked = S.settings.saveMeta;
  prevCb.checked = S.settings.savePrev;
  var metaLbl = el("label", { class: "check", style: { gap:"2px", margin:0 } }, metaCb, " Metadata");
  var prevLbl = el("label", { class: "check", style: { gap:"2px", margin:0 } }, prevCb, " Preview");
  checksRow.appendChild(overwriteLbl); checksRow.appendChild(fnameLbl); checksRow.appendChild(metaLbl); checksRow.appendChild(prevLbl);
  right.appendChild(checksRow);

  // ---- Buttons row ----
  var btnRow = el("div", { style: { display:"flex", gap:"4px", marginTop:"4px" } });
    var dlBtn = el("button", { class: "cvt-btn cvt-btn-xs", style: { flex:"1" } },
    el("span", { class: "emoji-btn" }, "\u2B07"), " Download");
  var metaOnlyBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", style: { flex:"1" } },
    el("span", { class: "emoji-btn" }, "\uD83D\uDCC4"), " Metadata");
  btnRow.appendChild(dlBtn); btnRow.appendChild(metaOnlyBtn);
  right.appendChild(btnRow);

  var statusLine = el("div", { style: { fontSize:"9.5px", color:"var(--civ-text-dim)", marginTop:"3px" } });
  right.appendChild(statusLine);

  // Whether this can actually be downloaded, and what would unblock it.
  var dlNotice = el("div", { class: "cvt-dl-notice", style: { display: "none" } });
  right.appendChild(dlNotice);
  function _showDlNotice(st) {
    var level = (st && st.level) || "green";
    dlNotice.style.display = level === "green" ? "none" : "";
    dlNotice.innerHTML = "";
    if (level === "green") return;
    var light = _dlLight(level);
    dlNotice.style.borderColor = light.color;
    dlNotice.style.background = "color-mix(in srgb, " + light.color + " 12%, transparent)";
    dlNotice.appendChild(el("span", { class: "cvt-dl-dot",
      style: { background: light.color, boxShadow: "0 0 6px " + light.color } }));
    dlNotice.appendChild(el("span", { style: { flex: "1" } },
      st.reason || light.label));
    if (level === "yellow") {
      var url = "https://" + (S.settings.domain || "civitai.com")
              + "/models/" + (model.id || "");
      dlNotice.appendChild(el("a", { href: url, target: "_blank", rel: "noopener",
        class: "cvt-dl-unlock" }, "Open on Civitai"));
    }
  }

  // ---- Files list ----
  right.appendChild(el("label", { style: { marginTop:"6px" } }, "Files"));
  var filesList = el("div", { class: "cvt-files-list" });
  right.appendChild(filesList);

  // ---- Description pane (collapsible) ----
  var desc = el("div", { class: "cvt-desc" });
  var descText = model.description || "";
    desc.innerHTML = descText ? _sanitizeHTML(descText) : "<i>(no description)</i>";
  right.appendChild(el("label", { style: { marginTop:"6px" } }, "About"));
  right.appendChild(desc);

  function _renderVersion(v) {
    curVersion = v;
    // Gallery
    gallery.innerHTML = "";
    var gFrag = document.createDocumentFragment();
    // Each showcase image is categorised on its own; images with no tier of
    // their own inherit the model's band (the compact API omits per-image levels).
    var gSel = parseBandSelection(S.civitai.nsfw);
    var imgs = (v.images || []).filter(function(im) {
      return bandMatchesSelection(bandIdOfImage(im, model), gSel);
    });
    imgs.forEach(function(im) {
      var imgBand = bandIdOfImage(im, model);
      var imgEl = el("img", {
        src: _imgUrl(im.url, "gallery"), loading: "lazy", decoding: "async",
        style: { cursor: "pointer" }
      });
      // blur ONLY the NSFW images (X / XXX by default) — hover reveals them
      applyBlur(imgEl, imgBand);
      imgEl.onclick = function(e) { e.stopPropagation(); openLightbox(im, model); };
      imgEl.title = imgBand + " — click to view full image + generation params";
      gFrag.appendChild(el("div", { class: "cvt-gal-item" }, imgEl, makeBandBadge(imgBand)));
    });
    gallery.appendChild(gFrag);

    // Enrich images with generation params (meta) — the compact /models response
    // omits meta, so pull it from the version-detail endpoint and match by URL.
    var needsMeta = (v.images || []).some(function(im) { return im && !im.meta; });
    if (needsMeta && v.id && !v._metaEnriched) {
      v._metaEnriched = true;
      _api("/civitai/model-version-detail?id=" + encodeURIComponent(v.id)).then(function(vd) {
        var metaByUrl = {};
        (vd && vd.images || []).forEach(function(vi) { if (vi && vi.url) metaByUrl[vi.url] = vi.meta || null; });
        (v.images || []).forEach(function(im) {
          if (im && !im.meta && metaByUrl[im.url]) im.meta = metaByUrl[im.url];
        });
      }).catch(function() { v._metaEnriched = false; });
    }

    // Files dropdown
    fSel.innerHTML = "";
    var vfiles = v.files || [];
    function _fillFilename() {
      var idx = parseInt(fSel.value || "0", 10);
      var f = vfiles[idx] || {};
      var fnameIn = fnameLbl.querySelector("input");
      // A naming template decides the name outright; otherwise keep whatever
      // the user typed and fall back to the file's own name.
      var path = _templateToPath(S.settings.nameTemplate || "",
                                 _nameContext(model, v, f));
      if (path) { if (fnameIn) fnameIn.value = path.filename; return; }
      if (fnameIn && !fnameIn.value.trim()) {
        fnameIn.value = f.name || "";
      }
    }
    vfiles.forEach(function(f, idx) {
      fSel.appendChild(el("option", { value: idx },
        (f.name || "") + " \u2014 " + (f.metadata && f.metadata.format || "?") + " " + (f.metadata && f.metadata.fp || "") + " " + (f.metadata && f.metadata.size || "") + " (" + _fmtBytes((f.sizeKB||0)*1024) + ")" + (f.primary ? " \u2605" : "")));
      if (f.primary) fSel.value = idx;
    });
    fSel.onchange = _fillFilename;
    _fillFilename();

    // Base model badge
    var baseModel = v.baseModel || model.baseModel || (v.metadata && v.metadata.baseModel) || "";

    // Files list with SHA256 + copy + base model
    filesList.innerHTML = "";
    vfiles.forEach(function(f) {
      var hashStr = (f.hashes && f.hashes.SHA256) || "";
      var hashShort = hashStr.slice(0, 8) || "\u2014";
      var fileRow = el("div", { class: "f" });
      fileRow.appendChild(el("span", {}, (f.name||"") + (f.primary ? " \u2605" : "")));
      var rightSpan = el("span", { style: { display:"inline-flex", alignItems:"center", gap:"4px" } });
      if (baseModel) rightSpan.appendChild(el("span", { class: "cvt-badge", style: { fontSize:"9px", padding:"1px 5px", textTransform:"none" } }, baseModel));
      rightSpan.appendChild(document.createTextNode(_fmtBytes((f.sizeKB||0)*1024)));
      rightSpan.appendChild(el("span", { style: { opacity:".4" } }, "|"));
      var hashEl = el("span", { style: { fontFamily:"monospace", fontSize:"9.5px", cursor:"pointer", borderBottom:"1px dotted rgba(255,255,255,.15)" }, title: "Click to copy SHA256" }, hashShort);
      hashEl.onclick = function(e) {
        e.stopPropagation();
        navigator.clipboard.writeText(hashStr).then(function() {
          _toast("SHA256 copied", "ok");
        }).catch(function() {});
      };
      rightSpan.appendChild(hashEl);
      fileRow.appendChild(rightSpan);
      filesList.appendChild(fileRow);
    });

    // Update subfolder auto-name from the file name (no extension)
    // The per-version verdict is the accurate one; the model-level one only
    // describes the newest version, so it is only used when that is on show.
    var newestId = ((model.modelVersions || [])[0] || {}).id;
    _showDlNotice(v.dl_status || (v.id === newestId ? model.dl_status : null));

    var primaryFile = vfiles.find(function(f) { return f.primary; }) || vfiles[0] || {};
    autoModelName = primaryFile.name ? _sanitizeModelName(primaryFile.name.replace(/\.[^.]+$/, ""), 80) : _sanitizeModelName(v.name || model.name || "", 50);
    if (autoCb.checked) {
      var tplPath = _templateToPath(S.settings.nameTemplate || "",
                                    _nameContext(model, v, primaryFile));
      subIn.value = tplPath ? tplPath.subfolder : autoModelName;
    }
  }

  vSel.onchange = function() {
    var found = null;
    for (var i = 0; i < versions.length; i++) {
      if (String(versions[i].id) === vSel.value) { found = versions[i]; break; }
    }
    if (found) _renderVersion(found);
  };

  // ---- Submit download ----
  function _submitDownload(metadataOnly) {
    var btn = metadataOnly ? metaOnlyBtn : dlBtn;
    btn.disabled = true;
    statusLine.textContent = metadataOnly ? "Fetching metadata\u2026" : "Starting download\u2026";
    var fIdx = parseInt(fSel.value || "0", 10);
    var fls = curVersion.files || [];
    var file = fls[fIdx] || {};
    var body = {
      model_version_id: curVersion.id,
      // The picked file's own URL (carries ?fileId=) so the chosen variant is
      // what downloads, not the version's primary file.
      url: file.downloadUrl || curVersion.downloadUrl || "",
      save_as: folderSel.value === "auto" ? _guessFolder(model.type) : folderSel.value,
      filename: fnameLbl.querySelector("input").value.trim(),
      overwrite: overwriteLbl.querySelector("input").checked,
      save_metadata: metaCb.checked,
      save_preview: prevCb.checked,
      metadata_only: metadataOnly,
      subfolder: subIn.value.trim(),
    };
    // A naming template is a decision the user made, so say so: the server
    // must not let Content-Disposition rename the file on the way in. Only
    // an unedited template name counts — a hand-typed name keeps today's
    // behaviour, where the remote file name can still correct the extension.
    var tplPath = _templateToPath(S.settings.nameTemplate || "",
                                  _nameContext(model, curVersion, file));
    if (tplPath && body.filename === tplPath.filename) body.name_template = true;
    _api("/civitai/download", { method:"POST", body:JSON.stringify(body) }).then(function(job) {
      statusLine.innerHTML = "";
      statusLine.appendChild(document.createTextNode((metadataOnly ? "Metadata job queued: " : "Queued: ")));
      statusLine.appendChild(el("b", {}, job.task_id || job.id));
      statusLine.appendChild(document.createTextNode(" \u2014 open "));
      var dlLink = el("a", { href: "#", style: { color:"var(--civ-accent-dim)", cursor:"pointer" } }, "Downloads");
      dlLink.onclick = function(e) {
        e.preventDefault();
        closeModal();   // the detail modal covers the panel, so get out of the way
        if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "downloads" }));
      };
      statusLine.appendChild(dlLink);
      statusLine.appendChild(document.createTextNode(" to monitor."));
      // Mini progress bar
      var miniBar = el("div", { style: { width:"100%", height:"3px", background:"rgba(255,255,255,.06)", borderRadius:"2px", marginTop:"4px", overflow:"hidden" } });
      var miniFill = el("div", { style: { width:"30%", height:"100%", background:"linear-gradient(90deg,rgba(255,255,255,.3),rgba(255,255,255,.6),rgba(255,255,255,.3))", backgroundSize:"200% 100%", borderRadius:"2px", animation:"cvt-bar 1.4s linear infinite" } });
      miniBar.appendChild(miniFill);
      statusLine.appendChild(miniBar);
      _toast(metadataOnly ? "Metadata queued" : "Queued: " + (job.filename || job.name || "download"), "ok");
      _ensureDlPolling();
    }).catch(function(e) {
      statusLine.innerHTML = "";
      statusLine.appendChild(el("span", { style: { color:"#fb8e8e" } }, "Error: " + e.message));
      _toast("Download error: " + e.message, "error");
    }).then(function() { btn.disabled = false; });
  }

  dlBtn.onclick = function() { _submitDownload(false); };
  metaOnlyBtn.onclick = function() {
    if (!metaCb.checked && !prevCb.checked) {
      statusLine.innerHTML = "";
      statusLine.appendChild(el("span", { style: { color:"#e88" } }, "Enable at least one of metadata sidecar / preview image."));
      return;
    }
    _submitDownload(true);
  };

  _renderVersion(curVersion);
}

// ── Local Model Detail Modal ────────────────────────────────────────
function openLocalDetail(m, grid, filterIn) {
  closeModal();
  var mid = ++_curDetailId;
  var bg = el("div", { class: "cvt-modal-bg" });
  var wrap = el("div", { class: "cvt-modal-wrap" });
  var closeBtn = el("button", { class: "close" }, "\u00D7");
  var modal = el("div", { class: "cvt-modal" });
  wrap.appendChild(closeBtn); wrap.appendChild(modal); bg.appendChild(wrap);
  S.modal = bg; document.body.appendChild(bg);

  var closer = function() { if (_curDetailId === mid) closeModal(); };
  closeBtn.onclick = closer;
  bg.onclick = function(e) { if (e.target === bg) closer(); };

  var left = el("div", { class: "left" });
  var right = el("div", { class: "right" });
  modal.appendChild(left); modal.appendChild(right);

  // Left: title + gallery (same layout as Browse modal)
  left.appendChild(el("h2", {}, m.name || ""));
  left.appendChild(el("div", { class: "sub" }, (m.type || "") + (m.base_model ? " \u00B7 " + m.base_model : "") + (m.size ? " \u00B7 " + m.size : "")));
  var gallery = el("div", { class: "gallery" });
  gallery.innerHTML = '<div class="cvt-spinner"></div>';
  left.appendChild(gallery);

  var localBand = bandIdOfModel(m);
  var isNsfw = isBlurred(localBand);


  // Fetch all previews from server
  if (m.path) {
    _api("/civitai/local-previews?path=" + encodeURIComponent(m.path)).then(function(r) {
      var imgs = r.images || [];
      if (!imgs.length && m.preview) {
        imgs = [{ url: _imgUrl("/civitai/local-preview?path=" + encodeURIComponent(m.preview), "gallery"), prompt: "", negativePrompt: "" }];
      }
      gallery.innerHTML = "";
      if (!imgs.length) {
        gallery.innerHTML = '<div style="grid-column:1/-1" class="cvt-empty">No preview images</div>';
        return;
      }
      var gFrag = document.createDocumentFragment();
      imgs.forEach(function(im) {
        var imgSrc = (typeof im === "object") ? im.url : im;
        var prompt = (typeof im === "object") ? (im.prompt || "") : "";
        var negPrompt = (typeof im === "object") ? (im.negativePrompt || "") : "";
        var meta = (typeof im === "object") ? im : {};
        var imgEl = el("img", {
          src: imgSrc, loading: "lazy", decoding: "async",
          style: { cursor: "pointer" }
        });
        // blur only if this local model's band is at/above the threshold
        applyBlur(imgEl, localBand);
        imgEl.onclick = function(e) {
          e.stopPropagation();
          // Adapt local image format to lightbox format (expects img.meta.prompt etc.)
          var lightboxImg = {
            url: imgSrc,
            width: meta.width || 0,
            height: meta.height || 0,
            meta: {
              prompt: prompt || "",
              negativePrompt: negPrompt || "",
              seed: meta.seed,
              sampler: meta.sampler,
              steps: meta.steps,
              cfgScale: meta.cfgScale || meta.cfg_scale,
              Model: meta.model || meta.Model
            }
          };
          openLightbox(lightboxImg, m);
        };
        imgEl.title = "Click to view full image + generation params";
        gFrag.appendChild(imgEl);
      });
      gallery.appendChild(gFrag);
    }).catch(function() {
      gallery.innerHTML = '<div class="cvt-empty">Failed to load previews</div>';
    });
  } else if (m.preview) {
    gallery.innerHTML = "";
    var imgEl = el("img", {
      src: _imgUrl("/civitai/local-preview?path=" + encodeURIComponent(m.preview), "gallery"),
      loading: "lazy", decoding: "async"
    });
    applyBlur(imgEl, localBand);
    gallery.appendChild(imgEl);
  } else {
    gallery.innerHTML = '<div style="grid-column:1/-1" class="cvt-empty">No preview images</div>';
  }

  // Right: details
  var rightContent = el("div", { style: { display:"flex", flexDirection:"column", gap:"6px" } });
  right.appendChild(rightContent);

  // Basic info
  rightContent.appendChild(el("label", {}, "Details"));
  var infoList = el("div", { style: { fontSize:"11px", color:"var(--civ-text-dim)", lineHeight:"1.6" } });
  infoList.appendChild(el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Type: "), m.type || "?"));
  infoList.appendChild(el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Size: "), m.size || "?"));
  if (m.base_model) infoList.appendChild(el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Base Model: "), m.base_model));
  infoList.appendChild(el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Location: "), (m.folder || m.type || "?") + "/"));
  if (m.creator) infoList.appendChild(el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Creator: "), m.creator));
  rightContent.appendChild(infoList);

  // Hash and Civitai lookup
  var civSection = el("div", { style: { marginTop:"6px" } });
  rightContent.appendChild(civSection);
  civSection.appendChild(el("label", {}, "Civitai Lookup"));
  var civStatus = el("div", { style: { fontSize:"10px", color:"var(--civ-text-dim)", padding:"6px 0" } }, "\u23F3 Looking up hash\u2026");
  civSection.appendChild(civStatus);

  // Direct link from metadata
  if (m.model_id) {
    var directLink = el("a", { href: "https://civitai.com/models/" + m.model_id, target: "_blank", style: { display:"inline-block", fontSize:"10px", color:"var(--civ-accent-dim)", marginBottom:"4px" } }, "\uD83C\uDF10 View on Civitai");
    civSection.insertBefore(directLink, civStatus);
  }

  if (m.hash) {
    _api("/civitai/lookup?hash=" + encodeURIComponent(m.hash)).then(function(r) {
      if (_curDetailId !== mid) return;
      if (r.kind === "version" && r.data) {
        var d = r.data;
        var modelData = d.model || {};
        var creator = modelData.creator || {};
        var creatorName = (typeof creator === "object") ? (creator.username || creator.name || "") : creator;
        civStatus.innerHTML = "";
        civStatus.appendChild(el("div", { style: { fontSize:"11px", lineHeight:"1.5" } },
          el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Model: "), modelData.name || d.name || ""),
          el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Creator: "), creatorName || "?"),
          el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Type: "), modelData.type || d.type || "?"),
          el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Base: "), d.baseModel || modelData.baseModel || "?"),
          el("div", {}, el("strong", { style: { color:"var(--civ-text-mute)" } }, "Version: "), d.name || "?")));
        var civBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", style: { marginTop:"6px" } }, "\uD83C\uDF10 View on Civitai");
        civBtn.onclick = function() { window.open("https://civitai.com/models/" + (modelData.id || ""), "_blank"); };
        civStatus.appendChild(civBtn);

        // Gallery of all Civitai images with prompts
        if (d.images && d.images.length) {
          var galLabel = el("label", { style: { marginTop:"8px", display:"block" } }, "Civitai Gallery");
          rightContent.appendChild(galLabel);
          var civGal = el("div", { style: { display:"flex", gap:"6px", overflowX:"auto", paddingBottom:"4px", maxWidth:"100%" } });
          d.images.forEach(function(im) {
            var imgSrc = (typeof im === "object") ? im.url : im;
            var cMeta = (typeof im === "object") ? (im.meta || {}) : {};
            var prompt = cMeta.prompt || "";
            var negPrompt = cMeta.negativePrompt || "";
            var cThumb = el("img", {
              src: _imgUrl(imgSrc, "card"), loading:"lazy", decoding:"async",
              style: { height:"80px", borderRadius:"var(--civ-radius-sm)", cursor:"pointer", flexShrink:0, objectFit:"cover" },
              title: prompt ? prompt.slice(0, 120) : ""
            });
            cThumb.onclick = function(e) {
              e.stopPropagation();
              var lightboxImg = { url: imgSrc, meta: cMeta, width: im.width || 0, height: im.height || 0 };
              openLightbox(lightboxImg, { name: m.name, creator: { username: creatorName } });
            };
            civGal.appendChild(cThumb);
          });
          rightContent.appendChild(civGal);

          // Show model-level description if available
          var fullDesc = modelData.description || d.description || "";
          if (fullDesc && fullDesc !== m.description) {
            rightContent.appendChild(el("label", { style: { marginTop:"6px" } }, "About"));
            var descEl = el("div", { class: "cvt-desc" });
            descEl.innerHTML = _sanitizeHTML(fullDesc);
            rightContent.appendChild(descEl);
          }
        }
      } else {
        civStatus.textContent = "\u26A0 Not found on Civitai";
      }
    }).catch(function(e) {
      if (_curDetailId !== mid) return;
      civStatus.textContent = "\u26A0 Lookup failed: " + (e.message || "error");
    });
  } else {
    civStatus.textContent = "\u26A0 No hash available \u2014 use Refresh to scan files";
  }

  // Tags
  if (m.tags && m.tags.length) {
    rightContent.appendChild(el("label", { style: { marginTop:"6px" } }, "Tags"));
    var tagsContainer = el("div", { class: "cvt-local-tags" });
    m.tags.slice(0, 8).forEach(function(tag) {
      tagsContainer.appendChild(el("span", { class: "cvt-tag" }, "#" + tag));
    });
    rightContent.appendChild(tagsContainer);
  }

  // Description from metadata
  if (m.description) {
    rightContent.appendChild(el("label", { style: { marginTop:"6px" } }, "About"));
    var desc = el("div", { class: "cvt-desc" });
    desc.innerHTML = _sanitizeHTML(m.description) || m.description;
    rightContent.appendChild(desc);
  }

  // Actions
  var actions = el("div", { style: { display:"flex", gap:"6px", marginTop:"8px", flexWrap:"wrap" } });
  var cpBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", style: { flex:"1" } }, "\uD83D\uDCCB Copy path");
  cpBtn.onclick = function() {
    navigator.clipboard.writeText(m.path || "").then(function() { _toast("Copied!"); }).catch(function() {});
  };
  actions.appendChild(cpBtn);

  var delBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", style: { flex:"1" } }, "\u2715 Delete");
  delBtn.onclick = function() {
    if (!confirm("Delete \"" + (m.name || "") + "\"?")) return;
    _api("/civitai/delete-model", { method:"POST", body:JSON.stringify({path:m.path}) }).then(function() {
      _toast("Deleted: " + m.name, "ok");
      S.local.models = S.local.models.filter(function(x) { return x.path !== m.path; });
      closer();
      if (grid) _renderLocalGrid(grid, filterIn);
    }).catch(function(e) { _toast("Delete failed: " + e.message, "error"); });
  };
  actions.appendChild(delBtn);
  rightContent.appendChild(actions);
}

function _sanitizeHTML(html) {
  if (!html) return "";
  var doc = new DOMParser().parseFromString(String(html), "text/html");
  // Strip dangerous elements outright
  doc.querySelectorAll("script,style,iframe,object,embed,link,meta,form,input,button").forEach(function(n) { n.remove(); });
  // Strip event handlers and javascript: URLs; force links to open safely
  doc.querySelectorAll("*").forEach(function(n) {
    for (var i = n.attributes.length - 1; i >= 0; i--) {
      var attr = n.attributes[i];
      var name = attr.name.toLowerCase();
      var val = (attr.value || "").trim();
      if (name.indexOf("on") === 0) { n.removeAttribute(attr.name); continue; }
      if ((name === "href" || name === "src" || name === "xlink:href") && /^\s*javascript:/i.test(val)) {
        n.removeAttribute(attr.name);
      }
    }
    if (n.tagName === "A") {
      n.setAttribute("target", "_blank");
      n.setAttribute("rel", "noopener noreferrer");
    }
  });
  return doc.body.innerHTML;
}

function _sanitizeModelName(name, maxLen) {
  maxLen = maxLen || 50;
  return (name || "").replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").substring(0, maxLen);
}

function _guessFolder(type) {
  return ({
    Checkpoint: "checkpoints", LORA: "loras", LoCon: "loras", DoRA: "loras",
    VAE: "vae", Controlnet: "controlnet",
    TextualInversion: "embeddings", Hypernetwork: "hypernetworks",
    Upscaler: "upscale_models", MotionModule: "animatediff_models",
  })[type] || "other";
}

// ── Lightbox ────────────────────────────────────────────────────────
function openLightbox(img, model) {
  closeLightbox();
  var bg = el("div", { class: "cvt-lightbox-bg" });
  var content = el("div", { style: { display:"flex", gap:"20px", alignItems:"flex-start", maxWidth:"96vw", maxHeight:"90vh" } });

  // Left: image
  var imgWrap = el("div", { style: { flex:"0 1 auto", maxHeight:"90vh", display:"flex", flexDirection:"column", alignItems:"center", gap:"8px" } });
  // Progressive load. The card-sized version of this image is almost always
  // already in the browser cache, so it paints instantly as a stand-in while
  // the lightbox size downloads. Full resolution is opt-in: on Civitai the
  // untouched original is ~840 KB (several MB for PNG screenshots) and the
  // quality parameter is ignored on it entirely.
  var fullUrl = _fullUrl(img.url);
  var viewUrl = _imgUrl(img.url, "lightbox");
  var lqipUrl = _imgUrl(img.url, "card");
  var mainImg = el("img", {
    src: viewUrl,
    decoding: "async",
    style: { maxWidth:"70vw", maxHeight:"82vh", minWidth:"200px", minHeight:"140px",
             objectFit:"contain", borderRadius:"var(--civ-radius)",
             boxShadow:"0 20px 60px rgba(0,0,0,.70)", transition:"transform .25s var(--civ-spring)",
             backgroundSize:"contain", backgroundPosition:"center", backgroundRepeat:"no-repeat" }
  });
  if (img.width && img.height) mainImg.style.aspectRatio = img.width + "/" + img.height;
  if (lqipUrl && lqipUrl !== viewUrl) {
    // Same geometry as object-fit:contain, so nothing jumps when it is replaced.
    mainImg.style.backgroundImage = 'url("' + lqipUrl.replace(/"/g, "%22") + '")';
    var _dropLqip = function() { mainImg.style.backgroundImage = ""; };
    mainImg.addEventListener("load", _dropLqip);
    mainImg.addEventListener("error", _dropLqip);
  }
  imgWrap.appendChild(mainImg);

  // NSFW bands stay blurred in the lightbox until explicitly revealed
  var lbBand = bandIdOfImage(img, model);
  if (isBlurred(lbBand)) {
    mainImg.classList.add("cvt-blur-lock");
    var revealBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs" }, "\uD83D\uDC41 Reveal image");
    revealBtn.onclick = function(e) {
      e.stopPropagation();
      var hidden = mainImg.classList.toggle("cvt-blur-lock");
      revealBtn.textContent = hidden ? "\uD83D\uDC41 Reveal image" : "\uD83D\uDE48 Hide image";
    };
    imgWrap.appendChild(el("div", { style: { display:"flex", alignItems:"center", gap:"6px" } },
      makeBandBadge(lbBand, { showLabel: true }), revealBtn));
  }

  // Full resolution costs what the rest of the lightbox costs several times
  // over, so it is only fetched when asked for - and the payload is shown so
  // the trade-off is visible.
  var lbTools = el("div", { style: { display:"flex", alignItems:"center", justifyContent:"center", gap:"8px", flexWrap:"wrap", marginTop:"2px" } });
  var lbSize = el("span", { style: { fontSize:"9.5px", color:"var(--civ-text-mute)" } });
  var fullBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs" }, "\uD83D\uDD0D Full resolution");
  fullBtn.onclick = function(e) {
    e.stopPropagation();
    if (fullBtn.disabled) return;
    var was = fullBtn.textContent;
    fullBtn.disabled = true;
    fullBtn.textContent = "\u23F3 Loading\u2026";
    var probe = new Image();
    probe.onload = function() {
      mainImg.src = fullUrl;
      mainImg.style.backgroundImage = "";
      fullBtn.textContent = "\u2713 Full resolution";
    };
    probe.onerror = function() {
      fullBtn.disabled = false;
      fullBtn.textContent = was;
      _toast("Could not load the full-resolution image", "error");
    };
    probe.src = fullUrl;
    try {
      fetch(fullUrl).then(function(r) { return r.blob(); }).then(function(b) {
        lbSize.textContent = _fmtBytes(b.size);
      }).catch(function() {});
    } catch (err) {}
  };
  lbTools.appendChild(fullBtn);
  lbTools.appendChild(el("a", { href: fullUrl, target: "_blank", rel: "noopener",
    style: { fontSize:"10px", color:"var(--civ-accent-dim)" } }, "\u2197 Open original"));
  lbTools.appendChild(lbSize);
  imgWrap.appendChild(lbTools);

  // Right: generation parameters panel
  var meta = img.meta || {};
  var panel = el("div", { class: "cvt-gen-panel" });

  // Image info
  panel.appendChild(el("div", { class: "cvt-gen-heading" }, "\uD83D\uDDBC\uFE0F  Info"));
  panel.appendChild(el("div", { class: "cvt-gen-row" },
    el("span", { class: "cvt-gen-label" }, "Dimensions"),
    el("span", {}, img.width && img.height ? img.width + " \u00D7 " + img.height : "\u2014")));
  panel.appendChild(el("div", { class: "cvt-gen-row" },
    el("span", { class: "cvt-gen-label" }, "Content band"),
    makeBandBadge(bandIdOfImage(img, model))));

  if (meta && Object.keys(meta).length) {
    // Positive prompt
    if (meta.prompt) {
      var promptBox = el("div", { class: "cvt-prompt-box" });
      promptBox.appendChild(el("div", { class: "cvt-gen-label" }, "\u2728 Prompt"));
      promptBox.appendChild(el("div", { class: "cvt-prompt-text" }, meta.prompt));
      var cpBtn = el("button", { class: "cvt-btn ghost cvt-copy-btn" }, "\uD83D\uDCCB Copy");
      cpBtn.onclick = function(e) { e.stopPropagation(); navigator.clipboard.writeText(meta.prompt).then(function() { _toast("Positive prompt copied!", "ok"); }); };
      promptBox.appendChild(cpBtn);
      panel.appendChild(promptBox);
    }

    // Negative prompt
    if (meta.negativePrompt) {
      var negBox = el("div", { class: "cvt-prompt-box" });
      negBox.appendChild(el("div", { class: "cvt-gen-label" }, "\uD83D\uDEAB Negative"));
      negBox.appendChild(el("div", { class: "cvt-prompt-text" }, meta.negativePrompt));
      var negCp = el("button", { class: "cvt-btn ghost cvt-copy-btn" }, "\uD83D\uDCCB Copy");
      negCp.onclick = function(e) { e.stopPropagation(); navigator.clipboard.writeText(meta.negativePrompt).then(function() { _toast("Negative prompt copied!", "ok"); }); };
      negBox.appendChild(negCp);
      panel.appendChild(negBox);
    }

    // Generation parameters grid
    panel.appendChild(el("div", { class: "cvt-gen-heading", style: { marginTop:"12px" } }, "\u2699\uFE0F  Params"));
    var params = [
      ["Model", meta.Model || meta.model || "\u2014"],
      ["Sampler", meta.sampler || meta.Sampler || "\u2014"],
      ["Seed", meta.seed != null ? String(meta.seed) : "\u2014"],
      ["CFG", meta.cfgScale != null ? String(meta.cfgScale) : "\u2014"],
      ["Steps", meta.steps != null ? String(meta.steps) : "\u2014"],
      ["Batch", meta.batchSize != null ? String(meta.batchSize) : "\u2014"],
      ["Clip Skip", meta.clipSkip != null ? String(meta.clipSkip) : "\u2014"],
      ["Hires", meta.hiresUpscaler || meta["Hires upscaler"] || "\u2014"],
      ["Denoise", meta.denoisingStrength != null ? String(meta.denoisingStrength) : "\u2014"],
      ["VAE", meta.vae || meta.VAE || "\u2014"],
    ];
    var paramGrid = el("div", { class: "cvt-gen-param-grid" });
    params.forEach(function(p) {
      paramGrid.appendChild(el("div", { class: "cvt-gen-param-row" },
        el("span", { class: "cvt-gen-label" }, p[0]),
        el("span", { class: "cvt-gen-value" }, p[1])));
    });
    panel.appendChild(paramGrid);

    // "Use this prompt" button
    if (meta.prompt) {
      var useBtn = el("button", { class: "cvt-btn", style: { marginTop:"14px", width:"100%" } }, "\u26A1 Use in workflow");
      useBtn.onclick = function(e) {
        e.stopPropagation();
        _api("/civitai/prompt-fetcher", {
          method: "POST",
          body: JSON.stringify({ positive: meta.prompt || "", negative: meta.negativePrompt || "" })
        }).then(function() {
          _toast("\u26A1 Prompts sent to Prompt Fetcher node! Run your workflow to use them.", "ok");
        }).catch(function(err) {
          _toast("Failed: " + err.message, "error");
        });
      };
      panel.appendChild(useBtn);
    }
  } else {
    panel.appendChild(el("div", { style: { color:"var(--civ-text-mute)", fontSize:"11px", marginTop:"8px" } }, "No generation parameters available for this image."));
  }

  content.appendChild(imgWrap);
  content.appendChild(panel);
  bg.appendChild(content);
  S.lightbox = bg;
  document.body.style.overflow = "hidden";
  document.body.appendChild(bg);

  // Close with fade animation
  function _closeLB() {
    bg.style.opacity = "0";
    setTimeout(function() { if (bg.parentNode) bg.remove(); document.body.style.overflow = ""; }, 200);
  }
  bg.onclick = function(e) { if (e.target === bg) _closeLB(); };
  // Override closeLightbox to use fade
  S._closeLB = _closeLB;
}

function _startDl(url, name, subfolder) {
  _api("/civitai/download", { method: "POST", body: JSON.stringify({ url: url, filename: name, subfolder: subfolder || "" }) })
    .then(function() { _toast("Queued: " + name); })
    .catch(function(e) { _toast("Download failed: " + e.message, "error"); });
}

// ── 2. HUGGING FACE ─────────────────────────────────────────────────
function _hfCard(m) {

        var rep = m.modelId || m.id || "";
        var ini = rep.split("/").filter(Boolean).map(function(s) { return s[0]; }).join("").toUpperCase().slice(0, 2) || "HF";
        var totalSize = 0;
        if (m.siblings && m.siblings.length) {
          m.siblings.forEach(function(s) {
            if (s.size && /\.(safetensors|ckpt|pt|bin|pth|gguf)$/i.test(s.rfilename || "")) totalSize += s.size;
          });
        }
        var card = el("div", { class: "cvt-card" });
        var thumbWrap = el("div", { class: "cvt-thumb-wrap" });
        thumbWrap.appendChild(el("div", { class: "thumb cvt-hf-thumb",
          style: { display:"flex", alignItems:"center", justifyContent:"center" } }, ini));
        thumbWrap.appendChild(el("span", { class: "cvt-type-badge" }, m.pipeline_tag || "Model"));
        card.appendChild(thumbWrap);
        var metaBits = [];
        metaBits.push(el("span", {}, _fmtNum(m.downloads || 0) + " downloads"));
        metaBits.push(el("span", {}, _fmtNum(m.likes || 0) + " likes"));
        if (totalSize) metaBits.push(el("span", {}, _fmtBytes(totalSize)));
        card.appendChild(el("div", { class: "body" },
          el("div", { class: "title" }, rep),
          el("div", { class: "meta cvt-hf-meta" }, metaBits)));
        var actions = el("div", { class: "cvt-card-actions" });
        var bookmarkBtn = el("button", { class: "cvt-card-act cvt-act-bm", type: "button",
          title: "Bookmark this model", "aria-label": "Bookmark " + rep });
        var _hfBmIc = svgIcon("bookmark", 16);
        if (_hfBmIc) bookmarkBtn.appendChild(_hfBmIc); else bookmarkBtn.textContent = "\u2605";
        bookmarkBtn.onclick = function(e) {
          e.stopPropagation();
          var payload = {
            name: rep || "", model_version_id: 0, model_id: 0,
            filename: (rep || "").replace(/[^a-zA-Z0-9_-]/g,"_") + ".safetensors",
            source: "hf", repo_id: rep || "", repo_type: "model"
          };
          _api("/civitai/bookmarks", { method:"POST", body:JSON.stringify(payload) }).then(function(r) {
            if (r.success) _toast("Bookmarked: " + (rep || ""), "ok");
            else _toast((r.message || "Already bookmarked"), "ok");
          }).catch(function(err) { _toast("Bookmark failed: " + err.message, "error"); });
        };
        actions.appendChild(bookmarkBtn);
        card.appendChild(actions);
    card.onclick = function() { _hfDetail(rep); };
    return card;
}

function renderHF(pane) {
  pane.innerHTML = "";   // idempotent — a re-render must never stack a second copy
  var sb = el("div", { class: "cvt-searchbar" });

  // ---- Manual entry row (repo URL / ID) ----
  var directIn = el("input", { class: "cvt-lookup-input cvt-lookup-hf", type: "text",
    placeholder: "Paste a Hugging Face URL or user/repo\u2026", autocomplete: "off",
    "aria-label": "Hugging Face repo URL or user/repo" });
  var directBtn = el("button", { class: "cvt-lookup-btn", type: "button",
    title: "Look up this repo", "aria-label": "Look up this Hugging Face repo" });
  var _hfIc = svgIcon("direct-search", 18);
  if (_hfIc) directBtn.appendChild(_hfIc); else directBtn.textContent = "\uD83C\uDFAF";
  directBtn.appendChild(el("span", {}, "Look up"));
  var directRow = el("div", { class: "cvt-row cvt-lookup-row" });
  directRow.appendChild(directIn); directRow.appendChild(directBtn);
  sb.appendChild(directRow);

  directBtn.onclick = function() { _lookupHF(directIn.value, directIn); };
  directIn.onkeydown = function(e) { if (e.key === "Enter") directBtn.click(); };

  // ---- Search ----
  var row1 = el("div", { class: "cvt-row cvt-search-row" });
  var qIn = el("input", { type: "text", placeholder: "Search Hugging Face models", id: "cvt-hf-q",
    "aria-label": "Search Hugging Face models" });
  var sortSel = el("select", { id: "cvt-hf-sort", class: "cvt-select-sm", title: "Sort by",
    "aria-label": "Sort results by" });
  var HF_SORT_LABELS = { downloads: "Downloads", likes: "Likes", trending_score: "Trending",
    createdAt: "Newest", lastModified: "Recently Updated" };
  HF_SORTS.forEach(function(s) { sortSel.appendChild(el("option", { value: s }, HF_SORT_LABELS[s] || s)); });
  sortSel.value = S.hf.sort || "downloads";
  row1.appendChild(qIn); row1.appendChild(sortSel); sb.appendChild(row1);

  var row2 = el("div", { class: "cvt-row cvt-filter-controls cvt-hf-filters" });
  var ptSel = el("select", { id: "cvt-hf-pt", class: "cvt-select-sm", title: "Pipeline",
    "aria-label": "Pipeline" });
  HF_PIPELINES.forEach(function(p) { ptSel.appendChild(el("option", { value: p }, p || "Any pipeline")); });
  var libSel = el("select", { id: "cvt-hf-lib", class: "cvt-select-sm", title: "Library",
    "aria-label": "Library" });
  HF_LIBRARIES.forEach(function(l) { libSel.appendChild(el("option", { value: l }, l || "Any library")); });
  var authorIn = el("input", { type: "text", placeholder: "Author\u2026", autocomplete: "off",
    "aria-label": "Filter by author" });
  var goBtn = el("button", { class: "cvt-search-btn cvt-search-btn-hf", type: "button" });
  var _hfGoIc = svgIcon("search", 20);
  if (_hfGoIc) goBtn.appendChild(_hfGoIc);
  goBtn.appendChild(el("span", {}, "Search"));
  row2.appendChild(ptSel); row2.appendChild(libSel); row2.appendChild(authorIn); row2.appendChild(goBtn);
  sb.appendChild(row2);
  pane.appendChild(sb);

  var grid = el("div", { class: "cvt-grid", id: "cvt-hf-grid" });
  var empty = el("div", { class: "cvt-empty cvt-empty-hero" });
  function _setHFEmpty(kind, detail) {
    empty.innerHTML = "";
    if (kind === "error") {
      empty.appendChild(el("div", { class: "cvt-empty-title" }, "Could not load Hugging Face results"));
      empty.appendChild(el("div", { class: "cvt-empty-text" }, detail || "Try again in a moment."));
      var retryBtn = el("button", { class: "cvt-empty-cta", type: "button" }, "Try again");
      retryBtn.onclick = function() { _runHFSearch(); };
      empty.appendChild(el("div", { class: "cvt-empty-actions" }, retryBtn));
      return;
    }
    if (kind === "no-results") {
      empty.appendChild(el("div", { class: "cvt-empty-title" }, "No Hugging Face models match"));
      empty.appendChild(el("div", { class: "cvt-empty-text" },
        "Try a different query, or clear the author and filters."));
      var againBtn = el("button", { class: "cvt-empty-cta", type: "button" }, "Show popular models");
      againBtn.onclick = function() {
        qIn.value = ""; authorIn.value = "";
        ptSel.value = ""; libSel.value = "";
        _srch();
      };
      empty.appendChild(el("div", { class: "cvt-empty-actions" }, againBtn));
      return;
    }
    empty.appendChild(el("div", { class: "cvt-empty-title" }, "Find models on Hugging Face"));
    empty.appendChild(el("div", { class: "cvt-empty-text" },
      "Search by name, or press Search to see the most downloaded models."));
    var startBtn = el("button", { class: "cvt-empty-cta", type: "button" }, "Show popular models");
    startBtn.onclick = function() { _srch(); };
    empty.appendChild(el("div", { class: "cvt-empty-actions" }, startBtn));
  }
  _setHFEmpty("initial");
  empty.style.display = "";
  pane.appendChild(grid);
  pane.appendChild(empty);

  var hfMeta = el("div", { class: "cvt-results-meta", "aria-live": "polite" });
  var pager = el("div", { class: "cvt-pager cvt-pager-bottom" });
  var prevBtn = el("button", { class: "cvt-pagebtn", type: "button",
    title: "Previous page", "aria-label": "Previous page" });
  var _hPrev = svgIcon("chevron-left", 18); if (_hPrev) prevBtn.appendChild(_hPrev);
  prevBtn.appendChild(el("span", {}, "Prev"));
  var pageInfo = el("span", { class: "cvt-pagenum" }, "1");
  var nextBtn = el("button", { class: "cvt-pagebtn", type: "button",
    title: "Next page", "aria-label": "Next page" });
  nextBtn.appendChild(el("span", {}, "Next"));
  var _hNext = svgIcon("chevron-right", 18); if (_hNext) nextBtn.appendChild(_hNext);
  pager.appendChild(prevBtn); pager.appendChild(pageInfo); pager.appendChild(nextBtn);
  // Above the results, as in the mockup: Prev / page / Next, then the grid.
  pane.insertBefore(hfMeta, grid);
  pane.insertBefore(pager, hfMeta);
  prevBtn.onclick = function() { _goHFPage(-1); };
  nextBtn.onclick = function() { _goHFPage(1); };
  _updateHFPager();

  function _scrollHFTop() {
    var box = (pane.scrollHeight > pane.clientHeight) ? pane : (pane.parentElement || pane);
    if (box && box.scrollTop != null) box.scrollTop = 0;
  }

  goBtn.onclick = _srch;
  qIn.onkeydown = function(e) { if (e.key === "Enter") _srch(); };

  var HF_PAGE = 30;
  var _hfLoading = false;

  function _updateHFPager() {
    var page = S.hf.page || 1;
    var count = S.hf.items.length;
    var bits = ["Page " + page];
    if (count) bits.push(count + (count === 1 ? " repo" : " repos"));
    else bits.push("no results");
    if (S.hf.done && count) bits.push("end of results");
    var detail = bits.join(" \u00B7 ");
    pageInfo.textContent = String(page);
    pageInfo.title = detail;
    pageInfo.setAttribute("aria-label", detail);
    pageInfo.style.visibility = count ? "" : "hidden";
    prevBtn.disabled = page <= 1;
    nextBtn.disabled = S.hf.done;
    // Paging controls only when there is more than one page to move between.
    var showPager = count > 0 && (page > 1 || !S.hf.done);
    pager.style.display = showPager ? "" : "none";
    hfMeta.textContent = count ? detail : "";
    hfMeta.style.display = count ? "" : "none";
  }

  // Discrete pages: a page replaces the grid and jumps back to the top.
  function _goHFPage(delta) {
    if (_hfLoading) return;
    var next = (S.hf.page || 1) + delta;
    if (next < 1) return;
    if (delta > 0 && S.hf.done) return;
    S.hf.page = next;
    _runHFSearch();
    _scrollHFTop();
  }

  function _runHFSearch() {
    if (_hfLoading) return;
    _hfLoading = true;
    grid.innerHTML = '<div class="cvt-spinner"></div>';
    empty.style.display = "none";
    var params = new URLSearchParams({
      query: S.hf.query, sort: S.hf.sort,
      limit: String(HF_PAGE), skip: String(((S.hf.page || 1) - 1) * HF_PAGE),
    });
    if (S.hf.pipeline_tag) params.set("pipeline_tag", S.hf.pipeline_tag);
    if (S.hf.library) params.set("library", S.hf.library);
    if (S.hf.author) params.set("author", S.hf.author);
    _api("/civitai/hf-search?" + params.toString()).then(function(d) {
      var items = d.items || [];
      S.hf.items = items;
      S.hf.done = !d.hasMore || !items.length;
      grid.innerHTML = "";
      if (!items.length) {
        grid.innerHTML = "";
        _setHFEmpty("no-results");
        empty.style.display = "";
      } else {
        empty.style.display = "none";
        var frag = document.createDocumentFragment();
        items.forEach(function(m) { frag.appendChild(_hfCard(m)); });
        grid.appendChild(frag);
      }
      _updateHFPager();
    }).catch(function(e) {
      grid.innerHTML = "";
      _setHFEmpty("error", e.message);
      empty.style.display = "";
      _updateHFPager();
    }).then(function() { _hfLoading = false; });
  }

  function _srch() {
    S.hf.query = qIn.value;
    S.hf.sort = sortSel.value;
    S.hf.pipeline_tag = ptSel.value;
    S.hf.library = libSel.value;
    S.hf.author = authorIn.value;
    S.hf.page = 1;
    _cache.clear();
    _runHFSearch();
  }
}

function _lookupHF(raw, fieldEl) {
  var v = (raw || "").trim();
  if (!v) { _toast("Enter a repo in format: user/repo or paste a HuggingFace URL", "error"); return; }
  // Parse full HF URLs incl. datasets/spaces: https://huggingface.co/datasets/user/repo/tree/main
  var m = v.match(/huggingface\.co\/(.+)$/);
  if (m) v = m[1];
  v = v.replace(/^\/+/, "");
  var repoType = "model";
  var tm = v.match(/^(datasets|spaces|models)\/(.+)$/);
  if (tm) {
    repoType = { datasets: "dataset", spaces: "space", models: "model" }[tm[1]];
    v = tm[2];
  }
  // Strip trailing /tree/main or other path parts
  v = v.replace(/\/(tree|blob|resolve|blame|commits|discussions|files)\/.*$/, "");
  v = v.replace(/\/+$/, "");
  var vp = v.split("/").filter(Boolean);
  if (vp.length >= 2) v = vp[0] + "/" + vp[1];
  if (v.indexOf("/") < 0) { _toast("Enter a repo in format: user/repo", "error"); return; }
  if (fieldEl) fieldEl.disabled = true;
  _api("/civitai/hf-lookup?repo=" + encodeURIComponent(v)).then(function(data) {
    if (data && data.id) {
      _hfDetail(data.id, data.repo_type || repoType);
    } else {
      _toast("Repo not found", "error");
    }
  }).catch(function(e) { _toast("Lookup failed: " + e.message, "error"); })
  .then(function() { if (fieldEl) fieldEl.disabled = false; });
}

function _hfDetail(repoIdOrData, repoType) {
  var repoId = typeof repoIdOrData === "string" ? repoIdOrData : (repoIdOrData.id || "");
  repoType = repoType || (typeof repoIdOrData === "object" && repoIdOrData.repo_type) || "model";
  if (!repoId || repoId.indexOf("/") < 0) { _toast("Invalid repo ID", "error"); return; }
  var bg = el("div", { class: "cvt-modal-bg" });
  var wrap = el("div", { class: "cvt-modal-wrap" });
  var closeBtn = el("button", { class: "close" }, "\u00D7");
  var modal = el("div", { class: "cvt-modal" });
  wrap.appendChild(closeBtn); wrap.appendChild(modal); bg.appendChild(wrap);
  document.body.appendChild(bg);
  closeBtn.onclick = function() { bg.remove(); };
  bg.onclick = function(e) { if (e.target === bg) bg.remove(); };

  var left = el("div", { class: "left" });
  var right = el("div", { class: "right" });
  modal.appendChild(left); modal.appendChild(right);
  left.appendChild(el("h2", { style: { color:"#ff8c42" } }, repoId));
  var bookmarkBtnDetail = el("button", { class: "cvt-bookmark-btn", title: "Bookmark this model", style: { marginTop:"6px", background:"rgba(0,0,0,.5)", border:"1px solid #ff8c42", borderRadius:"4px", padding:"4px 8px", color:"#ff8c42", fontSize:"12px", cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"4px" } }, el("img", { src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAACXBIWXMAAAsTAAALEwEAmpwYAAABpUlEQVR4nO2ZvUoDQRSFv2ASBQmCjYUPIIiFYAKiYmmbN7DxAXwFX0GxshTUNIqIYGdnaSGijdj405kuKmKSkZUJjIOZrLszGyT3gwv7c+ecOcvMFrsgCMJAsgTUgGegCaiE1QSegANgMYuJ54HtFBPuVVvaIxghJ6+MEMGWjWl0DMwBxRSaRaAMnBi6bWCBANQMk8jQN0eG/l4A/e8N2zGInrxvyob+YwD9H2+bNMumG0Xr7eQdc/2HQoX0kAAxUBLAgQSIgZIADiRADJQEcCABYqAkgAMJEAMlARxIgBgoCeBRfAW40RUd/5sABWADaFnfejaBYU8eiYgjPgVcWr1mXQMzKT0S00t8DWhYfae6zGsN3ZvEIxXdxMeAfev+O7AO5HTPKvBq9RwC4/0OMA/cW/dugdlfxk8DV1bvA7DcjwB5vVHtfwO7wKhDY0Rv5rYxpqWvFbIMcGGdvwDVP2hV9Rjl0AwawKxzYDKB3gRw5tD1jm3wqZfRUArNnN7sH1kEeDPE74CKR+2K1uzoR17eiZ52HdgBSgH0S1q7rr0EQRgEvgCZsWa8d9MqpQAAAABJRU5ErkJggg==", style: { width:"14px", height:"14px", display:"block" } }), " Bookmark");
  bookmarkBtnDetail.onclick = function(e) {
    e.stopPropagation();
    var payload = {
      name: repoId || "", model_version_id: 0, model_id: 0,
      filename: (repoId || "").replace(/[^a-zA-Z0-9_-]/g,"_") + ".safetensors",
      source: "hf", repo_id: repoId || "", repo_type: repoType || "model"
    };
    _api("/civitai/bookmarks", { method:"POST", body:JSON.stringify(payload) }).then(function(r) {
      if (r.success) _toast("Bookmarked: " + (repoId || ""), "ok");
      else _toast((r.message || "Already bookmarked"), "ok");
    }).catch(function(err) { _toast("Bookmark failed: " + err.message, "error"); });
  };
  left.appendChild(bookmarkBtnDetail);
  left.appendChild(el("div", { class: "sub" }, "Loading\u2026"));

  _api("/civitai/hf-files?repo_id=" + encodeURIComponent(repoId) + "&repo_type=" + encodeURIComponent(repoType)).then(function(info) {
    var files = Array.isArray(info) ? info : info.siblings || [];
    var data = info.data || info;
    var pt = data.pipeline_tag || data.library_name || "?";
    left.querySelector(".sub").innerHTML = "";
    left.querySelector(".sub").textContent = "task: " + pt + " \u00B7 \u2B07 " + _fmtNum(data.downloads || 0) + " \u00B7 \u2764 " + _fmtNum(data.likes || 0);

    // Revision input
    right.appendChild(el("label", {}, "Branch / commit"));
    var revIn = el("input", { type: "text", value: "main", style: { marginTop:"4px" } });
    right.appendChild(revIn);

    // Weights filter
    right.appendChild(el("label", {}, "Files"));
    var filterRow = el("div", { class: "cvt-row", style: { marginTop:"4px" } });
    var onlyWeights = el("input", { type: "checkbox", checked: true });
    filterRow.appendChild(el("label", { style: { display:"flex", alignItems:"center", gap:"4px", fontSize:"11px" } }, onlyWeights, " weights only"));
    right.appendChild(filterRow);

    // File list as select
    var fileSel = el("select", { size: "12", style: { width:"100%", marginTop:"4px", padding:"4px", minHeight:"180px" } });
    right.appendChild(fileSel);

    function fillFiles() {
      var sibs = files.slice();
      sibs.sort(function(a, b) { return (a.rfilename || "").localeCompare(b.rfilename || ""); });
      fileSel.innerHTML = "";
      for (var i = 0; i < sibs.length; i++) {
        var fn = sibs[i].rfilename || "";
        if (onlyWeights.checked && !/\.(safetensors|ckpt|pt|bin|pth|gguf|onnx|pkl|npz)$/i.test(fn)) continue;
        var sz = sibs[i].size ? "  (" + _fmtBytes(sibs[i].size) + ")" : "";
        fileSel.appendChild(el("option", { value: fn }, fn + sz));
      }
      // Auto-pick biggest .safetensors
      var best = null, bestSize = 0;
      for (var j = 0; j < fileSel.options.length; j++) {
        var sib = files.find(function(x) { return x.rfilename === fileSel.options[j].value; });
        if (sib && /\.safetensors$/i.test(fileSel.options[j].value) && (sib.size || 0) > bestSize) {
          best = fileSel.options[j].value; bestSize = sib.size || 0;
        }
      }
      if (best) fileSel.value = best;
    }
    onlyWeights.onchange = fillFiles;
    fillFiles();

    // Folder dropdown
    right.appendChild(el("label", { style: { marginTop:"10px" } }, "Folder"));
    var folderSel = el("select");
    folderSel.appendChild(el("option", { value: "auto" }, "Auto"));
    _api("/civitai/folders").then(function(r) {
      (r.folders || []).forEach(function(f) { folderSel.appendChild(el("option", { value: f }, f)); });
    }).catch(function() {});
    right.appendChild(folderSel);

    // Subfolder + overwrite
    right.appendChild(el("label", {}, "Subfolder"));
    var subIn = el("input", { type: "text", placeholder: "subfolder\u2026", style: { marginTop:"4px" } });
    right.appendChild(subIn);

    var overwriteLbl = el("label", { class: "check", style: { display:"flex", alignItems:"center", gap:"6px", marginTop:"8px" } },
      el("input", { type: "checkbox" }), " Overwrite");
    right.appendChild(overwriteLbl);
    var subfolderLbl = el("label", { class: "check", style: { display:"flex", alignItems:"center", gap:"6px", marginTop:"4px" } },
      el("input", { type: "checkbox" }), " Keep subfolders");
    right.appendChild(subfolderLbl);

    // Metadata + preview checkboxes
    var metaCb = el("input", { type: "checkbox" });
    var prevCb = el("input", { type: "checkbox" });
    metaCb.checked = S.settings.saveMeta;
    prevCb.checked = S.settings.savePrev;
    right.appendChild(el("label", { class: "check", style: { display:"flex", alignItems:"center", gap:"6px", marginTop:"6px" } }, metaCb, " Save .civitai.json"));
    right.appendChild(el("label", { class: "check", style: { display:"flex", alignItems:"center", gap:"6px", marginTop:"4px" } }, prevCb, " Save preview"));

    // Download + Metadata only buttons
    var dlBtn = el("button", { class: "cvt-btn cvt-btn-xs", style: { marginTop:"10px", width:"100%" } },
      el("span", { class: "emoji-btn" }, "\u2B07"), " Download");
    var metaOnlyBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", style: { marginTop:"6px", width:"100%" } }, "\uD83D\uDCC4 Meta");
    right.appendChild(dlBtn); right.appendChild(metaOnlyBtn);

    var statusLine = el("div", { class: "sub", style: { marginTop:"10px" } });
    right.appendChild(statusLine);

    function _submitHF(metadataOnly) {
      var btn = metadataOnly ? metaOnlyBtn : dlBtn;
      var path = fileSel.value;
      if (!path && !metadataOnly) {         statusLine.innerHTML = "<span style='color:#e88'>Pick a file first.</span>"; return; }
      btn.disabled = true;
      statusLine.textContent = metadataOnly ? "Fetching metadata\u2026" : "Starting download\u2026";
      var body = {
        repo_id: repoId,
        repo_type: repoType,
        revision: revIn.value.trim() || "main",
        path: path,
        save_as: folderSel.value || "auto",
        subfolder: subIn.value.trim(),
        overwrite: overwriteLbl.querySelector("input").checked,
        preserve_subfolders: subfolderLbl.querySelector("input").checked,
        save_metadata: metaCb.checked,
        save_preview: prevCb.checked,
        metadata_only: metadataOnly,
      };
      _api("/civitai/hf/download", { method:"POST", body:JSON.stringify(body) }).then(function(job) {
        statusLine.innerHTML = "";
        statusLine.appendChild(document.createTextNode("Queued: "));
        statusLine.appendChild(el("b", {}, job.task_id || job.id));
        statusLine.appendChild(document.createTextNode(" \u2014 open "));
        var dlLink = el("a", { href: "#", style: { color:"#ec9", cursor:"pointer" } }, "Downloads");
        dlLink.onclick = function(e) {
          e.preventDefault();
          closeModal();   // the detail modal covers the panel, so get out of the way
          if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "downloads" }));
        };
        statusLine.appendChild(dlLink);
        statusLine.appendChild(document.createTextNode(" to monitor."));
        _toast(metadataOnly ? "HF metadata queued" : "HF queued: " + (job.filename || path), "ok");
        _ensureDlPolling();
      }).catch(function(e) {
        statusLine.innerHTML = "";
        statusLine.appendChild(el("span", { style: { color:"#fb8e8e" } }, "Error: " + e.message));
        _toast("HF error: " + e.message, "error");
      }).then(function() { btn.disabled = false; });
    }

    dlBtn.onclick = function() { _submitHF(false); };
    metaOnlyBtn.onclick = function() {
      if (!metaCb.checked && !prevCb.checked) {
        statusLine.innerHTML = "<span style='color:#e88'>Enable at least one of metadata sidecar / preview image.</span>";
        return;
      }
      _submitHF(true);
    };

    // File list on left
    left.appendChild(el("label", { style: { marginTop:"8px" } }, "Files"));
    var fl = el("div", { class: "cvt-files-list", style: { flex:"0 0 auto", marginTop:"4px" } });
    files.forEach(function(f) {
      var fn = f.rfilename || f.path || "";
      var isWeight = /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i.test(fn);
      var row = el("div", { class: "f" });
      row.appendChild(el("span", { style: { overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", flex:1 } }, fn));
      var rightSpan = el("span", { style: { display:"inline-flex", gap:"4px", alignItems:"center", flexShrink:0 } });
      rightSpan.appendChild(el("span", { style: { color:"var(--civ-text-mute)" } }, f.size ? _fmtBytes(f.size) : ""));
      if (isWeight) {
        var dlBtn2 = el("button", { class: "cvt-btn ghost", style: { padding:"2px 8px", fontSize:"10px" } }, "\u2B07");
        dlBtn2.onclick = function() {
          var name = fn.split("/").pop();
          var sf = subIn.value || "";
          var fldr = folderSel.value || "loras";
          var seg = repoType === "dataset" ? "datasets/" : (repoType === "space" ? "spaces/" : "");
          _startDl("https://huggingface.co/" + seg + repoId + "/resolve/main/" + encodeURIComponent(fn), name, fldr + (sf ? "/" + sf : ""));
        };
        rightSpan.appendChild(dlBtn2);
      }
      row.appendChild(rightSpan);
      fl.appendChild(row);
    });
    left.appendChild(fl);
  }).catch(function(e) { left.innerHTML = '<div class="cvt-empty">Error: ' + e.message + '</div>'; });
}

/* ── Can this be downloaded? ────────────────────────────────────────────
   Civitai gates some models: an Early Access model costs Buzz to unlock,
   and some creators require a login. Rather than letting the download fail
   and leave you guessing, every card carries a light:

     green  — ready to download
     yellow — it can be yours, but something has to happen first
     red    — there is nothing to download

   The verdict is decided on the server (one rule, one place) and arrives
   on each search result as `dl_status`. */
var DL_LIGHTS = {
  green:  { color: "#4ade80", label: "Ready to download" },
  yellow: { color: "#f0b429", label: "Needs unlocking first" },
  red:    { color: "#f87171", label: "Cannot be downloaded" },
};

function _dlLight(level) {
  return DL_LIGHTS[level] || DL_LIGHTS.green;
}

/** A small coloured dot; hover (or tap) for the reason. */
function _dlDot(m) {
  var st = (m && m.dl_status) || null;
  var level = (st && st.level) || "green";
  var light = _dlLight(level);
  var reason = (st && st.reason) || "";
  return el("span", { class: "cvt-dl-dot", title: reason || light.label,
    style: { background: light.color,
             boxShadow: "0 0 0 2px rgba(0,0,0,.35), 0 0 6px " + light.color } });
}

/* ── Naming templates ──────────────────────────────────────────────────
   Downloading a handful of models by hand is fine. Downloading a hundred
   leaves a folder with no shape to it. A template decides where things
   land: "{creator}/{model}/{version}" gives one folder per creator and a
   file named after the version, without touching anything by hand. Every
   piece is sanitised, so a creator called "AC/DC" cannot escape the folder
   it is meant to be in. */
var NAME_TEMPLATE_VARS = ["model", "creator", "version", "base_model", "type",
                          "model_id", "version_id", "filename", "ext"];

function _safePathPart(value) {
  return String(value == null ? "" : value)
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .slice(0, 80)
    .trim();
}

function _resolveNameTemplate(tpl, ctx) {
  var out = String(tpl || "");
  if (!out) return "";
  Object.keys(ctx || {}).forEach(function (k) {
    out = out.split("{" + k + "}").join(_safePathPart(ctx[k]));
  });
  out = out.replace(/\{[^}]*\}/g, "")            // placeholders we cannot fill
           .replace(/\/{2,}/g, "/")
           .replace(/\s*\/\s*/g, "/")
           .replace(/^\/+|\/+$/g, "");
  return out.trim();
}

/**
 * Turn a template plus a model into the folder and file name to save as.
 * Returns null when no template is set, so callers can fall back to the
 * name Civitai supplied.
 */
function _templateToPath(tpl, ctx) {
  var rel = _resolveNameTemplate(tpl, ctx);
  if (!rel) return null;
  var ext = String((ctx && ctx.ext) || "").replace(/^\.+/, "");
  var cut = rel.lastIndexOf("/");
  var sub = cut >= 0 ? rel.slice(0, cut) : "";
  var base = cut >= 0 ? rel.slice(cut + 1) : rel;
  if (ext && base) {
    var esc = ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (!new RegExp("\\." + esc + "$", "i").test(base)) base = base + "." + ext;
  }
  if (!base) return null;
  return { subfolder: sub, filename: base };
}

function _nameContext(model, version, file) {
  var v = version || {};
  var fname = (file && file.name) || "";
  var ext = fname.indexOf(".") >= 0 ? fname.split(".").pop() : "";
  return {
    model: (model && model.name) || v.name || "",
    creator: (model && model.creator && model.creator.username) || "",
    version: v.name || "",
    base_model: v.baseModel || (v.model && v.model.baseModel) || "",
    type: (model && model.type) || "",
    model_id: (model && model.id) || (v.modelId) || "",
    version_id: v.id || "",
    filename: fname.replace(/\.[^.]+$/, ""),
    ext: ext || "safetensors",
  };
}

// A plausible model, so the settings page can show what a template will do
// without the user having to download something to find out.
var NAME_TEMPLATE_SAMPLE = {
  model: { name: "DreamShaper XL", type: "Checkpoint", id: 12345,
           creator: { username: "Lykon" } },
  version: { id: 98765, name: "v2.0 Lightning", baseModel: "SDXL 1.0" },
  file: { name: "dreamshaperXL_v20Lightning.safetensors" },
};

function _nameTemplatePreview(tpl) {
  var ctx = _nameContext(NAME_TEMPLATE_SAMPLE.model, NAME_TEMPLATE_SAMPLE.version,
                         NAME_TEMPLATE_SAMPLE.file);
  var path = _templateToPath(tpl, ctx);
  if (!path) return "Civitai's own file name, in a folder named after the model.";
  return "models/" + (path.subfolder ? path.subfolder + "/" : "") + path.filename;
}

// ── 3. DOWNLOADS ────────────────────────────────────────────────────

var _dlSeenDone = {};      // finished jobs we have already reacted to
var _dlSeenInit = false;   // the first poll must not "discover" old jobs
var _dlRefreshTimer = null;
var _dlPendingRefresh = false;  // a completed job is waiting to be announced

/**
 * ComfyUI caches its model lists, so a file that has just landed does not
 * appear in any dropdown until they are refreshed. Refreshing here means a
 * download is usable the moment it finishes, rather than after a page
 * reload or a trip to the Refresh button.
 */
function _refreshComfyUIModels() {
  try {
    if (typeof app !== "undefined" && app &&
        typeof app.refreshComboInNodes === "function") {
      app.refreshComboInNodes();
      return true;
    }
  } catch (e) {
    // An older frontend without the method is not an error worth showing.
  }
  return false;
}

function _noteFinishedJobs(jobs, quiet) {
  var landed = false;
  jobs.forEach(function (j) {
    if (_jobIsActive(j.status)) return;
    var key = String(j.id) + ":" + j.status;
    if (_dlSeenDone[key]) return;
    _dlSeenDone[key] = true;
    landed = true;
    // Only a successful download puts a new file in ComfyUI's lists; a
    // failure is still worth recording in the history.
    if (!quiet && j.status === "completed") _dlPendingRefresh = true;
  });
  if (!landed) return;
  // The set only guards against announcing the same job twice, so letting
  // go of the oldest is free — the worst case is one extra refresh.
  if (Object.keys(_dlSeenDone).length > 500) {
    _dlSeenDone = {};
  }
  // Several jobs often land within a second of each other, so do this once
  // for the batch rather than once per file.
  if (_dlRefreshTimer) clearTimeout(_dlRefreshTimer);
  _dlRefreshTimer = setTimeout(function () {
    _dlRefreshTimer = null;
    if (_dlPendingRefresh && S.settings.refreshAfterDownload !== false) {
      _refreshComfyUIModels();
    }
    _dlPendingRefresh = false;
    _renderHistory();
  }, 400);
}

// ── Download history ────────────────────────────────────────────────
// The queue clears itself, so a finished download otherwise leaves no trace
// of having happened. This is the record of what was fetched, and enough to
// fetch it again.
var _historyEl = null;

function _fmtWhen(ts) {
  if (!ts) return "";
  var d = new Date(ts * 1000);
  if (isNaN(d.getTime())) return "";
  var ago = Date.now() / 1000 - ts;
  if (ago < 90) return "just now";
  if (ago < 3600) return Math.round(ago / 60) + "m ago";
  if (ago < 86400) return Math.round(ago / 3600) + "h ago";
  if (ago < 604800) return Math.round(ago / 86400) + "d ago";
  return d.toLocaleDateString();
}

function _redownloadFromHistory(h) {
  var body = {
    url: h.url || "",
    model_version_id: h.model_version_id || 0,
    save_as: h.type || "",
    filename: h.filename || "",
    subfolder: h.subfolder || "",
    overwrite: false,
    save_metadata: !!S.settings.saveMeta,
    save_preview: !!S.settings.savePrev,
    metadata_only: false,
  };
  _api("/civitai/download", { method: "POST", body: JSON.stringify(body) }).then(function (job) {
    _toast("Queued again: " + (job.filename || h.filename || "download"), "ok");
    _ensureDlPolling();
  }).catch(function (e) { _toast("Download failed: " + e.message, "error"); });
}

function _historyRow(h, onChange) {
  var row = el("div", { class: "cvt-hist-row" });
  row.appendChild(el("div", { class: "cvt-hist-main" },
    el("div", { class: "cvt-hist-name", title: h.path || "" },
      h.filename || h.name || "?"),
    el("div", { class: "cvt-hist-sub" },
      el("span", { class: "cvt-hist-src" }, h.source === "hf" ? "HF" : "Civitai"),
      el("span", {}, _fmtWhen(h.finished_at)),
      h.size ? el("span", {}, _fmtBytes(h.size)) : null,
      (h.status === "error")
        ? el("span", { class: "cvt-hist-err", title: h.error || "" }, "failed")
        : null,
      (h.verified === "mismatch")
        ? el("span", { class: "cvt-hist-warn",
            title: "The file did not match the hash Civitai published — it may be truncated" },
            "hash mismatch")
        : null)));
  var acts = el("div", { class: "cvt-hist-acts" });
  if (h.source !== "hf" && (h.url || h.model_version_id)) {
    var againBtn = el("button", { class: "cvt-btn-xs", type: "button",
      title: "Download this again", "aria-label": "Download " + (h.filename || h.name || "this file") + " again",
      onclick: function () { _redownloadFromHistory(h); } });
    var againIc = svgIcon("refresh", 14);
    if (againIc) againBtn.appendChild(againIc); else againBtn.textContent = "\u21BB";
    acts.appendChild(againBtn);
  }
  acts.appendChild(el("button", { class: "cvt-btn-xs", type: "button",
    title: "Forget this entry", "aria-label": "Forget " + (h.filename || h.name || "this entry"),
    onclick: function () {
      _api("/civitai/history-delete", { method: "POST", body: JSON.stringify({ id: h.id }) })
        .then(function () { if (onChange) onChange(); })
        .catch(function (e) { _toast("Could not remove: " + e.message, "error"); });
    } }, "\u00D7"));
  row.appendChild(acts);
  return row;
}

function _renderHistory() {
  if (!_historyEl || !document.body.contains(_historyEl)) return;
  _apiFresh("/civitai/history?limit=60").then(function (d) {
    _historyEl.innerHTML = "";
    var items = d.items || [];
    if (!items.length) {
      var emptyBox = el("div", { class: "cvt-empty cvt-dl-empty" });
      emptyBox.appendChild(el("div", { class: "cvt-empty-title" }, "No downloads yet"));
      emptyBox.appendChild(el("div", { class: "cvt-empty-text" },
        (S.downloads && S.downloads.length)
          ? "Finished downloads are listed here once the queue clears them."
          : "Download a model from the Civitai or Hugging Face tab and it will show up here."));
      _historyEl.appendChild(emptyBox);
      return;
    }
    items.forEach(function (h) {
      _historyEl.appendChild(_historyRow(h, _renderHistory));
    });
  }).catch(function (e) {
    _historyEl.innerHTML = "";
    _historyEl.appendChild(el("div", { class: "cvt-empty" }, "Error: " + e.message));
  });
}

var _dlTimer = null;
var _dlPolling = false;
var _dlListEl = null;
var _dlHeader = null;
var _dlCountEl = null;
var _dlRows = {};
var _dlClearBtn = null;
var _dlChips = {};
var _dlSummaryEl = null;
var _dlSummaryText = null;
var _dlSummaryBar = null;
var DL_FILTERS = [["all","All"],["active","Active"],["done","Done"],["failed","Failed"]];

function renderDownloads(pane) {
  pane.innerHTML = "";   // idempotent — a re-render must never stack a second copy
  _dlListEl = null;
  _dlRows = {};

  // Header (static). The old rule drew a divider under the chips; the
  // mockup leaves that area open, so the border lives in CSS and is off.
  _dlHeader = el("div", { class: "cvt-dl-header" });

  var topRow = el("div", { class: "cvt-row cvt-dl-actions" });
  var refreshBtn = el("button", { class: "cvt-pagebtn cvt-dl-action", type: "button" });
  var _refreshIc = svgIcon("refresh", 18);
  if (_refreshIc) { _refreshIc.classList.add("emoji-spin-slow"); refreshBtn.appendChild(_refreshIc); }
  else refreshBtn.appendChild(el("span", { class: "emoji-btn emoji-spin-slow" }, "\u21BB"));
  refreshBtn.appendChild(document.createTextNode("Refresh"));
  refreshBtn.title = "Refresh download queue and history";
  refreshBtn.onclick = _pollDl;

  var clearBtn = el("button", { class: "cvt-pagebtn cvt-dl-action", type: "button" });
  var _clearIc = svgIcon("clear-completed", 18);
  if (_clearIc) clearBtn.appendChild(_clearIc);
  else clearBtn.appendChild(el("span", { class: "emoji-btn" }, "\uD83E\uDDF9"));
  clearBtn.appendChild(document.createTextNode("Clear completed"));
  clearBtn.title = "Remove finished jobs from the queue list";
  clearBtn.onclick = function() {
    clearBtn.disabled = true;
    _api("/civitai/downloads-clear", { method:"POST", body:JSON.stringify({}) }).then(function(r) {
      var n = (r && r.cleared) ? r.cleared : 0;
      _toast(n === 1 ? "1 job cleared" : n + " jobs cleared", "ok");
      _pollDl();
    }).catch(function(e) { _toast("Clear failed: " + e.message, "error"); })
      .then(function() { clearBtn.disabled = false; });
  };
  _dlClearBtn = clearBtn;

  _dlCountEl = el("div", { style: { textAlign:"right", fontSize:"11px", color:"var(--civ-text-dim)", flex:"2", alignSelf:"center" } });
  topRow.appendChild(refreshBtn);
  topRow.appendChild(clearBtn);
  topRow.appendChild(_dlCountEl);
  _dlHeader.appendChild(topRow);

  // Status filter chips
  var chipRow = el("div", { class: "cvt-chip-row", style: { display:"flex", gap:"6px", marginTop:"8px", flexWrap:"wrap" } });
  _dlChips = {};
  DL_FILTERS.forEach(function(f) {
    var chip = el("button", { class: "cvt-chip" + (S.dlFilter === f[0] ? " active" : "") }, f[1]);
    chip.onclick = function() {
      S.dlFilter = f[0];
      Object.keys(_dlChips).forEach(function(k) {
        _dlChips[k].classList.toggle("active", k === f[0]);
      });
      _dlRows = {};
      if (_dlListEl) _dlListEl.innerHTML = "";
      _pollDl();
    };
    _dlChips[f[0]] = chip;
    chipRow.appendChild(chip);
  });
  _dlHeader.appendChild(chipRow);

  // Aggregate progress summary
  _dlSummaryEl = el("div", { class: "cvt-dl-summary", style: { display:"none", marginTop:"8px" } });
  _dlSummaryText = el("div", { style: { fontSize:"10.5px", color:"var(--civ-text-dim)" } });
  var sBar = el("div", { class: "bar", style: { width:"100%", height:"5px", background:"rgba(255,255,255,.04)", borderRadius:"3px", overflow:"hidden", marginTop:"5px" } });
  _dlSummaryBar = el("div", { style: { height:"100%", width:"0%", borderRadius:"3px", background:"linear-gradient(90deg, rgba(255,255,255,.50), rgba(255,255,255,.85))", transition:"width .4s var(--civ-ease-out)" } });
  sBar.appendChild(_dlSummaryBar);
  _dlSummaryEl.appendChild(_dlSummaryText);
  _dlSummaryEl.appendChild(sBar);
  _dlHeader.appendChild(_dlSummaryEl);

  pane.appendChild(_dlHeader);

  _dlListEl = el("div");
  pane.appendChild(_dlListEl);

  // ---- History ----
  var histHead = el("div", { class: "cvt-hist-head cvt-hist-head-v2" });
  histHead.appendChild(el("span", { class: "cvt-hist-title" }, "History"));
  var histClear = el("button", { class: "cvt-pagebtn cvt-clear-history", type: "button" });
  var _histIc = svgIcon("clear-history", 16);
  if (_histIc) histClear.appendChild(_histIc);
  histClear.appendChild(el("span", {}, "Clear history"));
  histClear.onclick = function () {
    histClear.disabled = true;
    _api("/civitai/history-clear", { method: "POST", body: JSON.stringify({}) })
      .then(function () { _toast("History cleared", "ok"); _renderHistory(); })
      .catch(function (e) { _toast("Clear failed: " + e.message, "error"); })
      .then(function () { histClear.disabled = false; });
  };
  histHead.appendChild(histClear);
  pane.appendChild(histHead);

  _historyEl = el("div");
  pane.appendChild(_historyEl);
  _renderHistory();

  _dlSeenInit = false;
  _pollDl();
}

function _jobMatchesFilter(j, filter) {
  var st = j.status || "";
  if (filter === "all") return true;
  if (filter === "active") return _jobIsActive(st);
  if (filter === "done") return st === "done" || st === "completed";
  if (filter === "failed") return st === "error" || st === "cancelled";
  return true;
}

function _updateDlSummary(jobs) {
  if (!_dlSummaryEl) return;
  var active = jobs.filter(function(j) { return _jobIsActive(j.status); });
  if (!active.length) { _dlSummaryEl.style.display = "none"; return; }
  _dlSummaryEl.style.display = "";

  var totalBytes = 0, doneBytes = 0, speed = 0, haveTotals = true;
  active.forEach(function(j) {
    var t = j.total || 0, d = j.downloaded || 0;
    if (!t) haveTotals = false;
    totalBytes += t; doneBytes += d;
    speed += (j.speed_bps || j.speed || 0);
  });

  var pct = (haveTotals && totalBytes > 0) ? Math.round(doneBytes / totalBytes * 100)
    : Math.round(active.reduce(function(a, j) { return a + (j.progress || 0); }, 0) / active.length);
  _dlSummaryBar.style.width = pct + "%";

  var txt = active.length + " active \u00B7 " + pct + "%";
  if (haveTotals && totalBytes > 0) txt += " \u00B7 " + _fmtBytes(doneBytes) + " / " + _fmtBytes(totalBytes);
  if (speed > 0) {
    txt += " \u00B7 " + _fmtBytes(speed) + "/s";
    if (haveTotals && totalBytes > doneBytes) {
      var eta = Math.round((totalBytes - doneBytes) / speed);
      txt += " \u00B7 ETA " + _fmtDuration(eta);
    }
  }
  _dlSummaryText.textContent = txt;
}

function _fmtDuration(sec) {
  if (!isFinite(sec) || sec < 0) return "\u2013";
  if (sec < 60) return sec + "s";
  var m = Math.floor(sec / 60), s2 = sec % 60;
  if (m < 60) return m + "m " + s2 + "s";
  var h = Math.floor(m / 60);
  return h + "h " + (m % 60) + "m";
}

/**
 * Save one or two download preferences without touching the rest of the
 * settings form. The settings page caches its response, so drop it.
 */
function _saveDownloadPrefs(patch) {
  _cache.del("/civitai/settings");
  _api("/civitai/settings", { method: "POST", body: JSON.stringify(patch) })
    .catch(function(e) { _toast("Could not save: " + e.message, "error"); });
}

function _apiFresh(path, opts) {
  _cache.del(path);
  return _api(path, opts);
}

function _pollDl() {
  if (!_dlListEl || !document.body.contains(_dlListEl)) {
    if (_dlTimer) { clearInterval(_dlTimer); _dlTimer = null; }
    _dlPolling = false;
    return;
  }
  if (_dlPolling) return;
  _dlPolling = true;
  _apiFresh("/civitai/downloads").then(function(d) {
    if (!_dlListEl || !document.body.contains(_dlListEl)) return;
    S.downloads = d.items || [];
    _noteFinishedJobs(S.downloads, !_dlSeenInit);
    _dlSeenInit = true;

    // Adaptive heartbeat: stop polling if no active jobs or tab hidden
    _activeJobs = S.downloads.filter(function(j) { return _jobIsActive(j.status); }).length;

    var finished = S.downloads.filter(function(j) { return !_jobIsActive(j.status); }).length;
    if (_dlClearBtn) _dlClearBtn.disabled = finished === 0;

    _updateDlSummary(S.downloads);

    var filter = S.dlFilter || "all";
    var shown = S.downloads.filter(function(j) { return _jobMatchesFilter(j, filter); });

    if (_dlCountEl) {
      _dlCountEl.textContent = (filter === "all")
        ? S.downloads.length + " job(s)"
        : shown.length + " of " + S.downloads.length + " job(s)";
      _dlCountEl.style.display = S.downloads.length ? "" : "none";
    }

    // Keep the history placeholder honest once the queue state is known.
    var histEmpty = _historyEl && _historyEl.querySelector(".cvt-dl-empty");
    if (histEmpty) {
      histEmpty.textContent = S.downloads.length
        ? "Nothing here yet. Finished downloads are listed once the queue forgets them."
        : "No Models Are Downloaded";
    }

    // True diff rendering: update rows in place, only add/remove when jobs change
    if (!shown.length) {
      _dlRows = {};
      _dlListEl.innerHTML = "";
      // With no jobs at all the history box below carries the one big empty
      // state; only a filtered-to-nothing list needs its own message.
      if (S.downloads.length) {
        _dlListEl.appendChild(el("div", { class: "cvt-empty cvt-empty-hero cvt-dl-empty" },
          "No jobs match this filter."));
      }
    } else {
      // Remove the empty placeholder if present
      var empty = _dlListEl.querySelector(".cvt-empty");
      if (empty) empty.remove();

      var seen = {};
      shown.forEach(function(j, idx) {
        var key = String(j.id);
        seen[key] = true;
        var entry = _dlRows[key];
        if (!entry) {
          entry = _jobRow(j);
          _dlRows[key] = entry;
        } else {
          entry.update(j);
        }
        // Keep DOM order in sync with data order without tearing down
        var expected = _dlListEl.children[idx];
        if (expected !== entry.row) _dlListEl.insertBefore(entry.row, expected || null);
      });

      // Remove rows for jobs that no longer exist / are filtered out
      Object.keys(_dlRows).forEach(function(key) {
        if (!seen[key]) {
          if (_dlRows[key].row.parentNode) _dlRows[key].row.remove();
          delete _dlRows[key];
        }
      });
    }

    // Adaptive heartbeat: only poll when visible and active
    if (_dlTimer) clearInterval(_dlTimer);
    if (_activeJobs > 0 && !document.hidden) {
      _dlTimer = setInterval(_pollDl, 500);
    } else {
      _dlTimer = null;
    }
  }).catch(function(e) { console.warn("Download poll error:", e); _dlPolling = false; }).then(function() { if (_dlPolling) _dlPolling = false; });
}

function _ensureDlPolling() {
  if (!_dlListEl || !document.body.contains(_dlListEl)) return;
  if (!_dlTimer) { _pollDl(); }
}

function _jobIsActive(status) {
  return status === "running" || status === "queued" || status === "downloading";
}

function _jobNeedsApiKey(j) {
  return /\b(401|403)\b/.test(String(j.error || "")) && /civitai/i.test(String(j.error || ""));
}

function _jobSubText(j, pct) {
  var subText = pct + "% \u00B7 " + _fmtBytes(j.downloaded || 0) + " / " + _fmtBytes(j.total || 0);
  if (j.speed_bps || j.speed) subText += " \u00B7 " + _fmtBytes(j.speed_bps || j.speed) + "/s";
  if (j.error) subText += " \u00B7 " + j.error;
  return subText;
}

function _jobRow(j) {
  var pct = j.progress != null ? Math.round(j.progress) : 0;
  var row = el("div", { class: "cvt-job " + (j.status || "") });
  var top = el("div", { class: "top" });

  // Source badge
  var srcBadge = j.source === "hf"
    ? el("span", { class: "cvt-badge", style: { background:"#3a4a6a" } }, "\uD83E\uDD17 HF")
    : el("span", { class: "cvt-badge", style: { background:"#5a2a2a" } }, "Civitai");

  var statusDot = el("span", { class: "cvt-status-dot " + (j.status || "") });
  // Which address worked is worth knowing when one of them had to be
  // fallen back to — and where it landed, when it finished.
  var nameEl = el("div", { class: "name",
    title: j.strategy ? "Fetched via " + j.strategy : (j.path || "") },
    statusDot,
    " ", srcBadge, " ",
    j.filename || j.name || (j.source === "hf"
      ? (j.hf_repo_id || "") + ":" + (j.hf_path || "")
      : "version " + (j.model_version_id || "")));
  top.appendChild(nameEl);

  // Cancel button (shown while the download is active)
  function makeCancelBtn() {
    var cnl = el("button", { class: "cvt-btn ghost", style: { padding:"2px 6px", fontSize:"11px" }, title:"Cancel this download" }, "Cancel \u2715");
    cnl.onclick = function() {
      _api("/civitai/download-cancel", { method:"POST", body:JSON.stringify({task_id:j.id}) }).then(function() { _pollDl(); });
    };
    return cnl;
  }
  // Retry button (failed / cancelled jobs)
  function _jobFailed(st) { return st === "error" || st === "cancelled"; }
  function makeRetryBtn(job) {
    var r = el("button", { class: "cvt-btn ghost", style: { padding:"2px 6px", fontSize:"11px" }, title: "Retry this download" },
      el("span", { class: "emoji-btn" }, "\u21BB"), " Retry");
    r.onclick = function() {
      var endpoint = job.retry_endpoint || (job.source === "hf" ? "/civitai/hf/download" : "/civitai/download");
      var payload = job.retry_payload;
      if (!payload) {
        payload = job.source === "hf"
          ? { repo_id: job.hf_repo_id, path: job.hf_path, overwrite: true }
          : { url: job.url, model_version_id: job.model_version_id, filename: job.filename, overwrite: true };
      }
      r.disabled = true;
      _api(endpoint, { method:"POST", body:JSON.stringify(payload) }).then(function() {
        _toast("Retrying: " + (job.filename || job.name || "download"), "ok");
        _api("/civitai/downloads-clear", { method:"POST", body:JSON.stringify({ task_id: job.id }) })
          .catch(function() {})
          .then(function() { _pollDl(); _ensureDlPolling(); });
      }).catch(function(e) {
        r.disabled = false;
        _toast("Retry failed: " + e.message, "error");
      });
    };
    return r;
  }

  // Dismiss button (remove a finished job from the list)
  function makeDismissBtn(job) {
    var dz = el("button", { class: "cvt-btn ghost", style: { padding:"2px 6px", fontSize:"11px" }, title: "Remove from list" }, "\u2715");
    dz.onclick = function() {
      _api("/civitai/downloads-clear", { method:"POST", body:JSON.stringify({ task_id: job.id }) })
        .then(function() { _pollDl(); })
        .catch(function(e) { _toast("Could not remove: " + e.message, "error"); });
    };
    return dz;
  }

  // Jump straight to Settings when Civitai refused the download for auth.
  function makeApiKeyBtn() {
    var kb = el("button", { class: "cvt-btn ghost", title: "Add your Civitai API key in Settings",
      style: { padding: "2px 6px", fontSize: "11px", color: "#f88", borderColor: "rgba(255,136,136,.4)" } },
      "\uD83D\uDD11 API key");
    kb.onclick = function() {
      if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "settings" }));
    };
    return kb;
  }

  var cancelBtn = _jobIsActive(j.status) ? makeCancelBtn() : null;
  var retryBtn = _jobFailed(j.status) ? makeRetryBtn(j) : null;
  var keyBtn = _jobNeedsApiKey(j) ? makeApiKeyBtn() : null;
  var dismissBtn = !_jobIsActive(j.status) ? makeDismissBtn(j) : null;
  var actions = el("div", { style: { display:"flex", gap:"4px", alignItems:"center", flexShrink:0 } });
  if (retryBtn) actions.appendChild(retryBtn);
  if (keyBtn) actions.appendChild(keyBtn);
  if (cancelBtn) actions.appendChild(cancelBtn);
  if (dismissBtn) actions.appendChild(dismissBtn);
  top.appendChild(actions);
  row.appendChild(top);

  // Sub info
  var subEl = el("div", { class: "sub" }, _jobSubText(j, pct));
  if (j.error) { subEl.title = j.error; subEl.style.color = "#f88"; }
  row.appendChild(subEl);

  // Progress bar
  var bar = el("div", { class: "bar" });
  var barInner = el("div", { style: { width: pct + "%" } });
  bar.appendChild(barInner);
  row.appendChild(bar);

  // Filepath on success
  var pathEl = null;
  if (j.filepath && (j.status === "done" || j.status === "completed")) {
    pathEl = el("div", { class: "sub", style: { marginTop:"4px", color:"#9c9" } }, "Saved to " + j.filepath);
    row.appendChild(pathEl);
  }

  // Resume and verification are the two things a progress bar cannot say.
  // Both were decided on the server and then thrown away here, so a 12 GB
  // checkpoint that picked up where it left off looked like it started over,
  // and a truncated file looked fine until history said otherwise.
  var noteEl = el("div", { class: "sub cvt-job-note", style: { marginTop: "3px" } });
  row.appendChild(noteEl);
  function _drawNote(nj) {
    noteEl.innerHTML = "";
    noteEl.style.display = "none";
    if (nj.resumed_from) {
      noteEl.style.display = "";
      noteEl.appendChild(el("span", { class: "cvt-job-resumed",
        title: "The download was interrupted and continued from here instead "
             + "of starting again." },
        "\u21BB resumed from " + _fmtBytes(nj.resumed_from)));
    }
    if (nj.verified === "mismatch") {
      noteEl.style.display = "";
      noteEl.appendChild(el("span", { class: "cvt-job-warn",
        title: "The file does not match the SHA256 Civitai published for it. "
             + "It is probably truncated \u2014 download it again."
             + (nj.hash_expected ? "\n\nexpected " + nj.hash_expected
                                   + (nj.hash ? "\ngot      " + nj.hash : "") : "") },
        "\u26A0 hash mismatch \u2014 the file may be truncated"));
    } else if (nj.verified === "ok" && nj.hash) {
      noteEl.style.display = "";
      noteEl.appendChild(el("span", { class: "cvt-job-ok",
        title: "Matches the SHA256 Civitai published: " + nj.hash },
        "\u2713 hash verified"));
    }
  }
  _drawNote(j);

  function update(nj) {
    var npct = nj.progress != null ? Math.round(nj.progress) : 0;
    var status = nj.status || "";

    if (row.className !== "cvt-job " + status) row.className = "cvt-job " + status;
    if (statusDot.className !== "cvt-status-dot " + status) statusDot.className = "cvt-status-dot " + status;

    var newSub = _jobSubText(nj, npct);
    if (subEl.textContent !== newSub) subEl.textContent = newSub;

    var newWidth = npct + "%";
    if (barInner.style.width !== newWidth) barInner.style.width = newWidth;

    // Action buttons follow the job state
    var active = _jobIsActive(status);
    if (active && !cancelBtn) {
      cancelBtn = makeCancelBtn();
      actions.appendChild(cancelBtn);
    } else if (!active && cancelBtn) {
      if (cancelBtn.parentNode) cancelBtn.remove();
      cancelBtn = null;
    }

    _drawNote(nj);

    var failed = _jobFailed(status);
    if (failed && !retryBtn) {
      retryBtn = makeRetryBtn(nj);
      actions.insertBefore(retryBtn, actions.firstChild);
    } else if (!failed && retryBtn) {
      if (retryBtn.parentNode) retryBtn.remove();
      retryBtn = null;
    }

    var needsKey = _jobNeedsApiKey(nj);
    if (needsKey && !keyBtn) {
      keyBtn = makeApiKeyBtn();
      actions.insertBefore(keyBtn, actions.firstChild);
    } else if (!needsKey && keyBtn) {
      if (keyBtn.parentNode) keyBtn.remove();
      keyBtn = null;
    }

    if (!active && !dismissBtn) {
      dismissBtn = makeDismissBtn(nj);
      actions.appendChild(dismissBtn);
    } else if (active && dismissBtn) {
      if (dismissBtn.parentNode) dismissBtn.remove();
      dismissBtn = null;
    }

    // Saved-to path appears on completion
    var wantPath = nj.filepath && (status === "done" || status === "completed");
    if (wantPath && !pathEl) {
      pathEl = el("div", { class: "sub", style: { marginTop:"4px", color:"#9c9" } }, "Saved to " + nj.filepath);
      row.appendChild(pathEl);
    } else if (wantPath && pathEl) {
      var txt = "Saved to " + nj.filepath;
      if (pathEl.textContent !== txt) pathEl.textContent = txt;
    } else if (!wantPath && pathEl) {
      if (pathEl.parentNode) pathEl.remove();
      pathEl = null;
    }
  }

  return { row: row, update: update };
}

// Adaptive heartbeat: pause when tab hidden
document.addEventListener("visibilitychange", function() {
  if (!document.hidden && _dlListEl && _activeJobs > 0 && !_dlTimer) {
    _pollDl();
  }
});

// ── 4. LOCAL MODELS ─────────────────────────────────────────────────
function renderLocal(pane, force) {
  // Loading state
  pane.innerHTML = "";
  pane.appendChild(el("div", { class: "cvt-spinner" }));
  pane.appendChild(el("div", { style: { textAlign:"center", marginTop:"8px", fontSize:"11px", color:"var(--civ-text-dim)" } }, "Scanning models folder\u2026"));

  _api("/civitai/local-models" + (force ? "?force_refresh=true" : "")).then(function(d) {
    S.local.models = d.models || [];
    _buildLocalUI(pane, d);
  }).catch(function(e) {
    pane.innerHTML = "";
    var errBox = el("div", { class: "cvt-empty cvt-local-empty" });
    errBox.appendChild(el("div", { class: "cvt-empty-title" }, "Could not scan local models"));
    errBox.appendChild(el("div", { class: "cvt-empty-text" }, e.message || "Unknown error"));
    var retryLocal = el("button", { class: "cvt-empty-cta", type: "button" }, "Try again");
    var retryIc = svgIcon("refresh", 15);
    if (retryIc) retryLocal.insertBefore(retryIc, retryLocal.firstChild);
    retryLocal.onclick = function() { renderLocal(pane); };
    errBox.appendChild(el("div", { class: "cvt-empty-actions" }, retryLocal));
    pane.appendChild(errBox);
  });
}

function _buildLocalUI(pane, data) {
  pane.innerHTML = "";

  // Header
  var header = el("div", { class: "cvt-local-header" });
  var totalSize = 0;
  S.local.models.forEach(function(m) {
    if (m.size) {
      var match = m.size.match(/([\d.]+)\s*(GB|MB|KB|TB)/i);
      if (match) {
        var val = parseFloat(match[1]);
        var unit = match[2].toUpperCase();
        if (unit === "KB") totalSize += val / 1024 / 1024;
        else if (unit === "MB") totalSize += val / 1024;
        else if (unit === "GB") totalSize += val;
        else if (unit === "TB") totalSize += val * 1024;
      }
    }
  });
  var sizeStr = totalSize >= 1 ? totalSize.toFixed(1) + " GB" : (totalSize * 1024).toFixed(0) + " MB";
  var nModels = S.local.models.length;
  var count = el("span", { class: "cvt-local-count" },
    nModels + (nModels === 1 ? " model" : " models") + (totalSize > 0 ? " \u00B7 " + sizeStr : ""));
  count.title = "Scanned " + (data.count || nModels) + " models";
  var browseBtn = el("button", { class: "cvt-btn ghost cvt-local-btn", type: "button",
    title: "Browse models on Civitai" });
  var _lBrowseIc = svgIcon("search", 15);
  if (_lBrowseIc) browseBtn.appendChild(_lBrowseIc);
  browseBtn.appendChild(el("span", {}, "Browse models"));
  browseBtn.onclick = function() { if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "civitai" })); };
  var refreshBtn = el("button", { class: "cvt-btn ghost cvt-local-btn", type: "button",
    title: "Scan the models folder again" });
  var _lRefreshIc = svgIcon("refresh", 15);
  if (_lRefreshIc) { _lRefreshIc.classList.add("emoji-spin-slow"); refreshBtn.appendChild(_lRefreshIc); }
  else refreshBtn.appendChild(el("span", { class: "emoji-btn emoji-spin-slow" }, "\u21BB"));
  refreshBtn.appendChild(el("span", {}, "Refresh"));
  refreshBtn.onclick = function() { renderLocal(pane, true); };
  header.appendChild(count); header.appendChild(browseBtn); header.appendChild(refreshBtn);
  pane.appendChild(header);

  // Filter row
  var filterRow = el("div", { class: "cvt-row cvt-local-tools" });
  var filterIn = el("input", { type: "text", placeholder: "Filter models\u2026",
    "aria-label": "Filter local models" });
  filterRow.appendChild(filterIn);
  var scanBtn = el("button", { class: "cvt-btn ghost cvt-local-tool", type: "button",
    title: "Scan the models folder again" }, "Scan");
  var tagBtn = el("button", { class: "cvt-btn ghost cvt-local-tool", type: "button",
    title: "Auto-tag models from their preview metadata" }, "Tag");
  var cleanBtn = el("button", { class: "cvt-btn ghost cvt-local-tool", type: "button",
    title: "Check for duplicate or misplaced files" }, "Clean");
  var orgBtn = el("button", { class: "cvt-btn ghost cvt-local-tool", type: "button",
    title: "Organize files into type folders" }, "Organize");
  filterRow.appendChild(scanBtn); filterRow.appendChild(tagBtn); filterRow.appendChild(cleanBtn); filterRow.appendChild(orgBtn);
  pane.appendChild(filterRow);
  scanBtn.onclick = function() { renderLocal(pane, true); };
  tagBtn.onclick = function() { _api("/civitai/auto-tag", { method:"POST", body:"{}" }).then(function() { _toast("Auto-tag complete"); }).catch(function(e) { _toast("Tag error: " + e.message, "error"); }); };
  cleanBtn.onclick = function() { _api("/civitai/cleanup-scan", { method:"POST" }).then(function(r) { _toast("Found " + (r.issues||[]).length + " issues"); }).catch(function(e) { _toast("Cleanup error: " + e.message, "error"); }); };
  orgBtn.onclick = function() { _api("/civitai/auto-organize", { method:"POST" }).then(function(r) { _toast("Organized " + (r.moved||0) + " files"); renderLocal(pane, true); }).catch(function(e) { _toast("Organize error: " + e.message, "error"); }); };

  // Grid container
  var grid = el("div", { class: "cvt-grid", id: "cvt-local-grid" });
  pane.appendChild(grid);

  // Empty state
  if (!S.local.models.length) {
    grid.style.display = "block";
    var emptyBox = el("div", { class: "cvt-empty cvt-local-empty" });
    emptyBox.appendChild(el("div", { class: "cvt-empty-title" }, "No local models found"));
    emptyBox.appendChild(el("div", { class: "cvt-empty-text" },
      "Download a model from Civitai or Hugging Face and it will appear here."));
    var emptyActs = el("div", { class: "cvt-empty-actions" });
    var goCiv = el("button", { class: "cvt-empty-cta", type: "button" }, "Browse Civitai");
    goCiv.onclick = function() { if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "civitai" })); };
    var goHF = el("button", { class: "cvt-empty-chip", type: "button" }, "Browse Hugging Face");
    goHF.onclick = function() { if (S.root) S.root.dispatchEvent(new CustomEvent("civitai:show-tab", { detail: "hf" })); };
    emptyActs.appendChild(goCiv); emptyActs.appendChild(goHF);
    emptyBox.appendChild(emptyActs);
    grid.appendChild(emptyBox);
    return;
  }

  _renderLocalGrid(grid, filterIn);
  filterIn.oninput = function() { _renderLocalGrid(grid, filterIn); };
}

function _renderLocalGrid(grid, filterIn) {
  var q = (filterIn.value || "").toLowerCase();
  var filtered = S.local.models.filter(function(m) {
    return (m.name || "").toLowerCase().indexOf(q) >= 0 ||
           (m.type || "").toLowerCase().indexOf(q) >= 0 ||
           (m.base_model || "").toLowerCase().indexOf(q) >= 0;
  });
  grid.innerHTML = "";
  if (!filtered.length) {
    grid.style.display = "block";
    grid.appendChild(el("div", { class: "cvt-empty" }, "No models match your filter."));
    return;
  }
  grid.style.display = "";
  filtered.forEach(function(m) {
    grid.appendChild(_localCard(m, grid, filterIn));
  });
}

function _localCard(m, grid, filterIn) {
  var localBand = bandIdOfModel(m);
  var isNsfw = isBlurred(localBand);
  var imgUrl = m.preview ? _imgUrl("/civitai/local-preview?path=" + encodeURIComponent(m.preview), "card") : "";
  var card = el("div", { class: "cvt-card" });
  var thumb = el("div", { class: "thumb", style: { aspectRatio: "3/4", background: "linear-gradient(135deg,#1a1a1a,#0f0f0f)", position:"relative", overflow:"hidden" } });
  if (imgUrl) {
    thumb.appendChild(el("img", { src: imgUrl, loading: "lazy", decoding: "async", style: { width:"100%", height:"100%", objectFit:"cover", display:"block" }, onerror: function() { this.style.display = "none"; } }));
  }
  applyBlur(thumb, localBand);
  // Hover overlay for prompt info (lazy-fetched, cached globally)
  var promptOverlay = el("div", { style: { position:"absolute", bottom:"0", left:"0", right:"0", transform:"translateY(100%)", transition:"transform .2s var(--civ-ease-out)", background:"linear-gradient(transparent,rgba(0,0,0,.9))", padding:"24px 6px 6px", fontSize:"9px", lineHeight:"1.3", color:"#ddd", display:"flex", flexDirection:"column", gap:"2px", pointerEvents:"none" } });
  thumb.appendChild(promptOverlay);
  thumb.addEventListener("mouseenter", function() {
    promptOverlay.style.transform = "translateY(0)";
    var cached = _localPromptCache[m.path];
    if (cached) {
      promptOverlay.innerHTML = "";
      if (cached.prompt) promptOverlay.appendChild(el("div", { style: { overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" } }, "P: " + cached.prompt));
      if (cached.negativePrompt) promptOverlay.appendChild(el("div", { style: { overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", opacity:".7" } }, "N: " + cached.negativePrompt));
      if (!cached.prompt && !cached.negativePrompt) promptOverlay.appendChild(el("div", { style: { opacity:".5" } }, "No prompt data"));
    } else if (m.path) {
      _api("/civitai/local-previews?path=" + encodeURIComponent(m.path)).then(function(r) {
        var first = (r.images || [])[0] || {};
        _localPromptCache[m.path] = first;
        if (promptOverlay.style.transform !== "translateY(0px)") return;
        promptOverlay.innerHTML = "";
        if (first.prompt) promptOverlay.appendChild(el("div", { style: { overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" } }, "P: " + first.prompt));
        if (first.negativePrompt) promptOverlay.appendChild(el("div", { style: { overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", opacity:".7" } }, "N: " + first.negativePrompt));
        if (!first.prompt && !first.negativePrompt) promptOverlay.appendChild(el("div", { style: { opacity:".5" } }, "No prompt data"));
      }).catch(function() {});
    }
  });
  thumb.addEventListener("mouseleave", function() { promptOverlay.style.transform = "translateY(100%)"; });
  card.appendChild(thumb);

  var body = el("div", { class: "body" });
  body.appendChild(el("div", { class: "title" }, m.name || "Unknown"));

  var meta = el("div", { class: "meta" });
  meta.appendChild(el("span", {}, m.type || "?"));
  if (m.base_model) meta.appendChild(el("span", { class: "cvt-local-base", title: m.base_model }, m.base_model));
  meta.appendChild(makeBandBadge(localBand));
  body.appendChild(meta);
  card.appendChild(body);

  card.onclick = function() { openLocalDetail(m, grid, filterIn); };
  return card;
}

// ── 5. SETTINGS ────────────────────────────────────────────────
function renderSettings(pane) {
  pane.innerHTML = "";   // idempotent — a re-render must never stack a second copy
  var s = el("div", { class: "cvt-settings" });

  // API Keys
  s.appendChild(el("div", { class: "cvt-settings-section-title" }, "API keys"));

  var apiGroup = el("div", { class: "group" });
  var apiHeader = el("div", { class: "cvt-settings-row" });
  apiHeader.appendChild(el("span", { class: "cvt-settings-label" }, "Civitai API Key"));
  var apiBadge = el("span", { class: "cvt-settings-badge" }, "not set");
  apiHeader.appendChild(apiBadge);
  apiGroup.appendChild(apiHeader);
  apiGroup.appendChild(el("div", { class: "cvt-settings-hint" }, "Required for private/gated models. Get one at civitai.com/user/account \u2192 API Keys. Starts with civitai_"));
  var apiIn = el("input", { type: "password", placeholder: "Paste your Civitai API key\u2026", autocomplete: "off" });
  apiGroup.appendChild(apiIn);
  var apiBtns = el("div", { class: "cvt-settings-btns" });
  var apiSaveBtn = el("button", { class: "cvt-btn cvt-btn-xs", type: "button", title: "Save Civitai API key" }, "Save");
  var apiShowBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", type: "button",
    "aria-label": "Show Civitai API key" }, "Show");
  var apiClearBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", type: "button",
    title: "Remove saved Civitai API key", "aria-label": "Remove saved Civitai API key" }, "Clear");
  apiBtns.appendChild(apiSaveBtn); apiBtns.appendChild(apiShowBtn); apiBtns.appendChild(apiClearBtn);
  apiGroup.appendChild(apiBtns);
  var apiStatus = el("div", { class: "cvt-settings-status" });
  apiGroup.appendChild(apiStatus);
  s.appendChild(apiGroup);

  var hfGroup = el("div", { class: "group" });
  var hfHeader = el("div", { class: "cvt-settings-row" });
  hfHeader.appendChild(el("span", { class: "cvt-settings-label" }, "Hugging Face token"));
  var hfBadge = el("span", { class: "cvt-settings-badge" }, "not set");
  hfHeader.appendChild(hfBadge);
  hfGroup.appendChild(hfHeader);
  hfGroup.appendChild(el("div", { class: "cvt-settings-hint" }, "For private/gated repos. Get one at huggingface.co/settings/tokens"));
  var hfIn = el("input", { type: "password", placeholder: "Paste your HF token\u2026", autocomplete: "off" });
  hfGroup.appendChild(hfIn);
  var hfBtns = el("div", { class: "cvt-settings-btns" });
  var hfSaveBtn = el("button", { class: "cvt-btn cvt-btn-xs", type: "button", title: "Save Hugging Face token" }, "Save");
  var hfShowBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", type: "button",
    "aria-label": "Show Hugging Face token" }, "Show");
  var hfClearBtn = el("button", { class: "cvt-btn ghost cvt-btn-xs", type: "button",
    title: "Remove saved Hugging Face token", "aria-label": "Remove saved Hugging Face token" }, "Clear");
  hfBtns.appendChild(hfSaveBtn); hfBtns.appendChild(hfShowBtn); hfBtns.appendChild(hfClearBtn);
  hfGroup.appendChild(hfBtns);
  var hfStatus = el("div", { class: "cvt-settings-status" });
  hfGroup.appendChild(hfStatus);
  s.appendChild(hfGroup);

  // Preferences
  s.appendChild(el("div", { class: "cvt-settings-section-title" }, "Preferences"));
  var prefsGroup = el("div", { class: "group" });
  var cbMeta = el("input", { type: "checkbox" });
  var cbPrev = el("input", { type: "checkbox" });
  var cbHash = el("input", { type: "checkbox" });
  var cbNsfwBlur = el("input", { type: "checkbox" });
  cbNsfwBlur.onchange = function() {
    window.__nsfwBlurEnabled = cbNsfwBlur.checked;
    if (typeof window.__cvtReapplyBlur === "function") window.__cvtReapplyBlur();
  };
  // Which bands get blurred — Off / R+ (default) / X+ / XXX
  var blurSel = buildBlurThresholdSelect(window.__nsfwBlurLevel || DEFAULT_BLUR_THRESHOLD);
  blurSel.onchange = function() {
    window.__nsfwBlurLevel = blurSel.value;
    if (typeof window.__cvtReapplyBlur === "function") window.__cvtReapplyBlur();
  };
  var cbCompact = el("input", { type: "checkbox" });
  cbCompact.onchange = function() { if (cbCompact.checked) S.root.classList.add("compact"); else S.root.classList.remove("compact"); };
  [[cbMeta,"Save .civitai.json metadata alongside models"],
   [cbPrev,"Save preview images alongside models"],
   [cbHash,"Verify SHA-256 hash after download"],
   [cbNsfwBlur,"Blur NSFW images (R / X / XXX) in cards and previews"],
   [cbCompact,"Compact grid (smaller cards, more columns)"]].forEach(function(item) {
    var kids = [item[0], el("span", {}, item[1])];
    if (item[0] === cbCompact) {
      // Show the layout the toggle will apply: two panes when off, three when on.
      var gridIc = svgIcon("grid-normal", 14);
      if (gridIc) {
        gridIc.classList.add("cvt-grid-mark");
        cbCompact.addEventListener("change", function() {
          var next = svgIcon(cbCompact.checked ? "grid-compact" : "grid-normal", 14);
          if (!next || !gridIc.parentNode) return;
          next.classList.add("cvt-grid-mark");
          gridIc.parentNode.replaceChild(next, gridIc);
          gridIc = next;
        });
        kids.unshift(gridIc);
      }
    }
    prefsGroup.appendChild(el("label", { class: "cvt-settings-toggle" }, kids));
  });
  // Blur threshold + band legend
  prefsGroup.appendChild(el("div", { class: "cvt-settings-row", style: { marginTop:"6px" } },
    el("span", { class: "cvt-settings-label" }, "Blur content rated"),
    blurSel));
  prefsGroup.appendChild(el("div", { class: "cvt-settings-hint" },
    "Only the NSFW bands (X = graphic nudity, XXX = overtly sexual) are blurred by default. " +
    "R (mature) is flagged with a red badge but stays visible — pick \u201cR and up\u201d to blur it too."));
  // Image quality - the biggest single lever on how much data a page of
  // results costs and how fast it appears on a slow connection.
  var iqSel = el("select");
  [{ v: "saver", l: "\uD83D\uDCC9 Data saver \u2014 smallest, fastest" },
   { v: "balanced", l: "\u2696\uFE0F Balanced (default)" },
   { v: "high", l: "\uD83D\uDD0D High quality \u2014 largest files" }].forEach(function(o) {
    iqSel.appendChild(el("option", { value: o.v }, o.l));
  });
  iqSel.value = S.settings.imageQuality || "balanced";
  iqSel.onchange = function() {
    _setImageQuality(iqSel.value);
    S.settings.imageQuality = iqSel.value;
  };
  prefsGroup.appendChild(el("div", { class: "cvt-settings-row", style: { marginTop:"6px" } },
    el("span", { class: "cvt-settings-label" }, "Image quality"), iqSel));
  prefsGroup.appendChild(el("div", { class: "cvt-settings-hint" },
    "Size of every card, gallery and lightbox image. Balanced \u2192 24 KB per card " +
    "thumbnail and 114 KB per lightbox image; Data saver \u2192 12 KB and 52 KB. " +
    "The untouched original (~840 KB) is always one click away in the lightbox."));

  var legend = el("div", { class: "cvt-band-legend" });
  CONTENT_BANDS.forEach(function(b) {
    legend.appendChild(el("span", { class: "cvt-band-chip", title: b.id + " \u2014 " + b.label + "\n" + b.blurb, style: { borderColor: b.color } },
      el("i", { style: { background: b.color } }), b.id, el("em", {}, b.label)));
  });
  prefsGroup.appendChild(legend);
  s.appendChild(prefsGroup);

  // Network
  s.appendChild(el("div", { class: "cvt-settings-section-title" }, "Network"));
  var netGroup = el("div", { class: "group" });
  netGroup.appendChild(el("div", { class: "cvt-settings-row" }, el("span", { class: "cvt-settings-label" }, "Civitai API Domain"), el("span", { class: "cvt-settings-hint", style:{fontSize:"10px"} }, "Switch if main domain is blocked")));
  var baseSel = el("select");
  [{v:"civitai.com",l:"civitai.com (default)"},{v:"civitai.red",l:"civitai.red (mirror)"},{v:"civitai.work",l:"civitai.work (mirror)"}].forEach(function(b) { baseSel.appendChild(el("option", { value: b.v }, b.l)); });
  netGroup.appendChild(baseSel);
  baseSel.onchange = function() { S.settings.domain = baseSel.value; };
  s.appendChild(netGroup);

  // Downloads: where files go, and what happens once they land
  s.appendChild(el("div", { class: "cvt-settings-section-title" }, "Downloads"));
  var dlGroup = el("div", { class: "group" });

  var tplIn = el("input", { type: "text", placeholder: "e.g. {creator}/{model}/{version}" });
  tplIn.value = S.settings.nameTemplate || "";
  var tplPrev = el("div", { class: "cvt-settings-hint" }, _nameTemplatePreview(tplIn.value));
  tplIn.oninput = function() { tplPrev.textContent = _nameTemplatePreview(tplIn.value); };
  dlGroup.appendChild(el("div", { class: "cvt-settings-row" },
    el("span", { class: "cvt-settings-label" }, "Naming template")));
  dlGroup.appendChild(tplIn);

  var tplPresets = el("div", { class: "cvt-tpl-presets" });
  [{ v: "{creator}/{model}/{version}", l: "By creator" },
   { v: "{type}/{model}/{version}", l: "By type" },
   { v: "{base_model}/{model}/{version}", l: "By base model" },
   { v: "{model}/{version}", l: "By model" },
  ].forEach(function(p) {
    tplPresets.appendChild(el("button", { class: "cvt-btn ghost", onclick: function() {
      tplIn.value = p.v;
      tplPrev.textContent = _nameTemplatePreview(p.v);
      S.settings.nameTemplate = p.v;
      _saveDownloadPrefs({ name_template: p.v });
    } }, p.l));
  });
  tplPresets.appendChild(el("button", { class: "cvt-btn ghost", onclick: function() {
    tplIn.value = "";
    tplPrev.textContent = _nameTemplatePreview("");
    S.settings.nameTemplate = "";
    _saveDownloadPrefs({ name_template: "" });
  } }, "None"));
  dlGroup.appendChild(tplPresets);
  dlGroup.appendChild(el("div", { class: "cvt-tpl-demo" }, tplPrev));
  dlGroup.appendChild(el("div", { class: "cvt-settings-hint" },
    "Where downloads land. Placeholders: " + NAME_TEMPLATE_VARS.map(function(k) {
      return "{" + k + "}";
    }).join(" ") + ". Everything before the last / becomes the folder, the rest " +
    "the file name; the extension is kept automatically. Saved as you type."));
  var tplSaveTimer = null;
  tplIn.onchange = function() {
    S.settings.nameTemplate = tplIn.value;
    if (tplSaveTimer) clearTimeout(tplSaveTimer);
    tplSaveTimer = setTimeout(function() {
      tplSaveTimer = null;
      _saveDownloadPrefs({ name_template: tplIn.value });
    }, 400);
  };

  var cbRefresh = el("input", { type: "checkbox", checked: S.settings.refreshAfterDownload !== false });
  cbRefresh.onchange = function() {
    S.settings.refreshAfterDownload = cbRefresh.checked;
    _saveDownloadPrefs({ refresh_after_download: cbRefresh.checked });
  };
  dlGroup.appendChild(el("div", { class: "cvt-settings-row",
      style: { marginTop: "6px", justifyContent: "flex-start", gap: "8px" } },
    cbRefresh, el("span", { class: "cvt-settings-label" },
      "Refresh ComfyUI's model lists after a download")));
  dlGroup.appendChild(el("div", { class: "cvt-settings-hint" },
    "ComfyUI caches its model lists, so a file that has just landed does not " +
    "appear in any dropdown until they are refreshed. On by default."));

  s.appendChild(dlGroup);

  // Quick Actions
  s.appendChild(el("div", { class: "cvt-settings-section-title" }, "Quick actions"));
  var qaGroup = el("div", { class: "group" });
  var qaGrid = el("div", { class: "cvt-settings-actions-grid" });
  [["Refresh nodes","Reload all node model dropdowns",function(){try{var r=app.refreshComboInNodes&&app.refreshComboInNodes();Promise.resolve(r).then(function(){_toast("Nodes refreshed","ok")}).catch(function(e){_toast("Error: "+(e&&e.message||e),"error")});}catch(e){_toast("Error: "+e.message,"error")}}]].forEach(function(a){
    var card = el("div",{class:"cvt-settings-action-card",onclick:a[2]});
    card.appendChild(el("div",{class:"cvt-settings-action-title"},a[0]));
    card.appendChild(el("div",{class:"cvt-settings-action-desc"},a[1]));
    qaGrid.appendChild(card);
  });
  qaGroup.appendChild(qaGrid);
  s.appendChild(qaGroup);

  // Bottom buttons
  var actionBar = el("div",{class:"cvt-settings-bottom"});
  var saveBtn = el("button",{class:"cvt-btn",type:"button"},"Save all settings");
  var testBtn = el("button",{class:"cvt-btn ghost",type:"button"},"Test connection");
  var clearCacheBtn = el("button",{class:"cvt-btn ghost",type:"button"},"Clear cache");
  actionBar.appendChild(saveBtn); actionBar.appendChild(testBtn); actionBar.appendChild(clearCacheBtn);
  s.appendChild(actionBar);
  var sStatus = el("div",{class:"cvt-settings-status",style:{textAlign:"center",marginTop:"6px"}});
  s.appendChild(sStatus);
  pane.appendChild(s);

  // Load settings
  _api("/civitai/settings").then(function(cfg){
    baseSel.value = (cfg.network_choice||"com")==="com"?"civitai.com":(cfg.network_choice==="work"?"civitai.work":"civitai.red");
    cbMeta.checked = cfg.save_metadata!==false;
    cbPrev.checked = cfg.save_preview!==false;
    cbHash.checked = cfg.verify_sha256!==false;
    cbNsfwBlur.checked = cfg.nsfw_blur!==false;
    window.__nsfwBlurEnabled = cfg.nsfw_blur!==false;
    window.__nsfwBlurLevel = cfg.nsfw_blur_level || DEFAULT_BLUR_THRESHOLD;
    blurSel.value = window.__nsfwBlurLevel;
    cbCompact.checked = cfg.compact_grid===true;
    iqSel.value = cfg.image_quality || "balanced";
    if(cfg.has_api_key){apiBadge.className="cvt-settings-badge active";apiBadge.textContent="connected";}
    if(cfg.has_token){hfBadge.className="cvt-settings-badge active";hfBadge.textContent="connected";}
  }).catch(function(){});

  function _setShowBtn(btn, input, who) {
    var show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.textContent = show ? "Hide" : "Show";
    btn.setAttribute("aria-label", (show ? "Hide " : "Show ") + who);
  }
  apiShowBtn.onclick=function(){_setShowBtn(apiShowBtn, apiIn, "Civitai API key");};
  hfShowBtn.onclick=function(){_setShowBtn(hfShowBtn, hfIn, "Hugging Face token");};
  apiSaveBtn.onclick=function(){var v=apiIn.value.trim();if(!v){apiStatus.innerHTML="<span class='cvt-st-err'>Paste a key first.</span>";return;}apiSaveBtn.disabled=true;apiStatus.innerHTML="<span class='cvt-st-mute'>Saving\u2026</span>";_cache.del("/civitai/settings");_api("/civitai/settings",{method:"POST",body:JSON.stringify({api_key:v})}).then(function(r){apiIn.value="";if(r.has_api_key){apiBadge.className="cvt-settings-badge active";apiBadge.textContent="connected";}apiStatus.innerHTML=r.has_api_key?"<span class='cvt-st-ok'>\u2713 API key saved</span>":"<span class='cvt-st-warn'>Key cleared</span>";}).catch(function(e){apiStatus.innerHTML="<span class='cvt-st-err'>Error: "+e.message+"</span>";}).then(function(){apiSaveBtn.disabled=false;});};
  apiClearBtn.onclick=function(){if(!confirm("Remove the saved Civitai API key?"))return;_api("/civitai/settings",{method:"POST",body:JSON.stringify({api_key:""})}).then(function(){apiIn.value="";apiBadge.className="cvt-settings-badge";apiBadge.textContent="not set";apiStatus.innerHTML="<span class='cvt-st-warn'>Key removed</span>";}).catch(function(e){apiStatus.innerHTML="<span class='cvt-st-err'>Error: "+e.message+"</span>";});};
  apiIn.onkeydown=function(e){if(e.key==="Enter")apiSaveBtn.click();};
  hfSaveBtn.onclick=function(){var v=hfIn.value.trim();if(!v){hfStatus.innerHTML="<span class='cvt-st-err'>Paste a token first.</span>";return;}hfSaveBtn.disabled=true;hfStatus.innerHTML="<span class='cvt-st-mute'>Saving\u2026</span>";_api("/civitai/hf/token",{method:"POST",body:JSON.stringify({token:v})}).then(function(r){hfIn.value="";if(r.has_token){hfBadge.className="cvt-settings-badge active";hfBadge.textContent="connected";}hfStatus.innerHTML=r.has_token?"<span class='cvt-st-ok'>\u2713 Token saved</span>":"<span class='cvt-st-warn'>Token cleared</span>";}).catch(function(e){hfStatus.innerHTML="<span class='cvt-st-err'>Error: "+e.message+"</span>";}).then(function(){hfSaveBtn.disabled=false;});};
  hfClearBtn.onclick=function(){if(!confirm("Remove the saved HF token?"))return;_api("/civitai/hf/token",{method:"POST",body:JSON.stringify({token:""})}).then(function(){hfIn.value="";hfBadge.className="cvt-settings-badge";hfBadge.textContent="not set";hfStatus.innerHTML="<span class='cvt-st-warn'>Token removed</span>";}).catch(function(e){hfStatus.innerHTML="<span class='cvt-st-err'>Error: "+e.message+"</span>";});};
  hfIn.onkeydown=function(e){if(e.key==="Enter")hfSaveBtn.click();};
  saveBtn.onclick=function(){saveBtn.disabled=true;sStatus.innerHTML="<span class='cvt-st-mute'>Saving\u2026</span>";var body={network_choice:baseSel.value==="civitai.red"?"red":baseSel.value==="civitai.work"?"work":"com",save_metadata:cbMeta.checked,save_preview:cbPrev.checked,verify_sha256:cbHash.checked,nsfw_blur:cbNsfwBlur.checked,nsfw_blur_level:blurSel.value,compact_grid:cbCompact.checked,image_quality:iqSel.value,theme:S.root.classList.contains("light")?"light":"dark"};S.settings.saveMeta=cbMeta.checked;S.settings.savePrev=cbPrev.checked;S.settings.verifySha=cbHash.checked;S.settings.nsfwBlur=cbNsfwBlur.checked;window.__nsfwBlurLevel=blurSel.value;_cache.del("/civitai/settings");_api("/civitai/settings",{method:"POST",body:JSON.stringify(body)}).then(function(){sStatus.innerHTML="<span class='cvt-st-ok'>\u2713 All settings saved</span>";_toast("Settings saved","ok");}).catch(function(e){sStatus.innerHTML="<span class='cvt-st-err'>Error: "+e.message+"</span>";}).then(function(){saveBtn.disabled=false;});};
  testBtn.onclick=function(){testBtn.disabled=true;sStatus.innerHTML="<span class='cvt-st-mute'>Testing\u2026</span>";_api("/civitai/ping").then(function(r){sStatus.innerHTML=r.has_api_key?"<span class='cvt-st-ok'>\u2713 Connected \u2014 API key recognised</span>":"<span class='cvt-st-warn'>Connected \u2014 no API key (public only)</span>";}).catch(function(e){sStatus.innerHTML="<span class='cvt-st-err'>\u2717 Failed: "+e.message+"</span>";}).then(function(){testBtn.disabled=false;});};
  clearCacheBtn.onclick=function(){clearCacheBtn.disabled=true;_api("/civitai/cache/clear",{method:"POST"}).then(function(r){_cache.clear();_toast("Cache cleared");sStatus.innerHTML="<span class='cvt-st-ok'>\u2713 Cache cleared</span>";}).catch(function(e){_toast("Clear failed: "+e.message,"error");}).then(function(){clearCacheBtn.disabled=false;});};
}

// ── 6. MOUNT ─────────────────────────────────────────────────────────
try {
app.registerExtension({
  name: "CivitaiHF.Browser",
  setup: function() {
    installSidebarLogo("civitai-hf", "Civitai");
    (function tryMount() {
      if (app.extensionManager && app.extensionManager.registerSidebarTab) {
        app.extensionManager.registerSidebarTab({
          id: "civitai-hf",
          icon: "pi pi-globe",
          title: "Civitai+HF",
          tooltip: "Civitai & Hugging Face Downloader",
          type: "custom",
          render: function(root) {
            root.innerHTML = "";
            try {
              root.appendChild(buildUI());
            } catch(e) {
              console.error("[CivitaiHF] buildUI error:", e);
              root.innerHTML = "<div style='color:#f88;padding:20px;font-size:12px;'>Extension error: " + e.message + "<br>Check browser console (F12) for details.</div>";
            }
          },
        });
        return true;
      }
      return false;
    })() || setTimeout(function() {
      (function tryMount() {
        if (app.extensionManager && app.extensionManager.registerSidebarTab) {
          app.extensionManager.registerSidebarTab({
            id: "civitai-hf",
            icon: "pi pi-globe",
            title: "Civitai+HF",
            tooltip: "Civitai & Hugging Face Downloader",
            type: "custom",
            render: function(root) {
              root.innerHTML = "";
              root.appendChild(buildUI());
            },
          });
          return true;
        }
        return false;
      })();
    }, 2000);
  },
});
} catch(initErr) { console.error("[CivitaiHF] Init error:", initErr); }
// Import content rating module
// Rating logic handled by rating.js (PG / PG-13 / R / X / XXX)
