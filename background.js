// A walk lasts until the modifier key (Alt) is released; content.js reports that.
// Chrome's own pages can't report it, so there a walk ends after this pause.
const TIMED_WALK_MS = 1500;

const MAX_ROWS = 9;

// state.mru:  tab ids, most recent first (all windows)
// state.walk: the walk in progress, or null. Tabs passed through during a
//             walk don't count as used; only the one you stop on does.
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

function endWalk() {
  if (!state.walk) return;
  const current = state.walk.order[state.walk.index];
  touch(current);
  state.walk = null;
  send(current, { type: "hide" }).catch(() => {});
}

function send(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
}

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
    walk.order[walk.index] === active.id &&
    walk.order.every((id) => open.has(id));

  if (!continuing) {
    if (direction < 0) return; // already on the current tab: nothing newer
    endWalk();
    touch(active.id);
    // Tabs we haven't seen used yet go last, by Chrome's own timestamp.
    const known = state.mru.filter((id) => open.has(id));
    const unknown = tabs
      .filter((t) => !known.includes(t.id))
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
      .map((t) => t.id);
    walk = state.walk = { order: [...known, ...unknown], index: 0, pending: [], start: Date.now() };
  }

  const n = walk.order.length;
  walk.time = Date.now();
  if (walk.index + direction < 0) {
    render(walk, tabs); // stop at the starting tab, just keep the list open
    return;
  }
  walk.index = (walk.index + direction) % n;
  const target = walk.order[walk.index];
  walk.pending.push(target);
  try {
    await chrome.tabs.update(target, { active: true });
    render(walk, tabs);
  } catch (e) {
    state.walk = null; // tab closed, or tabs locked during a drag
    console.warn(e);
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

// Not awaited: a slow page must not hold up the next key press.
async function render(walk, tabs) {
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const { index, time, order } = walk;
  // Keep the selected row near the top so the upcoming tabs are visible.
  const start = Math.max(0, Math.min(index - 2, order.length - MAX_ROWS));
  const visible = order.slice(start, start + MAX_ROWS).map((id) => byId.get(id));
  const toRow = (tab) => {
    const { title, url } = tab;
    let site = "";
    try {
      site = new URL(url).hostname;
    } catch {}
    return { title: title || url || "Untitled", site, icon: icons.get(iconKey(tab)) };
  };
  const show = () =>
    send(order[index], {
      type: "show",
      rows: visible.map(toRow),
      selected: index - start,
      above: start,
      below: order.length - start - visible.length,
    });
  const allCached = visible.every((tab) => icons.has(iconKey(tab)));
  const loading = Promise.allSettled(visible.map(loadIcon));
  walk.timed = true; // until the page confirms it is listening
  // Retry for a while: a sleeping tab has to reload first.
  while (state.walk === walk && walk.time === time && Date.now() - time < TIMED_WALK_MS) {
    try {
      await show(); // straight away, then again once new icons are ready
      if (walk.time === time) walk.timed = false;
      enqueue(() => {}); // save
      if (allCached) return;
      await loading;
      if (state.walk === walk && walk.time === time) await show();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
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
    endWalk();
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
    endWalk();
    touch(tabId);
  })
);

chrome.tabs.onRemoved.addListener((tabId) =>
  enqueue(() => {
    if (state.walk?.order.includes(tabId)) endWalk();
    state.mru = state.mru.filter((id) => id !== tabId);
  })
);

// Chrome can give a tab a new id, e.g. when it puts the tab to sleep.
chrome.tabs.onReplaced.addListener((newId, oldId) =>
  enqueue(() => {
    const swap = (ids) => ids.map((id) => (id === oldId ? newId : id));
    state.mru = swap(state.mru);
    if (state.walk) state.walk.order = swap(state.walk.order);
  })
);
