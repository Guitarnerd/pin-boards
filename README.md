# Pin Boards

A private, Pinterest-style board. Save image links into boards (folders) and browse them in a masonry grid. It runs as an Opera extension on your computer and as a home-screen web app on your Android phone. Both can share the same boards through a **private** GitHub repo that only you can see.

## Install in Opera

1. Open `opera://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `pin-boards` folder.
4. Pin the extension to the toolbar from the puzzle-piece (Extensions) menu so it's one click away.

After an update to these files, click the extension's **reload** (↻) button on `opera://extensions`.

## Sync between computer and phone

Boards are saved as `boards.json` in the private repo `Guitarnerd/pin-boards-data`. Images you upload from a device go in its `images/` folder.

1. Make a token: GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token.
   - Repository access: **Only select repositories** → `pin-boards-data`
   - Permissions → Repository → **Contents: Read and write**
2. In Pin Boards, click **Sync off — set up** in the sidebar. Enter `Guitarnerd/pin-boards-data`, paste the token, then **Save & sync**.
3. Do the same on the phone (you can reuse the same token).

The extension syncs a couple of seconds after every change and every 5 minutes. The phone app syncs when you open it, when you pin something, and every 5 minutes while it's open.

## On your phone (Android)

Open the hosted app in Chrome, then use ⋮ → **Add to Home screen** (or **Install app**). After that:

- **Share an image:** in Chrome, long-press a picture → **Share image** → **Pin Boards**. In Google Images, open the result first, then long-press the larger picture.
- **Share a link** to an image (or paste one) the same way.
- Tap a pin to see it large. Swipe to flip through, and use **Move** or **Delete** under it.
- The 📷 button next to the link box adds photos from your phone.

## Saving images on the computer

- **Right-click any image** on a web page → **Pin image to board** → pick a board, or **New board…**. The toolbar icon flashes ✓ when it's saved.
- **Toolbar popup:** paste one or more image links (one per line), pick a board, add an optional note, then **Pin it** (or Ctrl+Enter).
- **On a board page:** paste links into the box at the top, press **Ctrl+V** anywhere on the page to paste a link or a copied image, or drag images onto the page (from other tabs or from your computer).

## Browsing

- Click **Open my boards** in the popup.
- Hover a pin to see **Source** (the page it came from), **Copy link**, **Move…** and **✕** delete (with Undo).
- Drag a pin onto a board in the sidebar to move it.
- Click a pin to open it large. Use ← → to flip through, type a note under it, and press Esc to close.
- **Filter** searches notes and links.

## Backups

With sync on, GitHub keeps every version of `boards.json`, so nothing is lost if you remove the extension. Without sync, use **Export backup** in the sidebar now and then. **Import backup** merges a backup into what you already have.

Linked images are only links: if a site deletes an image, its pin will show "Image didn't load". Images uploaded from your devices are kept in the repo.

## Files

- Extension: `manifest.json`, `background.js`, `popup.*`
- Shared by both: `board.*`, `store.js` (local storage), `sync.js` (GitHub sync)
- Phone web app: `index.html`, `manifest.webmanifest`, `sw.js` (offline + Share menu), `share.*`
