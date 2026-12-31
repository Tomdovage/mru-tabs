// Runs in every page and frame. Reports when the shortcut's modifier key is
// released, and (top frame only) draws the tab list.
(() => {
const TAG = "mru-tabs-overlay";
const MAX_ROWS = 9;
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

let host = null;
let watcher;

function hide() {
  clearInterval(watcher);
  host?.remove();
  host = null;
}

function show(items, index) {
  hide();
  host = document.createElement(TAG);
  // Closed shadow root: page scripts can't read your other tabs' titles.
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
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
    .box {
      box-sizing: border-box; width: min(520px, 90vw); padding: 8px;
      font: 14px/1.4 system-ui, sans-serif; color: var(--fg); background: var(--bg);
      border: 1px solid var(--edge); border-radius: 12px; box-shadow: 0 12px 40px #0006;
    }
    .row { display: flex; gap: 12px; align-items: baseline; padding: 8px 12px; border-radius: 8px; }
    .title { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .site { max-width: 40%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
            font-size: 12px; color: var(--dim); }
    .sel { background: var(--sel); color: #fff; }
    .sel .site { color: #fffc; }
    .more { padding: 4px 12px; font-size: 12px; color: var(--dim); }
  `);
  root.adoptedStyleSheets = [sheet];

  const add = (parent, className, text) => {
    const el = document.createElement("div");
    el.className = className;
    if (text !== undefined) {
      el.textContent = text;
      el.dir = "auto";
    }
    parent.append(el);
    return el;
  };

  // Keep the selected row near the top so the upcoming tabs are visible.
  const start = Math.max(0, Math.min(index - 2, items.length - MAX_ROWS));
  const end = Math.min(items.length, start + MAX_ROWS);
  const box = add(root, "box");
  if (start > 0) add(box, "more", `${start} more above`);
  for (let i = start; i < end; i++) {
    const row = add(box, i === index ? "row sel" : "row");
    add(row, "title", items[i].title);
    add(row, "site", items[i].site);
  }
  if (end < items.length) add(box, "more", `${items.length - end} more below`);

  document.documentElement.append(host);
  try {
    host.popover = "manual"; // top layer: above the page's own dialogs
    host.showPopover();
  } catch {}

  // If the keyboard is elsewhere (address bar, another app), this page will
  // never see the key release, so close after a short while instead.
  const shownAt = Date.now();
  watcher = setInterval(() => {
    if (Date.now() - shownAt > NO_FOCUS_MS && !document.hasFocus()) {
      hide();
      report("released");
    }
  }, 200);
}

document.addEventListener("visibilitychange", () => document.hidden && hide());
addEventListener("pointerdown", (e) => host && !holding(e) && report("released", e), true);

function holding(e) {
  return { Alt: e.altKey, Control: e.ctrlKey, Meta: e.metaKey }[modifier];
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "show") show(message.items, message.index);
  if (message.type === "hide") hide();
  respond(true);
});
})();
