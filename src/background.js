// Service worker: content-script lifecycle, onboarding, and the single
// intent-resolution path.
//
// L1 — intent, part 2 of 2: resolution. ONE code path, four entrypoints, zero DOM.
// Every signal — wherever it came from — is normalised into a single call to
// `dispatchIntent()`. There is deliberately no per-surface branching anywhere in this
// file: "saving from the home feed" is not a case we handle, it is one of the things
// that happens to produce the same observation as everything else. The decisions all
// live in lib/intent.js, which is pure and tested; this file owns only the effects.
//
// ─── WHY NO `webRequest` ───
// Earlier drafts observed intent with `chrome.webRequest.onBeforeRequest`. It cannot
// work: YouTube uploads these bodies as a **gzip stream**, and Chrome hands streamed
// uploads to webRequest as `requestBody: {error: "Unknown error."}` with no bytes at
// all. Verified on every save surface. So the listener could only ever tell us *that*
// a panel was fetched, never *which* one — and `get_panel` is generic, so firing blind
// on it is exactly how the 1.6.x extension ended up drawing itself inside unrelated
// menus. A permission that buys nothing and costs review scrutiny is not a fallback,
// it is a liability; MAIN-world observation (intent-hook.js) is the only path that
// reads these bodies, and the zero-DOM floor below is the real backstop.

import { YOUTUBE_ORIGIN, hasYouTubePermission, touchesYouTube } from './onboarding-state.js';
import { isAddToPlaylist, videoIdFromRequest, videoIdFromUrl, videoIdFromUrls } from './lib/intent.js';
import { createReviewTracker } from './lib/review.js';

const review = createReviewTracker(chrome.storage.local);

// ═══════════════════════ content-script registration ═══════════════════════

const HOOK_SCRIPT_ID = 'pls-intent-hook';
const SHEET_SCRIPT_ID = 'pls-save-sheet';

const REGISTRATIONS = [
  {
    // MAIN world, document_start: it must patch `fetch` before YouTube's own app
    // code captures a reference to it. (Unverified whether YouTube does capture one;
    // a hook injected late into an open tab is flagged to the user — see
    // injectIntoOpenTabs.) This is the only script we run in the page's
    // world, and it is deliberately dumb — observe, extract four fields, forward.
    id: HOOK_SCRIPT_ID,
    matches: [YOUTUBE_ORIGIN],
    js: ['intent-hook.js'],
    runAt: 'document_start',
    world: 'MAIN',
    allFrames: false,
    persistAcrossSessions: true,
  },
  {
    // content.bundle.js is the esbuild output of src/content.js + src/lib/*.js.
    // Don't reference src/content.js here — it uses ES module imports, which MV3
    // content scripts cannot resolve at load time.
    id: SHEET_SCRIPT_ID,
    matches: [YOUTUBE_ORIGIN],
    js: ['content.bundle.js'],
    runAt: 'document_idle',
    allFrames: false,
    persistAcrossSessions: true,
  },
];

// getRegisteredContentScripts + registerContentScripts is not atomic, so concurrent
// callers both see "not registered" and both try to register — the loser throws
// "Duplicate script ID". Coalesce into one in-flight promise.
/** @type {Promise<void> | null} */
let _registrationInFlight = null;

// Is what Chrome holds what this version defines: the same scripts, into the same
// pages and world, at the same moment? (Assumes
// getRegisteredContentScripts reports `js`, `matches`, `runAt` and `world` as they
// were registered. If it does not, this is simply false and the registrations are
// replaced, which is what every worker start did before.)
/** @param {Array<{id: string, js?: string[], matches?: string[], runAt?: string, world?: string}>} existing */
function registeredAsDefined(existing) {
  return existing.length === REGISTRATIONS.length && REGISTRATIONS.every((want) => {
    const have = existing.find((s) => s.id === want.id);
    return !!have &&
      String(have.js) === String(want.js) &&
      String(have.matches) === String(want.matches) &&
      have.runAt === want.runAt &&
      (have.world ?? 'ISOLATED') === (want.world ?? 'ISOLATED');
  });
}

