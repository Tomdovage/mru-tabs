# MRU Tabs

A Chrome extension that switches tabs in most-recently-used order.

| Shortcut | What it does |
|---|---|
| Hold **Alt**, press **Q** | Select the previously used tab. Press Q again to go further back. Release Alt to switch. |
| Hold **Alt**, press **Shift+Q** | Move the selection back towards the tab you started from, and stop there. |

A menu of your tabs, with their icons, stays in place while you hold Alt, and the tab changes only when you let go. A quick Alt+Q tap jumps to your previous tab. Switching stays within the current window.

## Install

1. Download this repository (**Code → Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder.

Requires Chrome 121 or later. Change the shortcuts at `chrome://extensions/shortcuts`.

## Limits

- Chrome doesn't let extensions draw on its own pages (New Tab, `chrome://`, the Web Store), or see Alt being released while the cursor is in the address bar. If you start from there, the first press switches straight away and the menu opens on the tab you land on.
- If that tab can't show the menu either, press Q again within 1.5 seconds to go further back.

## Privacy

**The extension makes no outbound connections and does not share any data.**

- It has no server, analytics, ads or third-party code.
- Tab titles, addresses and icons are used only to draw the menu, and never leave your browser.
- Icons come from Chrome's local icon store, not from the websites.
- The order of your recent tabs is kept in memory and is gone when you close Chrome. The only thing saved is which key (such as Alt) the shortcut uses.

## Permissions

Chrome warns that the extension can read and change data on all websites. It needs this to draw the menu on pages and to notice when Alt is released. It reads only tab titles, addresses and icons.
