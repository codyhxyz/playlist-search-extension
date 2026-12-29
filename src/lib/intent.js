// L1 — intent, the pure half: "is this observation a save request, and for which video?"
//
// Every function here is a total function over plain data — no chrome.*, no DOM, no
// network — which is the entire reason it lives in its own module. The service worker
// owns the side effects; this owns the decisions, so the decisions can be tested.
// tests/intent.test.mjs exercises it directly.
//
// ─── WHAT THE LIVE CAPTURE ACTUALLY SAYS (2026-08-28, client 2.20260828.01.00) ───
//
// Every save surface that has a native affordance fires exactly one request:
//     POST /youtubei/v1/get_panel   {panelId:"PAadd_to_playlist", params:"<protobuf>"}
// Verified on: watch page ⋯→Save, home feed ⋮, search results ⋮, watch sidebar ⋮,
// channel /videos ⋮, playlist-page row ⋮, subscriptions feed ⋮, history ⋮, library ⋮.
// `playlist/get_add_to_playlist` is never called by the page. `get_panel` itself is
// GENERIC — the "Ask" panel uses it too — so the URL alone is not a safe trigger and
// `panelId` is the gate. Firing on the URL is precisely how the 1.6.x extension ended
// up rendering itself inside unrelated menus.
//
// Two findings that broke the previous implementation, both fixed here:
//
//  1. **`params` is sometimes percent-encoded.** When the protobuf length makes the
//     base64 padded, YouTube ships `...OA%3D%3D`, and `atob` *throws* on `%`. The feed
//     hits this and the watch page does not — which is the entire reason "it worked on
//     watch but not the feed". Decoding percent-decodes first.
//
//  2. **A fixed-offset regex over the blob was luck.** The real layout is field 111 →
//     field 1 = videoId, with an optional trailing field 5 that differs by surface
//     (present on watch, absent on feed). We walk the protobuf properly and read the
//     id from 111.1 and nowhere else. Another id-shaped field is not a second answer:
//     it could be a different video. If YouTube moves the id, the Save fails out loud
//     in the tab (background.js) instead of opening the sheet for a guess.

/** The one spelling of "11 chars of base64url"; every id regex below is built from it. */
const ID11 = '[A-Za-z0-9_-]{11}';

/** A YouTube video id: exactly 11 chars of base64url. */
export const VIDEO_ID = new RegExp(`^${ID11}$`);

/** YouTube's own semantic name for the add-to-playlist panel. Our gate. */
export const ADD_TO_PLAYLIST_PANEL = 'PAadd_to_playlist';

/** Where that panel's `params` names its video: field 111, then field 1 (2026-08-28). */
const PARAMS_VIDEO_FIELD = '111.1';

// Id-bearing URL paths: /shorts/<id>, /embed/<id>, /live/<id>, /v/<id>; and youtu.be/<id>.
const PATH_ID = new RegExp(`^/(?:shorts|embed|live|v)/(${ID11})`);
const SHORT_PATH_ID = new RegExp(`^/(${ID11})`);

// ───────────────────────── videoId from a URL ─────────────────────────
// The zero-DOM floor depends only on this: URL structure, nothing else.

/**
 * @param {unknown} url
 * @returns {string | null}
 */
export function videoIdFromUrl(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    const v = u.searchParams.get('v');
    if (v && VIDEO_ID.test(v)) return v;
    const m = u.pathname.match(PATH_ID);
    if (m) return m[1];
    if (/(^|\.)youtu\.be$/.test(u.hostname)) {
      const s = u.pathname.match(SHORT_PATH_ID);
      if (s) return s[1];
    }
  } catch {}
  return null;
}

// ───────────────────────── protobuf blob walking ─────────────────────────

/**
 * base64url, possibly percent-encoded, possibly unpadded -> bytes.
 * The percent-decode is the fix for the home-feed gap; see note 1 above.
 * Throws on garbage — callers treat a throw as "not a blob".
 * @param {string} s
 * @returns {Uint8Array}
 */
export function b64ToBytes(s) {
  let t = String(s);
  if (t.includes('%')) {
    try {
      t = decodeURIComponent(t);
    } catch {}
  }
  t = t.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  t += '='.repeat((4 - (t.length % 4)) % 4);
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Read one base-128 varint starting at `i`. Returns the value and the index just past
 * it, or null if it runs past 5 bytes (shift > 28) — which in a 32-bit reader means
 * we are not looking at a real protobuf, and protoFields stops walking. A varint cut
 * off by the end of the buffer is returned as-is; the caller's bounds checks catch it.
 * @param {Uint8Array} bytes
 * @param {number} i
 * @returns {{value: number, next: number} | null}
 */
function readVarint(bytes, i) {
  let value = 0;
  let shift = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    value |= (b & 0x7f) << shift;
    shift += 7;
    if (!(b & 0x80)) break;
    if (shift > 28) return null;
  }
  return { value, next: i };
}

/**
 * Minimal protobuf reader: yields every length-delimited field with its field path.
 * We only care about wire type 2; varints/fixed widths are skipped, not decoded.
 * @param {Uint8Array} bytes
 * @param {string} prefix
 * @param {number} depth
 */
