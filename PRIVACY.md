# Privacy Policy

**Last updated:** December 27, 2026

## Overview

YouTube Playlist Search is a Chrome extension that replaces YouTube's "Save to playlist" picker with a searchable one covering every playlist you own. It fetches your playlists directly from YouTube and lets you save videos to them.

As of version 2.0.0 the extension adds nothing to YouTube's own page and reads no data out of it. Its interface is drawn in a private container of its own, and its data comes from YouTube's API rather than from the rendered page.

## Data Collection

This extension does **not** collect, store, transmit, or sell personal data to the extension developer or any third party. No analytics, tracking, or remote logging is performed. The extension developer does not operate a backend server, and the extension never sends the developer any of your data. (Removing the extension opens a web page; see the end of "Permissions".)

Your username, email, and profile photo are ignored. The extension reads only the playlist content, the YouTube session value, and the save-request signal described below. None of it is sent to the developer or any third party.

## External Services

The extension calls YouTube's internal "InnerTube" API (`https://www.youtube.com/youtubei/v1/*`) as a same-origin request from your open YouTube tab. It also loads playlist thumbnails from YouTube's image servers (`i.ytimg.com` and numbered hosts such as `i9.ytimg.com`), using the addresses YouTube returns. No data is sent to the extension developer. If you click "Rate extension", a new tab opens the extension's reviews page on the Chrome Web Store. The extension sends no playlist data, usage counters, or rating to that page. You choose whether to submit a review there.

## Authentication

The extension does **not** use OAuth, does **not** use `chrome.identity`, and does **not** obtain, store, or transmit any access tokens or refresh tokens.

Because InnerTube requests originate from a youtube.com page, your browser automatically attaches your existing YouTube session cookie — the same way it does when you click around YouTube normally. To satisfy InnerTube's authentication scheme, the extension reads the `SAPISID` cookie from `document.cookie` on the current YouTube tab and uses it to compute a short-lived `SAPISIDHASH` authentication header. The cookie value and the derived hash are only ever sent back to `youtube.com` itself as part of these same-origin API calls. They are never stored, logged, or transmitted anywhere else.

## How the extension knows you clicked Save

This is the one genuinely new behaviour in version 2.0.0, and it deserves to be described plainly rather than buried.

When you click "Save" on a YouTube video — from the player, from a `⋮` menu in a feed, from search results, anywhere — YouTube's own web app sends a request to its own server saying, in effect, "this user wants to save this video." The extension watches for **that specific request** and uses it as the signal to open its picker.

To do that, it installs a small script into the YouTube page itself (a `MAIN`-world content script, `intent-hook.js`) that wraps the browser's `fetch` and `XMLHttpRequest` functions. Concretely:

