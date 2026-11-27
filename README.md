# X Media Downloader

Firefox extension that can:

1. **Download** images and videos from your X (Twitter) **Bookmarks** or **Likes**
2. **Delete** all Bookmarks or Likes for the signed-in account

Download and delete are separate jobs and never run at the same time.

## Prerequisites

- [Node.js](https://nodejs.org/) 18+ (for building)
- Firefox 121 or newer
- An X account signed in in Firefox

## Build

From the repo root:

```bash
npm install
npm run build
```

The loadable extension is written to `dist/`.

For iterative development (rebuilds on change):

```bash
npm run watch
```

Optional typecheck:

```bash
npm run typecheck
```

## Install in Firefox (temporary add-on)

Temporary add-ons are the normal way to run this during development. They last until Firefox restarts.

1. Build the extension (`npm run build`).
2. In Firefox, open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select [`dist/manifest.json`](dist/manifest.json).
5. Confirm **X Media Downloader** appears under Temporary Extensions.

After each rebuild, click **Reload** next to the extension on that same debugging page (or remove and load `dist/manifest.json` again).

### Permissions

On first use Firefox may prompt for:

- Access to `x.com` / `twitter.com` / `twimg.com`
- Downloads

Allow these so the extension can read timeline responses, save media, and issue delete mutations.

## Running — download media

1. Sign in at [https://x.com](https://x.com) in Firefox.
2. Open the feed you want to export:
   - **Bookmarks:** [https://x.com/i/bookmarks](https://x.com/i/bookmarks)
   - **Likes:** `https://x.com/<your-handle>/likes`
3. Click the **X Media Downloader** toolbar icon.
4. Choose **Download media**, then **Bookmarks** or **Likes**.
5. Click **Start**.
   - The tab reloads once so the first GraphQL page is captured.
   - The extension auto-scrolls and queues media downloads.
6. Leave that tab open. Re-open the popup to watch progress.
7. When status shows **Completed**, the job is finished.

### Output location

Files go under your Firefox **Downloads** folder:

```text
Downloads/x-media/bookmarks/
Downloads/x-media/likes/
```

Filename pattern: `{tweetId}_{index}.{ext}` (example: `1234567890_0.jpg`).

- Images are fetched at original quality (`name=orig`).
- Videos use the highest-bitrate MP4 variant available.

## Running — delete all bookmarks or likes

This is a **separate** process from downloading. Stop any running download first (or wait until it completes).

1. Prefer downloading media first if you still want a local copy.
2. Open Bookmarks or Likes in Firefox (same URLs as above).
3. Open the extension popup.
4. Choose **Delete all entries**, then **Bookmarks** or **Likes**.
5. Click **Delete** and confirm the warning dialog.
6. Leave the tab open while it scrolls the feed and removes each entry via X’s GraphQL API.
7. When status shows **Completed**, the clear job is done.

Delete progress counters: **Found / Deleted / Failed / Queued**.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| “A job is already running” | Stop the current job, or wait until it completes, then start the other action. |
| Popup says open an x.com tab | Focus a tab on `x.com` or `twitter.com`, then Start again. |
| Path warning about Bookmarks/Likes | You’re on x.com but maybe not on `/i/bookmarks` or `/likes`. Navigate to the right URL; Start can still proceed. |
| Found stays at 0 | Reload the add-on after rebuild; hard-refresh the X tab; confirm you’re signed in; Start again so the interceptor arms before GraphQL loads. |
| Deletes fail | Stay signed in; keep the matching Bookmarks/Likes page open; X may rotate mutation IDs — retry after browsing the feed so auth headers are captured. |
| Downloads missing | Check Firefox Downloads settings (“Always ask you where to save files” can interrupt batch downloads). Look under `Downloads/x-media/…`. |
| Extension gone after Firefox restart | Temporary add-ons are cleared on quit — load `dist/manifest.json` again from `about:debugging`. |

## Notes

- Both jobs reuse the same GraphQL timeline interception and auto-scroll walker.
- Capture relies on X’s in-page GraphQL responses. If X changes those payloads, update [`src/content/media.ts`](src/content/media.ts).
- Delete uses `DeleteBookmark` / `UnfavoriteTweet` with session cookies; query IDs are learned from the page when possible, with built-in fallbacks.
- Keep the Bookmarks/Likes tab open until completion; don’t navigate away mid-job.