async function reconcileContentScripts() {
  if (_registrationInFlight) return _registrationInFlight;
  _registrationInFlight = (async () => {
    try {
      const existing = await chrome.scripting.getRegisteredContentScripts();
      const granted = await hasYouTubePermission();
      // Already right: touch nothing. This runs on every worker start and every
      // welcome-page load, and replacing the registrations each time left a moment
      // with none registered. A YouTube page that loaded in it got neither script
      // and stayed dead until it was reloaded.
      if (granted && registeredAsDefined(existing)) return;
      // Otherwise replace the lot, with no id filter, on purpose: revoked access
      // means nothing may stay injected, and an upgrade must sweep registrations
      // from older versions too — `ytpf-youtube` from 1.6.x names
      // `vendor/minisearch.js` and `styles.css`, which no longer exist, so a
      // surviving 1.x registration fails to inject at all.
      if (existing.length) {
        await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
      }
      if (!granted) return;
      try {
        await chrome.scripting.registerContentScripts(REGISTRATIONS);
      } catch (err) {
        // Most common failure mode for contributors: cloned the repo, ran Load
        // unpacked, but forgot `npm install && npm run build`, so content.bundle.js
        // doesn't exist on disk. We can't fix that from here, but we CAN make it
        // loud instead of Chrome's default silence.
        const message =
          '[pls] Failed to register content scripts. If this is a dev install from ' +
          '`Load unpacked`, run `npm install && npm run build` in the repo root and ' +
          'click the reload icon. Underlying error: ' +
          (err && err.message ? err.message : String(err));
        console.error(message);
        throw err;
      }
    } finally {
      _registrationInFlight = null;
      void refreshActionAffordance();
    }
  })();
  return _registrationInFlight;
}

// ═══════════════════════ tabs that were already open ═══════════════════════
// A registration only runs on page loads that start after it. So after an install,
// an update, a re-enable or YouTube access being granted, every YouTube tab already
// open had no live content script: Save, the shortcuts, the toolbar icon and the
// right-click item all did nothing there until the tab was reloaded. (After an
// update or a re-enable the previous copy is still in the page, but it is cut off
// from the extension and can reach nothing.) So inject both scripts into those tabs.
//
// Both are safe to run in a page that already has them: intent-hook.js returns at
// once if a hook is installed, and content.js starts only if no live copy of this
// extension is running in the page. That is the whole guard, so this can run
// whenever a tab might be missing them, and a tab loading at the same moment that
// gets the registered copy as well ends up with one of each.
//
// Order matters per tab: the hook first, so it is listening when content.js pings
// it. A hook injected now is late (YouTube's app has loaded); it says so in its
// answer, and content.js tells the user if YouTube's Save may need a reload.

// "Already done in this extension lifetime". storage.session is cleared when the
// extension is disabled, reloaded or updated and when the browser restarts — exactly
// the moments open tabs lose their content script — and it survives the worker
// being stopped and restarted, which happens all the time and loses nothing.
const INJECTED_KEY = 'plsOpenTabsInjected';

/** @type {Promise<boolean> | null} */
let _injectionInFlight = null;

/** Inject into every open YouTube tab. False when there is no YouTube access. */
function injectIntoOpenTabs() {
  if (_injectionInFlight) return _injectionInFlight;
  _injectionInFlight = (async () => {
    try {
      await reconcileContentScripts();
      if (!(await hasYouTubePermission())) return false;
      const tabs = await chrome.tabs.query({ url: YOUTUBE_ORIGIN });
      // A discarded or unloaded tab has no page to inject into; it loads fresh when
      // it is next shown, and the registered scripts run then.
      const live = tabs.filter((t) => typeof t.id === 'number' && isYouTube(t.url) && !t.discarded && t.status !== 'unloaded');
      await Promise.all(live.map(async (tab) => {
        const target = { tabId: tab.id };
        for (const [file, world] of [['intent-hook.js', 'MAIN'], ['content.bundle.js', 'ISOLATED']]) {
          try {
            await chrome.scripting.executeScript({ target, files: [file], world });
          } catch (err) {
            // That tab stays without this script until it is reloaded. Say which.
            console.error(`[pls][sw] could not inject ${file} into open tab ${tab.id} (${tab.url}) — reloading that tab will fix it.`, err?.message ?? err);
          }
        }
      }));
      console.log(`[pls][sw] injected into ${live.length} open YouTube tab(s)`);
      await chrome.storage.session.set({ [INJECTED_KEY]: true });
      return true;
    } finally {
      _injectionInFlight = null;
    }
  })();
  return _injectionInFlight;
}

async function injectOncePerLifetime() {
  if ((await chrome.storage.session.get(INJECTED_KEY))[INJECTED_KEY]) {
    await reconcileContentScripts();
    return;
  }
  await injectIntoOpenTabs();
}

