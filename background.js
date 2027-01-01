// Holding the modifier key (Alt) starts a "walk": a menu opens on the current page
// and each press moves the selection. Releasing the key switches to that tab.
//
// Some pages can't host the menu: Chrome's own pages (such as New Tab), or a page
// while the cursor is in the address bar. From there we switch straight away and
// host the menu on the tab we land on. If that isn't possible either, there is no
// menu and the walk ends after this pause.
const TIMED_WALK_MS = 1500;
const REPLY_MS = 300; // how long to wait for a page to show the menu

const MAX_ROWS = 9;

// state.mru:  tab ids, most recent first (all windows)
// state.walk: the walk in progress, or null
//   order, index: the tabs in menu order, and the selected one
//   shown:        the tab on screen, which hosts the menu
//   top:          first visible row
//   timed:        true while no page is known to be watching for the key release
let state;

async function load() {
  state ??= (await chrome.storage.session.get("state")).state ?? { mru: [], walk: null };
}

// Run handlers one at a time so fast key presses can't interleave.
let queue = Promise.resolve();
function enqueue(fn) {
  queue = queue
    .then(async () => {
      await load();
      await fn();
      await chrome.storage.session.set({ state });
    })
    .catch(console.error);
  return queue;
}

function touch(tabId) {
  state.mru = [tabId, ...state.mru.filter((id) => id !== tabId)];
}

// The key was released: go to the selected tab.
async function commitWalk() {
  const walk = state.walk;
  if (!walk) return;
  cancelWalk();
  const target = walk.order[walk.index];
  if (target === walk.shown) return;
  touch(target);
  await chrome.tabs.update(target, { active: true });
}

function cancelWalk() {
  if (!state.walk) return;
  const { shown } = state.walk;
  touch(shown);
  state.walk = null;
  send(shown, { type: "hide" }).catch(() => {});
}

