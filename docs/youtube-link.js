// Shared by the homepage's phone layout (index.html) and the Mixtape page
// (m.html): turn whatever a person pasted or shared into a YouTube video id.
//
// What arrives is not always a clean URL. Android's share sheet often sends
// "Video title https://youtu.be/ID", people type "youtu.be/ID" without a
// scheme, and links carry tracking params (?si=...). So we scan each
// whitespace-separated token, add https:// when the scheme is missing, and
// accept only YouTube hosts.

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PATH_ID = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/;

/**
 * @param {unknown} raw  pasted or shared text
 * @returns {string | null}  the 11-character video id, or null
 */
export function parseVideoId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (VIDEO_ID.test(s)) return s;
  for (const token of s.split(/\s+/)) {
    const id = idFromLink(token.replace(/^[(<[{"']+/, '').replace(/[)>\]}"'.,;:!?]+$/, ''));
    if (id) return id;
  }
  return null;
}

/** @param {string} token */
function idFromLink(token) {
  if (!/youtu\.?be/i.test(token)) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(token) ? token : `https://${token}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.split('/')[1];
    return VIDEO_ID.test(id) ? id : null;
  }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  const v = u.searchParams.get('v');
  if (v && VIDEO_ID.test(v)) return v;
  return u.pathname.match(PATH_ID)?.[1] ?? null;
}

/** @param {string} id */
export const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

/** @param {string} id */
export const thumbnailUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

/**
 * Title and channel from YouTube's oEmbed endpoint (no API key, CORS-open).
 * @param {string} id
 * @returns {Promise<{title: string, author: string} | null>}  null when the
 *   video is private, deleted, or the network is down
 */
export async function fetchPreview(id) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(id))}`);
    if (!r.ok) return null;
    const j = await r.json();
    return { title: j.title || '', author: j.author_name || '' };
  } catch {
    return null;
  }
}