// ═══════════════════════ onboarding / welcome page ═══════════════════════

// Required YouTube access is normally granted at install, but Chrome's site
// controls can still withhold it. Keep recovery visible without opening nag tabs.
async function refreshActionAffordance() {
  try {
    const granted = await hasYouTubePermission();
    if (granted) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: 'Save this video to a playlist' });
      return;
    }
    // Name the blocked state; a quiet dot looks like an unread notification.
    await chrome.action.setBadgeText({ text: 'OFF' });
    await chrome.action.setBadgeBackgroundColor({ color: '#9a3412' });
    await chrome.action.setTitle({
      title: 'YouTube Playlist Search is OFF — click to restore YouTube access.\nChrome is blocking access to youtube.com.',
    });
  } catch (err) {
    // Badge APIs are cosmetic; never let them take the worker down.
    console.warn('[pls][sw] could not update the toolbar badge —', err?.message ?? err);
  }
}

function welcomeUrl() {
  return chrome.runtime.getURL('welcome.html');
}

/** @type {Promise<void> | null} */
let _welcomeInFlight = null;

function openOrFocusWelcome() {
  // Several explicit entrypoints can arrive before Chrome finishes creating a tab.
  if (_welcomeInFlight) return _welcomeInFlight;
  _welcomeInFlight = focusOrCreateWelcome().finally(() => { _welcomeInFlight = null; });
  return _welcomeInFlight;
}

async function focusOrCreateWelcome() {
  const url = welcomeUrl();
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['TAB'],
      documentUrls: [url],
    });
    const existing = contexts.find((c) => c.tabId !== undefined);
    if (existing) {
      await chrome.tabs.update(existing.tabId, { active: true });
      if (existing.windowId !== undefined) {
        await chrome.windows.update(existing.windowId, { focused: true });
      }
      return;
    }
  }
  await chrome.tabs.create({ url });
}

// ═══════════════════════ the one resolution path ═══════════════════════

/**
 * Every entry point resolves its own video (lib/intent.js) and hands the result here.
 * A hook intent is resolved from YouTube's request and nothing else; the toolbar, the
 * shortcut and the right-click item from the URLs the user pointed at, and they only
 * call this once they have an id.
 * @param {object} intent
 * @param {number} [intent.tabId]
 * @param {string} intent.source   how we came to believe a save was requested
 * @param {import('./lib/intent.js').Resolved} intent.r
 * @param {object} [intent.detail] what the signal carried, for the failure log
 */
async function dispatchIntent({ tabId, source, r, detail }) {
  if (typeof tabId !== 'number' || tabId < 0) {
    console.warn('[pls][sw] intent with no tab to deliver it to', { source });
    return;
  }
  if (!(await hasYouTubePermission())) {
    // Never turn a page-controlled hook message into an unsolicited setup tab.
    if (source !== 'hook') await openOrFocusWelcome();
    return;
  }

  if (r.videoId === null) {
    // YouTube asked for its Save panel and the request did not name a video where
    // every Save surface has put it. Saving to some other video (the tab's, or
    // another id in the blob) could write to the wrong one, so nothing opens, and
    // the user is told so in the tab. This log is the trail for fixing it.
    console.error(
      `[pls][sw] SAVE NOT OPENED — recognised a Save (source=${source}) but the request ` +
        `does not name its video where YouTube has always put it. The tab was told. Trail:`,
      { source, why: r.why, ...detail }
    );
    chrome.tabs
      .sendMessage(tabId, { type: 'SAVE_UNRESOLVED', source })
      .catch((e) => console.warn(`[pls][sw] could not tell the tab the Save failed — ${e.message}`));
    return;
  }

  // No duplicate guard here. The content script owns that rule and has the fact it
  // needs: it ignores a repeat only while a sheet for this video is open. A timer in
  // the worker could not tell a second request for one click from the user closing
  // the sheet and asking again, and swallowed the second.
  console.log(`[pls][sw] SAVE_INTENT ${r.videoId} — source=${source}, videoId from ${r.from}`);
  chrome.tabs
    .sendMessage(tabId, { type: 'SAVE_INTENT', videoId: r.videoId, source })
    .catch((e) =>
      console.warn(
        `[pls][sw] resolved ${r.videoId} but the tab has no content script to receive it ` +
          `(reload the tab if the extension was just installed/updated) — ${e.message}`
      )
    );
}