function send(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Tell the pages which key to watch, in case the shortcut was changed.
async function updateModifier() {
  const commands = await chrome.commands.getAll();
  const keys = commands.find((c) => c.name === "mru-older")?.shortcut ?? "";
  const modifier = /Alt|⌥/.test(keys) ? "Alt" : /Command|⌘/.test(keys) ? "Meta" : "Control";
  const saved = await chrome.storage.local.get("modifier");
  if (keys && saved.modifier !== modifier) await chrome.storage.local.set({ modifier });
}

async function step(direction) {
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  const active = tabs.find((t) => t.active);
  if (!active || tabs.length < 2) return;

  const open = new Set(tabs.map((t) => t.id));
  let walk = state.walk;
  const continuing =
    walk &&
    (!walk.timed || Date.now() - walk.time < TIMED_WALK_MS) &&
    walk.shown === active.id &&
    walk.order.every((id) => open.has(id));

  if (!continuing) {
    cancelWalk();
    if (direction < 0) return; // already on the current tab: nothing newer
    touch(active.id);
    // Tabs we haven't seen used yet go last, by Chrome's own timestamp.
    const known = state.mru.filter((id) => open.has(id));
    const unknown = tabs
      .filter((t) => !known.includes(t.id))
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
      .map((t) => t.id);
    walk = state.walk = {
      order: [...known, ...unknown],
      index: 0,
      top: 0,
      shown: active.id,
      pending: [],
      timed: true,
      start: Date.now(),
    };
  }

  walk.time = Date.now();
  // Stop at the starting tab; after the oldest tab, go round to the start.
  walk.index = Math.max(0, walk.index + direction) % walk.order.length;

  if (await showMenu(walk, tabs, true)) {
    walk.timed = false;
    return;
  }

  const target = walk.order[walk.index];
  if (target === walk.shown) return;
  walk.timed = true;
  walk.pending.push(target);
  try {
    await chrome.tabs.update(target, { active: true });
    walk.shown = target;
  } catch (e) {
    cancelWalk(); // tab closed, or tabs locked during a drag
    console.warn(e);
    return;
  }
  // The page may need a moment before it listens.
  for (let i = 0; i < 4; i++) {
    if (await showMenu(walk, tabs, false)) {
      walk.timed = false;
      return;
    }
    await sleep(50);
  }
}

// Icons come from Chrome's local icon store, so no site is contacted.
const icons = new Map(); // "page url + icon url" -> data URL

async function storedIcon(pageUrl) {
  const url = new URL(chrome.runtime.getURL("/_favicon/"));
  url.searchParams.set("pageUrl", pageUrl);
  url.searchParams.set("size", "32");
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  return "data:image/png;base64," + btoa(String.fromCharCode(...bytes));
}

const iconKey = (tab) => `${tab.url} ${tab.favIconUrl}`;

async function loadIcon(tab) {
  const key = iconKey(tab);
  if (icons.has(key)) return;
  let icon = await storedIcon(tab.url);
  // Some apps change address constantly; then the site's main icon is the best match.
  if (tab.favIconUrl && icon === (await storedIcon("http://no-such-page.invalid/"))) {
    icon = await storedIcon(new URL("/", tab.url).href);
  }
  if (icons.size > 500) icons.clear();
  icons.set(key, icon);
}

// Draws or updates the menu on the tab on screen. Resolves to false if that page
// can't host it. needFocus: only if the page has the keyboard, so it is sure to
// see the key release.
async function showMenu(walk, tabs, needFocus) {
  const { index, order, shown } = walk;
  // Scroll only when needed, keeping one more tab visible past the selection.
  const lowest = Math.max(0, order.length - MAX_ROWS);
  walk.top = Math.min(Math.max(walk.top, index - MAX_ROWS + 2), Math.max(0, index - 1), lowest);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const visible = order.slice(walk.top, walk.top + MAX_ROWS).map((id) => byId.get(id));
  const zoom = await chrome.tabs.getZoom(shown).catch(() => 1);

  const show = () =>
    send(shown, {
      type: "show",
      needFocus,
      scale: 1 / zoom, // same size on every site
      rows: visible.map((tab) => {
        let site = "";
        try {
          site = new URL(tab.url).hostname;
        } catch {}
        return { title: tab.title || tab.url || "Untitled", site, icon: icons.get(iconKey(tab)) };
      }),
      selected: index - walk.top,
      footer: order.length > MAX_ROWS ? `${index + 1} / ${order.length}` : "",
    }).catch(() => false);

  const allCached = visible.every((tab) => icons.has(iconKey(tab)));
  const ok = await Promise.race([show(), sleep(REPLY_MS).then(() => false)]);
  if (ok && !allCached) {
    // Not awaited: icons must not hold up the next key press.
    Promise.allSettled(visible.map(loadIcon)).then(() => {
      if (state.walk === walk && walk.index === index && walk.shown === shown) show();
    });
  }
  return ok;
}

chrome.commands.onCommand.addListener((command) => {
  if (command === "mru-older") enqueue(() => step(1));
  if (command === "mru-newer") enqueue(() => step(-1));
  enqueue(updateModifier);
});

chrome.runtime.onMessage.addListener(({ type, time }) => {
  enqueue(() => {
    // The press that began this walk can be reported late; it doesn't end it.
    if (type === "pressed" && time <= (state.walk?.start ?? 0)) return;
    return commitWalk();
  });
});

// Tabs that were already open don't get content.js until they are refreshed.
chrome.runtime.onInstalled.addListener(async () => {
  enqueue(updateModifier);
  for (const tab of await chrome.tabs.query({ discarded: false })) {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] })
      .catch(() => {}); // Chrome's own pages
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) =>
  enqueue(() => {
    const i = state.walk ? state.walk.pending.indexOf(tabId) : -1;
    if (i >= 0) {
      state.walk.pending.splice(i, 1); // caused by us, not the user
      return;
    }
    cancelWalk();
    touch(tabId);
  })
);

chrome.tabs.onRemoved.addListener((tabId) =>
  enqueue(() => {
    if (state.walk?.order.includes(tabId)) cancelWalk();
    state.mru = state.mru.filter((id) => id !== tabId);
  })
);

// Chrome can give a tab a new id, e.g. when it puts the tab to sleep.
chrome.tabs.onReplaced.addListener((newId, oldId) =>
  enqueue(() => {
    const swap = (ids) => ids.map((id) => (id === oldId ? newId : id));
    state.mru = swap(state.mru);
    if (state.walk) {
      state.walk.order = swap(state.walk.order);
      [state.walk.shown] = swap([state.walk.shown]);
    }
  })
);
