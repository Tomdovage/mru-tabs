// Runs in every page and frame. Reports when the shortcut's modifier key is
// released, and (top frame only) draws the menu.
(() => {
const TAG = "mru-tabs-overlay";
const NO_FOCUS_MS = 1500;

let modifier = "Alt"; // "Alt", "Control" or "Meta", kept up to date by background.js
chrome.storage.local.get("modifier").then((v) => (modifier = v.modifier ?? modifier));
chrome.storage.onChanged.addListener((c) => (modifier = c.modifier?.newValue ?? modifier));

function report(type, event) {
  // When the key was really pressed, even if this page was slow to handle it.
  const time = Date.now() - (event ? performance.now() - event.timeStamp : 0);
  try {
    chrome.runtime.sendMessage({ type, time }).catch(() => {});
  } catch {} // the extension was reloaded; a newer copy of this script takes over
}

addEventListener("keyup", (e) => e.key === modifier && report("released", e), true);

// Safety net for a release no page saw: a new press means the old one ended.
addEventListener(
  "keydown",
  (e) => e.key === modifier && !e.repeat && report("pressed", e),
  true
);

if (window !== top) return;

let menu = null; // { host, rows, footer, shownAt, watcher, mouse }

function hide() {
  if (!menu) return;
  clearInterval(menu.watcher);
  menu.host.remove();
  menu = null;
}

function create(rowCount, hasFooter) {
  const host = document.createElement(TAG);
  // Closed shadow root: page scripts can't read your other tabs' titles.
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  // Sizes are in em so that the scale set below undoes the page's zoom level.
  // The short delay keeps the menu from flashing on a quick tap.
  sheet.replaceSync(`
    :host {
      all: initial !important; position: fixed !important; inset: 0 !important;
      width: 100vw !important; height: 100vh !important; display: flex !important;
      align-items: center !important; justify-content: center !important;
      pointer-events: none !important; z-index: 2147483647 !important;
      background: transparent !important;
      --bg: #fff; --fg: #1f2328; --dim: #636c76; --sel: #0b57d0; --edge: #0002;
    }
    @media (prefers-color-scheme: dark) {
      :host { --bg: #26282c; --fg: #e8eaed; --dim: #a3a9b1; --sel: #0b57d0; --edge: #fff3; }
    }
    @keyframes appear { from { visibility: hidden; } }
    .box {
      box-sizing: border-box; width: min(37em, 90vw); padding: .6em; line-height: 1.4;
      font-family: system-ui, sans-serif; color: var(--fg); background: var(--bg);
      border: 1px solid var(--edge); border-radius: .85em; box-shadow: 0 .85em 2.8em #0006;
      animation: appear 1ms 90ms backwards;
    }
    .row {
      box-sizing: border-box; height: 2.6em; display: flex; gap: .85em; align-items: center;
      padding: 0 .85em; border-radius: .6em;
    }
    .icon { width: 1.15em; height: 1.15em; flex: none; }
    .title { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .site { max-width: 40%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
            font-size: .85em; color: var(--dim); }
    .sel { background: var(--sel); color: #fff; }
    .sel .site { color: #fffc; }
    .footer { height: 1.8em; line-height: 1.8em; text-align: center; font-size: .85em; color: var(--dim); }
  `);
  root.adoptedStyleSheets = [sheet];

  const add = (parent, tag, className) => {
    const el = document.createElement(tag);
    el.className = className;
    parent.append(el);
    return el;
  };
  const box = add(root, "div", "box");
  const rows = Array.from({ length: rowCount }, () => {
    const row = add(box, "div", "row");
    const icon = add(row, "canvas", "icon");
    icon.width = icon.height = 32;
    const title = add(row, "div", "title");
    const site = add(row, "div", "site");
    title.dir = site.dir = "auto";
    return { row, icon, title, site };
  });
  const footer = hasFooter ? add(box, "div", "footer") : null;

  document.documentElement.append(host);
  try {
    host.popover = "manual"; // top layer: above the page's own dialogs
    host.showPopover();
  } catch {}

  // If the keyboard is elsewhere (address bar, another app), this page will
  // never see the key release, so finish after a short while instead.
  const watcher = setInterval(() => {
    if (Date.now() - menu.shownAt > NO_FOCUS_MS && !document.hasFocus()) finish();
  }, 200);

  menu = { host, box, rows, footer, watcher, mouse: null };
}

function show({ rows, selected, footer, scale }) {
  if (menu && (menu.rows.length !== rows.length || !menu.footer !== !footer)) hide();
  if (!menu) create(rows.length, Boolean(footer));
  menu.shownAt = Date.now();
  menu.box.style.fontSize = `${14 * scale}px`;
  // Update in place, touching only what changed, so nothing flickers.
  rows.forEach(({ title, site, icon }, i) => {
    const el = menu.rows[i];
    el.row.classList.toggle("sel", i === selected);
    if (el.title.textContent !== title) el.title.textContent = title;
    if (el.site.textContent !== site) el.site.textContent = site;
    if (el.dataUrl !== icon) {
      el.dataUrl = icon;
      drawIcon(el);
    }
  });
  if (footer) menu.footer.textContent = footer;
}

const bitmaps = new Map(); // data URL -> decoded icon

// Drawn on a canvas because many sites block added images.
async function drawIcon(el) {
  const { dataUrl } = el;
  if (dataUrl && !bitmaps.has(dataUrl)) {
    try {
      const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
      bitmaps.set(dataUrl, await createImageBitmap(new Blob([bytes], { type: "image/png" })));
    } catch {}
    if (el.dataUrl !== dataUrl) return; // the row shows another tab by now
  }
  const context = el.icon.getContext("2d");
  context.clearRect(0, 0, 32, 32);
  if (bitmaps.has(dataUrl)) context.drawImage(bitmaps.get(dataUrl), 0, 0, 32, 32);
}

function finish(event) {
  hide();
  report("released", event);
}

function holding(e) {
  return { Alt: e.altKey, Control: e.ctrlKey, Meta: e.metaKey }[modifier];
}

document.addEventListener("visibilitychange", () => document.hidden && hide());

// More safety nets for a release no page saw: using the mouse without the key held.
addEventListener("pointerdown", (e) => menu && !holding(e) && finish(e), true);
addEventListener(
  "mousemove",
  (e) => {
    if (!menu) return;
    // Chrome also sends made-up moves that never report the key as held, so
    // believe only a pointer that really moved.
    const at = `${e.screenX},${e.screenY}`;
    const moved = menu.mouse !== null && menu.mouse !== at;
    menu.mouse = at;
    if (moved && !holding(e)) finish(e);
  },
  true
);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "hide") hide();
  if (message.type === "show") {
    if (message.needFocus && !document.hasFocus()) return respond(false);
    show(message);
  }
  respond(true);
});
})();