/**
 * Open the finder — the same sheet, searching every playlist, where a pick opens the
 * playlist. For the entrypoints that have no video to save: the toolbar icon, the
 * Save shortcut or the right-click item on a YouTube page without one, and the
 * dedicated find shortcut anywhere on YouTube.
 * @param {{id?: number} | undefined} tab
 * @param {string} source
 */
async function dispatchFind(tab, source) {
  if (typeof tab?.id !== 'number') return;
  if (!(await hasYouTubePermission())) {
    await openOrFocusWelcome();
    return;
  }
  console.log(`[pls][sw] FIND_INTENT — source=${source}`);
  chrome.tabs
    .sendMessage(tab.id, { type: 'FIND_INTENT', source })
    .catch((e) => console.warn(`[pls][sw] the tab has no content script to open the finder (reload it?) — ${e.message}`));
}

const isYouTube = (url) => typeof url === 'string' && url.startsWith('https://www.youtube.com/');

// ═══════════════ entrypoint 1: the MAIN-world hook, relayed by content.js ═══════════
// Primary. This is the only path that can read YouTube's request bodies.

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'REVIEW_SAVE' || msg?.type === 'REVIEW_CLAIM') {
    // Only our top-frame YouTube content script may record use; the MAIN-world
    // hook relay accepts PANEL_REQUEST only and cannot forward these messages.
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !isYouTube(sender.url) || !sender.tab) {
      return false;
    }
    review(msg.type === 'REVIEW_SAVE' ? 'save' : 'claim').then(
      (eligible) => sendResponse({ eligible }),
      (e) => {
        console.warn('[pls][sw] review state unavailable — skipping prompt', e);
        sendResponse({ eligible: false });
      },
    );
    return true;
  }
  // — welcome page —
  if (msg?.type === 'permissionGranted') {
    // Always answer. reconcileContentScripts() rethrows on a registration
    // failure, and an un-caught rejection here leaves the welcome page's
    // sendMessage hanging on a closed port with no error and no reply — the
    // user clicks "Grant access" and the page just sits there.
    reconcileContentScripts().then(
      () => sendResponse({ ok: true }),
      (err) => sendResponse({ ok: false, error: err?.message ?? String(err) }),
    );
    return true;
  }
  if (msg?.type === 'getPermissionState') {
    hasYouTubePermission().then((granted) => sendResponse({ granted }));
    return true;
  }

  // — intent relay —
  if (msg?.type === 'HOOK_READY') return false;
  if (msg?.type === 'PANEL_REQUEST') {
    if (!isAddToPlaylist(msg.path, msg.body)) {
      // get_panel is generic — the Ask/YouChat panel uses it too. Rejecting these is
      // correct behaviour, not a miss, so it stays quiet at log level.
      console.log('[pls][sw] panel request seen but it is not add-to-playlist, ignoring', {
        path: msg.path,
        panelId: msg.body?.panelId ?? '(none)',
      });
      return false;
    }
    // Resolved from the request alone. The tab's URL is not consulted: it is the
    // playing video, and the Save may be on a sidebar or playlist row.
    void dispatchIntent({
      tabId: sender.tab?.id,
      source: 'hook',
      r: videoIdFromRequest(msg.body),
      detail: { path: msg.path, bodyKeys: Object.keys(msg.body) },
    });
    return false;
  }
  return false;
});

// ═══════════════ entrypoints 2–4: the zero-DOM floor ══════════════════════════════
// URL structure only. These must keep working if YouTube changes everything. They
// have no request to read, so the URL the user pointed at is their real source.

async function onActionClicked(tab) {
  // Required host access can still be withheld through Chrome's site controls.
  if (!(await hasYouTubePermission())) {
    await openOrFocusWelcome();
    return;
  }
  // No video in the URL. On YouTube, there is still something to do: find a
  // playlist. Anywhere else, the welcome page is the honest answer; doing nothing
  // would read as a broken extension.
  if (!videoIdFromUrl(tab?.url)) {
    if (isYouTube(tab?.url)) dispatchFind(tab, 'toolbar');
    else await openOrFocusWelcome();
    return;
  }
  await dispatchIntent({ tabId: tab.id, source: 'toolbar', r: videoIdFromUrls({ pageUrl: tab.url }) });
}

chrome.action.onClicked.addListener((tab) => {
  void onActionClicked(tab);
});

const MENU_ID = 'pls-save-here';

function installMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create(
      {
        id: MENU_ID,
        title: 'Save to playlist (search all playlists)',
        contexts: ['link', 'video', 'page'],
        documentUrlPatterns: [YOUTUBE_ORIGIN],
      },
      () => {
        const err = chrome.runtime.lastError;
        if (err) console.warn('[pls][sw] context-menu entrypoint NOT installed —', err.message);
      }
    );
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  const r = videoIdFromUrls({ linkUrl: info.linkUrl, srcUrl: info.srcUrl, pageUrl: info.pageUrl });
  // The item is on every YouTube page, video or not. With nothing to save, it does
  // what the toolbar icon and the shortcut do there: find a playlist.
  if (r.videoId === null) {
    void dispatchFind(tab, 'context-menu');
    return;
  }
  void dispatchIntent({ tabId: tab?.id, source: 'context-menu', r });
});

chrome.commands?.onCommand.addListener(async (command) => {
  if (command !== 'open-save-sheet' && command !== 'find-playlist') return;
  // Without host access Chrome hides tab.url, so recover before URL routing.
  if (!(await hasYouTubePermission())) {
    await openOrFocusWelcome();
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (command === 'find-playlist' || (!videoIdFromUrl(tab.url) && isYouTube(tab.url))) {
    if (isYouTube(tab.url)) dispatchFind(tab, 'hotkey');
    return;
  }
  // The accelerator is global, so it fires on tabs with no video — and on tabs
  // that aren't YouTube at all. That is not a coverage gap, and routing it into
  // dispatchIntent would log one, poisoning the single signal reserved for real
  // holes. Same reasoning as onActionClicked().
  if (!videoIdFromUrl(tab.url)) {
    console.log('[pls][sw] hotkey pressed with no video in the URL — nothing to save here');
    return;
  }
  void dispatchIntent({ tabId: tab.id, source: 'hotkey', r: videoIdFromUrls({ pageUrl: tab.url }) });
});

// ═══════════════════════ lifecycle ═══════════════════════

chrome.runtime.onInstalled.addListener(async (details) => {
  // Pre-2.0 versions could persist modal HTML and playlist identifiers in these
  // records. Purge them even when YouTube access is revoked.
  // The last three were written by earlier versions but never read by anything.
  await chrome.storage.local.remove([
    'ytpfDiagnostics',
    'ytpf_registration_error',
    'onboarding.installWelcomeShown',
    'onboarding.permissionGranted',
    'pls_registration_error',
  ]);
  installMenu();
  if (details.reason === 'install') {
    await openOrFocusWelcome();
  }
  await reconcileContentScripts().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  installMenu();
  void reconcileContentScripts().catch(() => {});
});

// Access granted now: open YouTube tabs ran nothing of ours while it was withheld.
// (A tab that kept a live copy from before a revoke is left as it is by the guards.)
chrome.permissions.onAdded.addListener((permissions) => {
  if (touchesYouTube(permissions)) void injectIntoOpenTabs().catch(logInjectionFailure);
});

chrome.permissions.onRemoved.addListener((permissions) => {
  if (touchesYouTube(permissions)) {
    void reconcileContentScripts().catch(() => {});
  }
});

// The content script keeps the last playlist library in storage.session so the
// sheet opens instantly in any tab. That area is RAM-only and cleared when the
// browser quits, and content scripts may only reach it once the worker says so.
chrome.storage.session
  .setAccessLevel({ accessLevel: 'TRUSTED_AND_UNTRUSTED_CONTEXTS' })
  .catch((e) => console.warn('[pls][sw] session storage not shared with content scripts — the sheet will load uncached', e));

/** @param {any} err */
function logInjectionFailure(err) {
  console.error('[pls][sw] could not bring open YouTube tabs up — they work again once reloaded.', err?.message ?? err);
}

// Chrome opens this page when the user removes the extension. The URL is fixed and
// carries nothing about the user or their use (PRIVACY.md promises that). Chrome
// remembers it; setting it on every worker start covers updates as well as installs.
chrome.runtime
  .setUninstallURL('https://playlist.codyh.xyz/goodbye.html')
  .catch((e) => console.error('[pls][sw] uninstall page not set', e));

// Every worker start reconciles registrations; the first start of an extension
// lifetime (install, update, re-enable, browser start) also injects into open tabs.
void injectOncePerLifetime().catch(logInjectionFailure);
void refreshActionAffordance();

console.log(`[pls][sw] v${chrome.runtime.getManifest().version} — listeners registered (hook + toolbar + context menu + hotkey)`);
