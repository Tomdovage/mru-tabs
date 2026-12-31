# MRU Tabs

A Chrome extension that switches tabs in most-recently-used order.

| Shortcut | What it does |
|---|---|
| Hold **Alt**, press **Q** | Go to the previously used tab. Keep holding Alt and press Q again to go further back. |
| Hold **Alt**, press **Shift+Q** | Step back towards the tab you started from, and stop there. |

A list of your tabs, with their icons, stays on screen while you hold Alt. Tabs you only pass through don't count as used. Switching stays within the current window.

## Install

1. Download this repository (**Code → Download ZIP**) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder.

Requires Chrome 121 or later. Change the shortcuts at `chrome://extensions/shortcuts`.

## Limits

- Chrome doesn't allow the list on its own pages (`chrome://`, the Web Store). Switching works there, but going further back only works within 1.5 seconds of the last press.
- If the cursor is in the address bar of the tab you land on, the list closes after about 1.5 seconds.

## Permissions

Chrome warns that the extension can read and change data on all websites. It needs this to draw the list on pages and to notice when Alt is released. It reads only tab titles, addresses and icons, and sends nothing anywhere. Icons come from Chrome's local icon store.