export function* protoFields(bytes, prefix = '', depth = 0) {
  if (depth > 6) return;
  let i = 0;
  while (i < bytes.length) {
    const t = readVarint(bytes, i);
    if (!t) return;
    const tag = t.value;
    i = t.next;
    const field = tag >>> 3;
    const wire = tag & 7;
    const path = prefix + field;
    if (wire === 2) {
      const l = readVarint(bytes, i);
      if (!l) return;
      const len = l.value;
      i = l.next;
      if (len < 0 || i + len > bytes.length) return;
      const sub = bytes.subarray(i, i + len);
      i += len;
      yield { path, bytes: sub };
      yield* protoFields(sub, path + '.', depth + 1);
    } else if (wire === 0) {
      while (i < bytes.length && bytes[i++] & 0x80);
    } else if (wire === 5) i += 4;
    else if (wire === 1) i += 8;
    else return;
  }
}

/** @param {Uint8Array} b */
function ascii(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096));
  return s;
}

/**
 * Every videoId-shaped field inside a base64 protobuf blob, with its field path.
 * An empty list for a blob that does not decode.
 * @param {string} b64
 * @returns {Array<{id: string, path: string}>}
 */
export function idsInBlob(b64) {
  /** @type {Array<{id: string, path: string}>} */
  const found = [];
  let bytes;
  try {
    bytes = b64ToBytes(b64);
  } catch {
    return found;
  }
  for (const f of protoFields(bytes)) {
    const s = ascii(f.bytes);
    if (VIDEO_ID.test(s)) found.push({ id: s, path: f.path });
  }
  return found;
}

// ───────────────────────── the gate ─────────────────────────

/**
 * "Is this observation the user asking to save a video?" — semantic, not structural.
 * Two requests qualify: `get_panel` naming the add-to-playlist panel, which is what
 * every Save button sent on 2026-08-28, and `get_add_to_playlist`, whose path states
 * its purpose. Returning false for the Ask/YouChat panel is correct behaviour, not a
 * miss. (The add-to-playlist panel has no continuation token, 2026-08-28, so there is
 * no follow-up page request to recognise.)
 * @param {unknown} path
 * @param {any} body
 */
export function isAddToPlaylist(path, body) {
  if (!body || typeof body !== 'object') return false;
  if (body.panelId === ADD_TO_PLAYLIST_PANEL) return true;
  return typeof path === 'string' && path.includes('get_add_to_playlist');
}

// ───────────────────────── which video ─────────────────────────

/** A video and where it was read from, or null and why there was none. @typedef {{videoId: string | null, from?: string, why?: string}} Resolved */

/**
 * The video a Save request is for, read from the one place that request names it:
 *   get_panel {panelId: PAadd_to_playlist, params}  -> params, protobuf field 111.1
 *   get_add_to_playlist {videoIds: [id]}            -> its single entry (the endpoint
 *                                                      rejects any other count)
 * Nothing else is read. Not another id-shaped field, and not the tab's URL: YouTube's
 * Save is also on sidebar and playlist rows, so either can be a different video from
 * the one clicked. A request that does not name its video there resolves to null,
 * with what it did carry, so the caller can fail out loud.
 * @param {any} body  a request isAddToPlaylist() accepted
 * @returns {Resolved}
 */
export function videoIdFromRequest(body) {
  if (body.panelId === ADD_TO_PLAYLIST_PANEL) {
    if (typeof body.params !== 'string') return { videoId: null, why: 'get_panel with no params' };
    const hits = idsInBlob(body.params);
    const hit = hits.find((h) => h.path === PARAMS_VIDEO_FIELD);
    if (hit) return { videoId: hit.id, from: `params[field ${PARAMS_VIDEO_FIELD}]` };
    return {
      videoId: null,
      why: `params (${body.params.length} chars) has nothing at field ${PARAMS_VIDEO_FIELD}; ` +
        `id-shaped fields elsewhere: ${hits.map((h) => `${h.path}=${h.id}`).join(', ') || 'none'}`,
    };
  }
  const ids = Array.isArray(body.videoIds) ? body.videoIds : [];
  if (ids.length === 1 && typeof ids[0] === 'string' && VIDEO_ID.test(ids[0])) {
    return { videoId: ids[0], from: 'videoIds[0]' };
  }
  return { videoId: null, why: `get_add_to_playlist with videoIds ${JSON.stringify(ids)}` };
}

/**
 * The video for an entry point that has no request to read: the right-click item,
 * the toolbar icon and the Save shortcut. Each is about a URL the user pointed at:
 * the link right-clicked, then the media right-clicked, then the page itself.
 * @param {{linkUrl?: string, srcUrl?: string, pageUrl?: string}} at
 * @returns {Resolved}
 */
export function videoIdFromUrls({ linkUrl, srcUrl, pageUrl }) {
  for (const [from, url] of /** @type {const} */ ([['linkUrl', linkUrl], ['srcUrl', srcUrl], ['pageUrl', pageUrl]])) {
    const v = videoIdFromUrl(url);
    if (v) return { videoId: v, from };
  }
  return { videoId: null, why: 'no video id in the link, the media or the page URL' };
}