- It looks at requests to exactly two YouTube API paths: `/youtubei/v1/get_panel` and `/youtubei/v1/playlist/get_add_to_playlist`. Every other request on the page — video playback, comments, ads, search, sign-in, everything — is ignored and never inspected.
- For those two, it reads a **copy** of the request body (the original is always passed through untouched, so YouTube's own functionality is unaffected) and extracts at most four short fields: `panelId`, `params`, `continuation`, and `videoId`.
- Those four fields, and nothing else, are passed to the extension. YouTube's client-configuration blob — which contains identifiers like your visitor ID — is deliberately **not** forwarded, even though the script can see it.
- Nothing observed here is stored, and nothing leaves your browser.

Two honest consequences of this design:

1. **The page can see this script.** Code running in the `MAIN` world shares the page's environment, which means youtube.com could in principle detect that the extension is installed, or feed it a fake save request. The extension therefore treats everything crossing that boundary as untrusted, and the worst a forged message can achieve is opening the extension's own picker for a video of YouTube's choosing — something the page could equally do by navigating. The script is kept deliberately small and logic-free to keep that surface minimal.
2. **We tried to avoid it and could not.** The intended design used Chrome's `webRequest` permission, which does not require any page-world code. It does not work: YouTube sends these request bodies as a compressed stream, and Chrome hands streamed uploads to extensions with no readable content whatsoever. The permission was removed rather than kept as dead weight.

If you would rather the extension not observe anything at all, it works without this: the toolbar icon, the right-click menu, and `Alt`+`S` all open the same picker using only the page's URL. Those paths involve no observation of YouTube's requests.

## Local Processing and Storage

The extension reads the following from YouTube:

- **Playlist titles, IDs and video counts**, and whether a given video is already in a playlist — from InnerTube API responses only. Version 2.0.0 removed all reading of playlist data out of the rendered page.
- **The video ID you are trying to save**, from one of: YouTube's own save request (see "How the extension knows you clicked Save"), the URL of the tab, or the URL of a link you right-clicked.
- **YouTube's client configuration** (`INNERTUBE_CONTEXT`, the brand-channel session ID if you are acting as a channel, and which of your signed-in Google accounts the page is using), read from the page's own configuration script. This is what makes an API call from your session valid, and is the same configuration YouTube's own code uses. It is sent only back to YouTube.

All searching and filtering happens locally in your browser. So that the playlist picker opens instantly, the extension keeps the last list of your playlists (titles, video counts, privacy, thumbnail addresses, and the order YouTube lists them in) for the signed-in account in `chrome.storage.session`. That storage is held in memory only: it is never written to disk, never leaves your browser, and is erased when you quit the browser. It never includes which videos are in which playlist, your searches, or video IDs, and it is replaced by a fresh copy from YouTube every time the picker opens. No playlist titles, IDs, searches, or contents are written to persistent storage. The extension writes only display preferences and local review-prompt state to disk, as listed below.

## Permissions

The extension declares three Chrome API permissions in `manifest.json`:

- `scripting`: to dynamically register its content scripts when YouTube site access is allowed.
- `contextMenus`: to add a single "Save to playlist" item to the right-click menu on YouTube pages (links, videos and the page itself).
- `storage`: used for the in-memory playlist list, display preferences, local review-prompt state, and removal of records from earlier versions:
  - **Playlist list** (`chrome.storage.session`, memory only, cleared when the browser quits): the last list of your playlists for one signed-in account, so the picker opens without waiting.
  - **Display preferences** (`chrome.storage.local`): the sort order you last chose (for example "A → Z") and the privacy setting new playlists are created with (Private, Unlisted or Public). These are two fixed words, not playlist names, IDs or searches, and they never leave your browser.
  - **Review prompt** (`plsReview` in `chrome.storage.local`): a successful-save count capped at five, a usage-day count capped at three, and the first and latest save days. Days are UTC day numbers, not exact times. A flag prevents another prompt after the first request. These values contain no account, video, or playlist identifiers and never leave your browser. The extension cannot tell whether you submitted a review.

Runtime diagnostics are written only to the local DevTools console. They are not persisted, copied into the YouTube page DOM, or transmitted.

Site access is `https://www.youtube.com/*` only. Starting with version 2.0.8, this is a **required host permission**, requested through Chrome's installation consent. No separate permission step is needed on the welcome page. You can restrict site access later through Chrome's extension controls. The extension does not run on any other site, subdomain, or scheme.

A small service worker (`background.js`) registers content scripts, resolves save requests, and opens the welcome page on first install. It also maintains the local review-prompt state and allows content scripts to use `chrome.storage.session`. It never sees your playlist contents, cookies, or authentication headers. There is no toolbar popup.

When you remove the extension, Chrome opens `https://playlist.codyh.xyz/goodbye.html`, a page on the developer's website with a contact email address. The address is the same for everyone and carries no information about you or your use of the extension. The page has no scripts, analytics or cookies. As with any website visit, the site's host (Vercel) receives your IP address and browser details in order to serve it.

The extension does **not** request the `webRequest` permission. An earlier design used it to observe save requests; it was removed because Chrome cannot read the bodies of these particular requests at all, making the permission useless while still widening what the extension could see.

## Third-Party Code

**There is none.** Version 2.0.0 removed the last bundled dependency (MiniSearch, previously used for search ranking; the current search is a plain substring match over your own playlist titles). The extension is entirely first-party code. No remote executable code is loaded at runtime, and no third-party SDKs, analytics, or frameworks are used.

## On YouTube's Internal "InnerTube" API

The extension calls YouTube's internal InnerTube API (`https://www.youtube.com/youtubei/v1/*`) — the same API YouTube's own web UI uses. This is not a public, documented API, and Google may change or restrict it without notice.

Three honest implications of that choice:

1. **Reliability.** If YouTube changes the InnerTube surface or its authentication scheme, the extension will stop working until an update ships. It is designed to **fail closed**: when it cannot load your playlists it says so and does nothing, rather than falling back to reading YouTube's page. That fallback is what produced the misbehaviour in earlier versions — a search box appearing inside unrelated menus, lists changing length on their own — so it was removed deliberately, accepting a visible outage over a confusing one.
2. **Scope of access.** Every InnerTube call uses your existing logged-in YouTube session, same-origin, with the same authentication scheme YouTube's own web client uses. The extension does not gain any access you don't already have when you're logged into YouTube in your browser.
3. **No data goes to the developer.** Whatever the extension reads via InnerTube stays in your browser tab. The extension developer does not operate any server and does not receive any of your data.

We chose this design over the public YouTube Data API v3 because v3 requires OAuth, a Google Cloud project, and is subject to daily quotas — adding friction for users without changing what data is accessible.

## Changes

If this policy changes, the updated version will be posted on this page with a new "Last updated" date.

## Contact

Email: playlist@codyh.xyz
