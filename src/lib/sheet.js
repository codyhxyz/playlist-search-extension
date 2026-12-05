// L4 — UI. A surface we own outright, dressed as YouTube's own.
// Zero HTML-string sinks anywhere — YouTube enforces require-trusted-types-for
// 'script'. Every node is built with createElement / createElementNS /
// textContent / append. Nodes only, no exceptions.
//
// ── Direction ───────────────────────────────────────────────────────────────
// THESIS    YouTube's Save sheet, with a search field in it. 256 playlists means
//           you type, you don't scroll — so search remains the primary control.
//           The placeholder names the job ("Save to playlist") until the
//           library lands, then names the tool ("Search 256 playlists").
// WORLD     Not ours. Colours, type, spacing, radii, icons and hover washes are
//           measured off YouTube's own Save sheet and New-playlist dialog, in
//           both themes, and follow YouTube's theme (html[dark]) rather than the
//           OS. Nothing here should look like an extension. Colour appears only
//           where YouTube uses it: the error red, and the blue of an Undo.
// SEARCH    A query is words; a title matches when it holds all of them, in any
//           order, ignoring case and accents. The matched run of every word is
//           marked — in a palette this is the difference between a filter and a
//           search: you see *why* a row survived. Marking is achromatic (a
//           foreground wash), built from text nodes and spans, held back for
//           one-character words (they match everything, so the marks become
//           confetti), and mapped back through the fold per code point, so it
//           can neither drift nor split a surrogate pair.
// STATE     `member` is tri-state and mostly unknown — YouTube stops telling us
//           past ~200 playlists. So `undefined` and `false` render identically
//           and bare: an unmarked row claims nothing, it is simply a target.
//           Only `member === true` earns a mark and a removal path. Removal
//           requires a separate confirmation button so a double-click or key
//           repeat cannot delete anything — except Undo, which reverses the
//           save the user made a moment ago, and retrying a removal that was
//           already confirmed once and failed. Session events use the same
//           state slot: a word in the row's subtitle beside YouTube's bookmark
//           (filled when the video is in the playlist), so colour is never the
//           sole carrier. The words are Saved, Removed, Retry and Retry remove;
//           membership has no word, the filled bookmark says it. Writes are
//           optimistic, so an in-flight save already reads Saved and an
//           in-flight removal Removed. Only aria-busy and the spoken name
//           (", saving" / ", removing") say it is in flight.
// ORDER     Four orderings. "Recent" is the default, and it is the one that is
//           not yet a claim the sheet can back: it is simply the order YouTube's
//           response arrived in. No playlist entry YouTube returns carries a
//           date, in either renderer generation — see the note in innertube.js,
//           which records exactly what was checked — so whether that order
//           really means recency is unverified (see the note at PLS_SORTS). The
//           other three are claims: "Best match" (where the query lands in the
//           title, then the shorter title, then A→Z — and plain A→Z when the
//           field is empty, because with no query there is nothing to match on
//           and a mystery order is not a claim), "A → Z", "Z → A". Membership is
//           not one of the orderings. It is a partition — `member === true`
//           rows are not save targets — so they group above the targets in
//           every mode, and the cursor opens on the first row that Enter can
//           actually act on.
// VIEWPORT  The video's name · field (count inside) + order · list · "New
//           playlist". The heading is the video being saved, not the words
//           "Save to...": the placeholder and the dialog's name already say
//           what the sheet does, and which video it is for is the one thing
//           only the heading can say. The finder has no video and is headed
//           "Your playlists". The raw video id remains diagnostic-only on the
//           host element. The status footer exists only for a useful transient
//           status, Undo, or removal confirmation. Rows carry a video count when
//           YouTube reported one. Top-anchored, so the sheet grows down to a
//           ceiling and shrinks with the query.
// WRITES    Optimistic. A save, removal, Undo or new playlist is drawn as done the
//           moment it is made; aria-busy and the spoken name still say it is in
//           flight, and a failure rolls the row back and says why. Writes to one
//           playlist reach YouTube in the order they were made. A write that
//           fails after the sheet has closed is reported by a toast instead.
// MOTION    Exact values, after jakubkrehel/skills better-ui: the sheet enters in
//           300ms and leaves in 150ms (opacity, 12px); a bookmark that changes
//           cross-fades (scale .25, blur 4px, 300ms, cubic-bezier(.2,0,0,1)); a
//           pressed control scales to .96; rows that move glide to their new
//           place; the sheet eases to its new height. Typing, hovering and the
//           arrow keys stay instant: they happen too often to wait on. Movement,
//           scale and blur run only without prefers-reduced-motion, which gets
//           opacity alone. No weight changes on hover or cursor: reflowing a
//           clipped title under the arrow keys is a defect, not a flourish.
// ────────────────────────────────────────────────────────────────────────────

// Rows are built a page at a time, not capped: the first page renders with the
// query, and the next is appended as the list scrolls (or the cursor walks) near
// the end. Every match is reachable by scrolling alone; typing is faster, not
// required. Keeps a 5,000-playlist library from building 5,000 buttons per keystroke.
const PLS_PAGE = 200;
const PLS_GROW_MARGIN = 600; // px from the bottom at which the next page is built
const PLS_LOAD_PATIENCE = 8000;
const PLS_SVGNS = 'http://www.w3.org/2000/svg';
const PLS_PAD = 8; // the scroll margin the cursor keeps
const PLS_MIN_HL = 2; // shortest query worth marking inside a title
const PLS_UNDO_KEY = /Mac|iP(hone|ad)/.test(globalThis.navigator?.platform ?? '') ? '⌘Z' : 'Ctrl+Z';
const PLS_ROW_H = 54; // .row height; the arrow keys and the glide both rely on it
const PLS_EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const PLS_SWAP_MS = 300; // a bookmark's cross-fade, and a row's glide
const PLS_OUT_MS = 150; // the sheet's (and the toast's) exit
// YouTube's own 24px icons, copied from the paths it renders (2026-09).
const PLS_BOOKMARK = 'M19 2H5a2 2 0 00-2 2v16.887c0 1.266 1.382 2.048 2.469 1.399L12 18.366l6.531 3.919c1.087.652 2.469-.131 2.469-1.397V4a2 2 0 00-2-2ZM5 20.233V4h14v16.233l-6.485-3.89-.515-.309-.515.309L5 20.233Z';
const PLS_BOOKMARKED = 'M19 2H5a2 2 0 00-2 2v16.887c0 1.266 1.382 2.048 2.469 1.399L12 18.366l6.531 3.919c1.087.652 2.469-.131 2.469-1.397V4a2 2 0 00-2-2Z';
const PLS_CROSS = 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z';
const PLS_PLUS = 'M12 3a1 1 0 00-1 1v7H4a1 1 0 000 2h7v7a1 1 0 002 0v-7h7a1 1 0 000-2h-7V4a1 1 0 00-1-1Z';
// The comments section's "Sort by" glyph. One glyph for every ordering: which
// one is live is in the button's tooltip and its accessible name.
const PLS_SORT = 'M21 5H3a1 1 0 000 2h18a1 1 0 100-2Zm-6 6H3a1 1 0 000 2h12a1 1 0 000-2Zm-6 6H3a1 1 0 000 2h6a1 1 0 000-2Z';

// Wrap emoji runs so they stop out-shouting the text they sit beside.
/** @type {RegExp | null} */
let PLS_EMOJI = null;
try { PLS_EMOJI = new RegExp('\\p{RGI_Emoji}', 'gv'); } catch { /* older engine: skip */ }

// Read when used, not at load: the preference can change while the sheet is open.
const plsCalm = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// One-shot motion through the Web Animations API. Never awaited: a row dropped
// mid-flight simply takes its animation with it.
/** @param {Element | null | undefined} node @param {Keyframe[]} frames */
function plsAnimate(node, frames, ms, easing = PLS_EASE) {
  return node?.animate?.(frames, { duration: ms, easing }) ?? null;
}

// The entrance (opacity, 4px blur, 12px rise) and the reduced-motion
// cross-fade that replaces it. A line of text rises less and stays sharp.
/** @returns {Keyframe[]} */
const plsEnter = (y = 12, blur = true) => plsCalm()
  ? [{ opacity: 0 }, { opacity: 1 }]
  : [
    { opacity: 0, translate: `0 ${y}px`, ...(blur ? { filter: 'blur(4px)' } : {}) },
    { opacity: 1, translate: '0 0', ...(blur ? { filter: 'blur(0px)' } : {}) },
  ];
const plsPop = () => plsCalm()
  ? [{ opacity: 0 }, { opacity: 1 }]
  : [{ opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1 }];
// A bookmark glyph arriving; played backwards, one leaving.
/** @returns {Keyframe[]} */
const plsSwap = () => plsCalm()
  ? [{ opacity: 0 }, { opacity: 1 }]
  : [{ opacity: 0, scale: 0.25, filter: 'blur(4px)' }, { opacity: 1, scale: 1, filter: 'blur(0px)' }];

// Thumbnails this page has already shown. A row, and its <img>, is made when its
// playlist comes into the list: every time the sheet opens, and again when a
// query that had filtered the playlist out is cleared. Without this, pictures
// the page has already fetched would fade in from empty each of those times.
/** @type {Set<string>} */
const plsSeen = new Set();

const PLS_CSS = `
/* 'all' resets every property but direction and unicode-bidi (CSS Cascade 4),
   so the page's direction would otherwise come through. The sheet is English
   with physical paddings: its direction is stated. Titles set their own (dir=auto). */
:host { all: initial; direction: ltr; }
/* Every value below was measured off YouTube's own Save-to-playlist sheet
   (yt-sheet-view-model > yt-contextual-sheet-layout) and its New-playlist
   dialog, in both themes, 2026-09. YouTube's own tokens are hashed per release
   (--t08a7c6…), so they are pinned here as values rather than referenced by
   name. The theme follows YouTube's, not the OS: YouTube marks dark mode with
   html[dark], and this host lives directly under <html>. */
:host {
  /* A user's string is one line with an ellipsis (.t) or it wraps, anywhere: a
     long unbroken playlist name must not be cut mid-glyph or spill. */
  overflow-wrap: anywhere;
  --bg:#fff;                         /* menu-background */
  --fg:#0f0f0f;                      /* text primary, as the sheet renders it */
  --fg-2:#606060;                    /* text secondary */
  --hov:rgba(0,0,0,.05);             /* list item hover / keyboard focus */
  --tonal:rgba(0,0,0,.05);           /* mono tonal button */
  --tonal-hov:rgba(0,0,0,.1);        /* mono tonal button, hovered */
  --line:rgba(0,0,0,.1);             /* panel footer divider */
  --field:rgba(0,0,0,.2);            /* outlined text field, at rest */
  --thumb:#909090;                   /* scrollbar, only while hovered */
  --filled:#0f0f0f; --on-filled:#fff; --filled-hov:#272727;
  --cta:#065fd4;                     /* call-to-action */
  --sep:#fff;                        /* hairline between a thumbnail and its stack */
  --bad:#c30027;                     /* error-indicator */
  --sans:Roboto,Arial,sans-serif;
}
:host-context(html[dark]) {
  --bg:#282828; --fg:#f1f1f1; --fg-2:#aaa;
  --hov:rgba(255,255,255,.1);
  --tonal:rgba(255,255,255,.1); --tonal-hov:rgba(255,255,255,.2);
  --line:rgba(255,255,255,.2); --field:rgba(255,255,255,.2);
  --thumb:#717171;
  --filled:#f1f1f1; --on-filled:#0f0f0f; --filled-hov:#d9d9d9;
  --cta:#3ea6ff; --bad:#f57; --sep:#0f0f0f;
}

[hidden] { display: none !important; }

/* Deliberately NOT 'all: initial' here — that would nuke the UA dialog rules
   (top-layer placement, display:none when closed). The :host reset above is
   what keeps YouTube's inherited styles out.
   Top-anchored rather than centred: the field must hold one screen position for
   the whole interaction, so narrowing the query only moves the bottom edge. */
dialog {
  box-sizing: border-box; margin: 9vh auto auto; padding: 0;
  width: 400px; max-width: calc(100vw - 32px);
  /* bottom:auto is load-bearing — the UA's inset:0 would otherwise stretch an
     auto height to the full viewport and the sheet could never size to content. */
  bottom: auto; height: auto; max-height: min(78vh, 620px);
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--bg); color: var(--fg);
  font: 400 14px/20px var(--sans);
  border: 0; border-radius: 12px;
  /* tp-yt-paper-dialog's shadow: this is a modal, like YouTube's own dialogs. */
  box-shadow: 0 0 24px 12px rgba(0,0,0,.15);
  /* Enters in 300ms, leaves in 150ms. display and overlay ride along so a
     closing sheet stays in the top layer until it has faded out; destroy()
     removes the host only after that. */
  transition-property: opacity, translate, display, overlay;
  transition-duration: 300ms; transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}
dialog:not([open]) { display: none; opacity: 0; pointer-events: none; transition-duration: 150ms; }
@starting-style { dialog[open] { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  dialog:not([open]) { translate: 0 12px; }
  @starting-style { dialog[open] { translate: 0 12px; } }
}
/* Blurred, deliberately NOT YouTube's flat 30% black. The blur is what hides
   YouTube's own Save popup, which stays open underneath since 2.0.2 stopped
   dismissing it with a synthetic Escape. Removing the blur puts two playlist
   pickers on screen at once — restored in 2.0.3 after exactly that shipped.
   ::backdrop did not inherit custom properties from its originator until late
   Chrome, so these rules stay literal on purpose. */
dialog::backdrop {
  background: rgba(16,18,24,.28);
  backdrop-filter: blur(4px) saturate(.95);
  transition-property: opacity, display, overlay;
  transition-duration: 300ms; transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}
dialog:not([open])::backdrop { opacity: 0; transition-duration: 150ms; }
@starting-style { dialog[open]::backdrop { opacity: 0; } }
/* The theme is YouTube's here too, like every other rule, not the OS's. */
:host-context(html[dark]) dialog::backdrop {
  background: rgba(6,7,10,.58); backdrop-filter: blur(6px) saturate(.9);
}
/* A window too short for the header, one row and the footers under the 78vh
   cap (which is where a laptop at high zoom lands) gives the sheet nearly all
   of it instead. */
@media (max-height: 504px) { dialog { margin-top: 8px; max-height: calc(100vh - 16px); } }
/* Forced colours drop the shadow and all but flatten a translucent wash: the
   sheet's edge and the keyboard cursor are drawn as lines there. */
@media (forced-colors: active) {
  dialog { border: 1px solid CanvasText; }
  .row.on { outline: 2px solid Highlight; outline-offset: -2px; }
}

svg.i { display: block; width: 24px; height: 24px; fill: currentColor; flex: none; }

/* ── header: yt-panel-header-view-model, then the search field ─────────────── */
/* Two rows: the heading with the close button, the field with the order. The
   heading row is always two heading lines tall (48px) and both of its cells
   are centred in it. A video's name is one line or two, and it arrives after
   the sheet is on screen: a one-line name sits level with the close button, a
   two-line name fills the row, and neither moves the search field. The second
   column is the sheet's icon column: the close button, the order button under
   it and every row's bookmark are centred on one vertical line, 28px in from
   the right edge. */
.head {
  flex: none; display: grid; grid-template-columns: minmax(0,1fr) 40px;
  grid-template-areas: "ttl x" "q sort"; grid-template-rows: 48px auto;
  align-items: center; column-gap: 8px;
  padding: 8px 8px 12px 16px;
}
/* The video's name, or "Your playlists" in the finder. Cut off after two lines;
   the whole name is its tooltip. */
.ttl {
  grid-area: ttl; margin: 0; min-width: 0; max-height: 48px;
  font: 700 18px/24px var(--sans); color: var(--fg); text-align: left;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
  overflow: hidden;
}
/* Text-mono icon button, size M: 40px round, hover wash is the outline token. */
.x {
  all: initial; grid-area: x; justify-self: end;
  display: grid; place-items: center; width: 40px; height: 40px;
  border-radius: 20px; cursor: pointer; color: var(--fg);
}
@media (hover: hover) { .x:hover { background-color: var(--line); } }

/* textarea-shape, outlined, label hidden: 8px radius, 1px rest border, 2px
   primary border on focus. The second pixel is an inset ring, so the focus
   change can ease and nothing inside the field shifts. */
input {
  all: initial; padding: 0 12px;
  font: 400 16px/22px var(--sans); color: var(--fg); caret-color: var(--fg);
}
input, .field {
  box-sizing: border-box; min-width: 0; height: 40px;
  border: 1px solid var(--field); border-radius: 8px;
  transition-property: border-color, box-shadow;
  transition-duration: 150ms; transition-timing-function: ease-out;
}
input:focus, .field:focus-within { border-color: var(--fg); box-shadow: inset 0 0 0 1px var(--fg); }
/* Forced colours drop box-shadow, which would leave focus at one pixel. */
@media (forced-colors: active) {
  input:focus, .field:focus-within { outline: 2px solid CanvasText; outline-offset: -2px; }
}
input::placeholder { color: var(--fg-2); }

/* The search field is a box that holds the input and, at its trailing edge,
   the match count, as Chrome's own find bar does. The box wears the border and
   the focus ring, so it is one width whether or not there is a count: typing
   the first letter cannot narrow the field under the caret. */
.field { grid-area: q; display: flex; align-items: center; margin-top: 12px; cursor: text; }
.field input, .field input:focus {
  flex: 1 1 0; height: 100%; border: 0; border-radius: 0; box-shadow: none; outline: 0;
}
.readout {
  flex: none; padding-right: 12px; white-space: nowrap;
  font: 400 12px/18px var(--sans); font-variant-numeric: tabular-nums;
  color: var(--fg-2);
}
.readout:empty { display: none; }

/* ── the order ─────────────────────────────────────────────────────────────── */
/* The close button's twin: a text-mono icon button, size M, in the icon column
   beside the field. It carries no word. The order it would name is a tooltip
   and the accessible name (see paintSort), and what a press did is visible in
   the rows, which glide to their new places. It was a 32px tonal pill with the
   order's name in it until 2.0.23: a filled shape beside an outlined one. */
.sort {
  all: initial; grid-area: sort; margin-top: 12px;
  display: grid; place-items: center; width: 40px; height: 40px;
  border-radius: 20px; cursor: pointer; color: var(--fg);
}

/* ── buttons: button-shape-next, mono ──────────────────────────────────────── */
.priv, .confirm button, .undo, .review-button {
  all: initial; box-sizing: border-box; flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  height: 32px; padding: 0 12px; border-radius: 16px;       /* size S */
  font: 500 12px/32px var(--sans); white-space: nowrap;
  color: var(--fg); cursor: pointer;
}
.priv { background-color: var(--tonal); }                     /* tonal */
.priv svg.i { width: 16px; height: 16px; margin: 0 4px 0 -4px; }
.confirm :is(.danger, .primary) { background-color: var(--filled); color: var(--on-filled); } /* filled */
.confirm .primary:disabled { background-color: var(--tonal); color: var(--fg-2); cursor: default; }
.undo, .review-button:first-child { color: var(--cta); }
.review-prompt { flex: none; padding: 12px 16px; border-top: 1px solid var(--line); }
.review-prompt p { margin: 0; color: var(--fg-2); }
.review-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
/* Hover only where there is a pointer that hovers: on touch, :hover latches
   after a tap and reads as a stuck selection. */
@media (hover: hover) {
  .sort:hover { background-color: var(--line); }                                           /* text */
  .priv:hover { background-color: var(--tonal-hov); }
  .confirm button:hover, .undo:hover, .review-button:hover { background-color: var(--line); } /* text */
  .confirm :is(.danger, .primary:not(:disabled)):hover { background-color: var(--filled-hov); }
}
/* Every pill and the close button: the wash eases, and a press scales to .96
   over 150ms. Never while disabled or busy. */
:is(.x, .sort, .priv, .confirm button, .undo, .new-btn, .review-button) {
  transition-property: scale, background-color;
  transition-duration: 150ms; transition-timing-function: ease-out;
  -webkit-tap-highlight-color: transparent;
}
@media (prefers-reduced-motion: no-preference) {
  :is(.x, .sort, .priv, .confirm button, .undo, .new-btn, .review-button):not(:disabled):active { scale: .96; }
}
/* Focus rings: pills wear theirs outside; the full-bleed list items and the
   two round icon buttons wear theirs inset, where nothing clips it. */
:is(.priv, .confirm button, .undo, .new-btn, .review-button):focus-visible {
  outline: 2px solid var(--fg); outline-offset: 2px;
}
:is(.x, .sort, .row):focus-visible { outline: 2px solid var(--fg); outline-offset: -2px; }

/* ── list: yt-list-view-model of compact, tappable, in-popup list items ────── */
.list {
  position: relative; flex: 1 1 auto; min-height: 0;
  overflow-y: auto; overscroll-behavior: contain;
  /* Stable gutter: without it the rows jump sideways the moment a query
     narrows the list below one screenful. Typing must not move the results. */
  scrollbar-gutter: stable;
  scrollbar-width: thin; scrollbar-color: transparent transparent;
  /* Rows stay in the list from one render to the next, so the browser would
     otherwise anchor the scroll to one of them when rows above it come and go.
     The sheet places the scroll itself (render, keepCursor). */
  overflow-anchor: none;
  /* No height here, and none set from script: the list is as tall as its rows,
     up to the room the dialog's max-height leaves it (flex: 1 1 auto over
     min-height: 0). render() eases the box from one such height to the next. */
}
@media (hover: hover) { .list:hover { scrollbar-color: var(--thumb) transparent; } }
/* A centred empty state should be centred in the sheet: the same gutter on both
   sides, so a scrollbar coming or going (the box easing open over a note taller
   than it) cannot shift the text. */
.list:has(.note) { scrollbar-gutter: stable both-edges; }

.row {
  all: initial; box-sizing: border-box;
  display: flex; align-items: center; gap: 12px;
  /* Every row is the height of YouTube's own Save rows (which always carry a
     subtitle), whether or not this one has a count to show: arrow keys and
     PageDown need a constant row height. */
  width: 100%; height: 54px; padding: 6px 16px;
  font: 400 14px/20px var(--sans);
  color: var(--fg); cursor: pointer; background-color: transparent;
  -webkit-tap-highlight-color: transparent;
}
.row.busy { cursor: default; }
/* Full-bleed and square, exactly as YouTube's own rows hover. The keyboard
   cursor wears the same wash — it is the same "you are here".
   A row's wash does not ease, in or out (MOTION: hovering and the arrow keys
   stay instant). It could not ease safely: a row comes under a resting pointer,
   or is handed the cursor, whenever the list changes beneath it (a keystroke, a
   refresh, a save that moves a row), and a wash that faded there would blink
   on every one of them. */
.row.on { background-color: var(--hov); }
@media (hover: hover) { :where(.list:not(.kb)) .row:not(.busy):hover { background-color: var(--hov); } }
.row:not(.busy):active { background-color: var(--tonal-hov); }
/* A row gliding past others rides above them on the sheet's own colour, so two
   titles never overprint mid-move. */
.row.lift { position: relative; z-index: 1; background-color: var(--bg) !important; }
.row.lift.far { z-index: 2; }
.row.lift.on { background-image: linear-gradient(var(--hov), var(--hov)); }

/* yt-collection-thumbnail-view-model, small: a 56x32 thumbnail with the
   playlist's own coloured card peeking out 6px above it, both 4px-rounded and
   split by a 1px hairline. Geometry and colours measured off YouTube's sheet. */
.lead { position: relative; flex: none; width: 56px; height: 42px; }
.stk, .th { position: absolute; box-sizing: content-box; border-radius: 4px;
            border-top: 1px solid var(--sep); }
.stk { left: 8px; top: 2px; width: 40px; height: 33px;
       background-color: var(--stk-l, #606060); }
:host-context(html[dark]) .stk { background-color: var(--stk-d, #606060); }
.th { left: 0; top: 7px; width: 56px; height: 32px; overflow: hidden;
      background-color: var(--tonal); }
.th img { display: block; width: 100%; height: 100%; object-fit: cover; }
/* A picture fetched for the first time fades in instead of popping. */
.th img.fresh { opacity: 0; transition: opacity 200ms ease-out; }
.th img.fresh.shown { opacity: 1; }
.txt { flex: 1 1 auto; min-width: 0; }
/* ytListItemViewModelSingleLineTitle — one line, so the height holds. */
.t { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
.hit { border-radius: 2px; background-color: var(--tonal-hov); }
.emo { font-size: .9em; }
/* ytListItemViewModelSubtitle: count, then any state word. */
.sub { display: block; margin-top: 2px; font: 400 12px/18px var(--sans); color: var(--fg-2);
       white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sep::before { content: " \\2022  "; }
.row.fail .tag { color: var(--bad); }

/* The trailing accessory: YouTube's own bookmark — outline for a target,
   filled for a playlist this video is in. A bookmark that just changed holds
   both glyphs in one cell while writeMark cross-fades them. */
.gut { display: grid; place-items: center; width: 24px; height: 24px; flex: none; }
.gut > svg { grid-area: 1 / 1; }

/* YouTube type scale: 16/22 medium for the line that matters, 14/20 secondary. */
.note { padding: 40px 24px; text-align: center; text-wrap: balance;
        color: var(--fg-2); font: 400 14px/20px var(--sans); }
.note .h { display: block; margin-bottom: 4px; font: 500 16px/22px var(--sans); color: var(--fg); }
.note .s { display: block; }

/* Tonal, size M: YouTube's "New playlist", full width in the panel footer. It
   is the sheet's only create control. */
.new-btn {
  all: initial; box-sizing: border-box; width: 100%;
  display: inline-flex; align-items: center; justify-content: center;
  height: 40px; padding: 0 16px; border-radius: 20px;
  background-color: var(--tonal); color: var(--fg);
  font: 500 14px/40px var(--sans); white-space: nowrap; cursor: pointer;
}
@media (hover: hover) { .new-btn:hover { background-color: var(--tonal-hov); } }
.new-btn svg.i { margin: 0 6px 0 -6px; }

/* What that button opens: the two things YouTube's New-playlist dialog asks
   for, a title and who can see it, in the footer the button was in. */
.compose { flex: 1 1 auto; min-width: 0; display: grid; gap: 12px; }
/* Its heading, as the dialog has one: without it a title carried over from the
   query reads as a second search field. */
.compose label { font: 500 14px/20px var(--sans); color: var(--fg); margin: 0 0 -4px 4px; }
.compose input { width: 100%; }
.compose-row { display: flex; align-items: center; gap: 8px; }
/* A native select wearing the tonal pill; the chevron is drawn, not fetched. */
.vis { position: relative; display: inline-flex; margin-right: auto; }
.vis select {
  appearance: none; padding-right: 30px; color-scheme: light;
}
:host-context(html[dark]) .vis select { color-scheme: dark; }
.vis option { background-color: var(--bg); color: var(--fg); }
.vis::after {
  content: ''; position: absolute; right: 13px; top: 50%; width: 5px; height: 5px;
  border: solid var(--fg); border-width: 0 1.5px 1.5px 0;
  translate: 0 -75%; rotate: 45deg; pointer-events: none;
}

/* Row-height placeholders, so the list resolves into place instead of popping.
   The resting opacity is declared, not implied by the keyframes — otherwise
   reduced-motion would leave solid bars behind. They hold off for 150ms, so a
   library that arrives that fast never flashes them at all. */
.sk { display: flex; align-items: center; height: 54px; padding: 0 16px;
      animation: pls-fade-in 200ms ease-out 150ms both; }
.sk span { display: block; height: 14px; border-radius: 4px;
           background-color: var(--hov); opacity: .6;
           animation: shimmer 1.8s ease-in-out infinite; }
.sk:nth-child(7n+1) span { width: 61%; animation-delay: 0s }
.sk:nth-child(7n+2) span { width: 44%; animation-delay: .11s }
.sk:nth-child(7n+3) span { width: 72%; animation-delay: .22s }
.sk:nth-child(7n+4) span { width: 38%; animation-delay: .33s }
.sk:nth-child(7n+5) span { width: 56%; animation-delay: .44s }
.sk:nth-child(7n+6) span { width: 67%; animation-delay: .55s }
.sk:nth-child(7n+7) span { width: 47%; animation-delay: .66s }

/* ── footers ───────────────────────────────────────────────────────────────── */
/* Transient status, Undo and removal confirmation — only while there is one. */
/* It opens out of the sheet's bottom edge and folds back into it, rather than
   jumping the sheet a row taller. Height eases where interpolate-size exists
   and snaps where it does not; the fade runs everywhere. */
.foot {
  flex: none; display: flex; align-items: center; gap: 8px;
  padding: 8px 12px 8px 16px; border-top: 1px solid var(--line);
  font: 400 14px/20px var(--sans); color: var(--fg-2);
  overflow: clip; interpolate-size: allow-keywords;
  transition-property: opacity, height, padding-block, border-top-color, display;
  transition-duration: 200ms; transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}
.foot:has(.status:empty):not(:has(.undo:not([hidden]))) {
  display: none; opacity: 0; height: 0; padding-block: 0; border-top-color: transparent;
  transition-duration: 150ms;
}
@starting-style { .foot { opacity: 0; height: 0; padding-block: 0; border-top-color: transparent; } }
.status { flex: 1 1 auto; min-width: 0; overflow: hidden;
          display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.confirm { flex: none; display: flex; gap: 8px; }
/* yt-panel-footer-view-model: divider, 12px, one full-width button. */
.pfoot { flex: none; display: flex; padding: 12px; border-top: 1px solid var(--line); }

@keyframes shimmer { 0%,100% { opacity: .55 } 50% { opacity: 1 } }
@keyframes pls-fade-in { from { opacity: 0; } }

/* Reduced motion keeps every fade and drops every movement, scale and blur;
   the height eases are layout motion, so they go too. */
@media (prefers-reduced-motion: reduce) {
  .sk span { animation: none; }
  .foot { transition-property: opacity, display; }
}
`;

function plsEl(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

// Set an attribute, or drop it when there is nothing to say — an empty title
// still draws an empty tooltip, and an empty aria-label names a control nothing.
function plsAttr(n, name, v) {
  const had = n.getAttribute(name);
  if (v) { if (had !== v) n.setAttribute(name, v); } else if (had !== null) n.removeAttribute(name);
}

// "1 video", "2 videos". English-only, like every other string in the sheet.
const plsPlural = (n, word) => word + (n === 1 ? '' : 's');

function plsSvg(cls) {
  const svg = document.createElementNS(PLS_SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

function plsIcon(d) {
  const svg = plsSvg('i');
  const p = document.createElementNS(PLS_SVGNS, 'path');
  p.setAttribute('d', d);
  svg.append(p);
  return svg;
}

// ── Toast ───────────────────────────────────────────────────────────────────
// Writes are optimistic, so closing the sheet straight after a save is the
// normal path, and a save can fail after the sheet is gone. That failure still
// has to reach the user. It arrives the way YouTube's own notices do: bottom
// left, one at a time, in YouTube's colours, with a way to try again. Like the
// sheet, it lives in a closed shadow root on <html>, in the top layer.
const PLS_TOAST_CSS = `
:host { all: initial; direction: ltr; }
:host {
  overflow-wrap: anywhere;
  --t-bg:#0f0f0f; --t-fg:#fff; --t-act:#3ea6ff; --t-hov:rgba(255,255,255,.1);
  --sans:Roboto,Arial,sans-serif;
}
:host-context(html[dark]) { --t-bg:#f1f1f1; --t-fg:#0f0f0f; --t-act:#065fd4; --t-hov:rgba(0,0,0,.05); }
.toast {
  box-sizing: border-box; position: fixed; inset: auto auto 24px 24px; margin: 0;
  max-width: min(480px, calc(100vw - 48px)); min-height: 48px; padding: 6px 8px 6px 16px;
  display: flex; align-items: center; gap: 12px; overflow: visible;
  border: 0; border-radius: 8px; background: var(--t-bg); color: var(--t-fg);
  font: 400 14px/20px var(--sans);
  transition-property: opacity, translate, display, overlay;
  transition-duration: 300ms; transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}
.toast:not(:popover-open) { display: none; opacity: 0; transition-duration: 150ms; }
@starting-style { .toast:popover-open { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  .toast:not(:popover-open) { translate: 0 12px; }
  @starting-style { .toast:popover-open { translate: 0 12px; } }
}
.msg { flex: 1 1 auto; min-width: 0; }
.act {
  all: initial; box-sizing: border-box; flex: none; height: 36px; padding: 0 12px;
  border-radius: 18px; color: var(--t-act); font: 500 14px/36px var(--sans);
  cursor: pointer; white-space: nowrap;
  transition-property: scale, background-color;
  transition-duration: 150ms; transition-timing-function: ease-out;
  -webkit-tap-highlight-color: transparent;
}
.act:focus-visible { outline: 2px solid var(--t-fg); outline-offset: 2px; }
@media (hover: hover) { .act:hover { background-color: var(--t-hov); } }
@media (prefers-reduced-motion: no-preference) { .act:active { scale: .96; } }
`;

/** @type {(() => void) | null} */
let plsToastDismiss = null;
// Toasts not yet shown. One is on screen at a time, and the next waits for it
// to go: each failed write is its own report with its own "Try again", and a
// second one arriving must not take the first off the screen unread.
/** @type {Array<[string, {label: string, run: () => void} | undefined]>} */
const plsToastWaiting = [];

/** @param {string} text @param {{label: string, run: () => void}} [action] */
export function plsToast(text, action) {
  if (plsToastDismiss) { plsToastWaiting.push([text, action]); return; }
  const host = document.createElement('pls-toast');
  const shadow = host.attachShadow({ mode: 'closed' });
  const css = new CSSStyleSheet();
  css.replaceSync(PLS_TOAST_CSS);
  shadow.adoptedStyleSheets = [css];
  // Same containment as the sheet: Space on the toast's button must not reach
  // YouTube's play/pause shortcut on the way out of the shadow root.
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());
  const box = plsEl('div', 'toast');
  box.setAttribute('popover', 'manual');
  // A failure interrupts; a confirmation waits its turn.
  box.setAttribute('role', action ? 'alert' : 'status');
  box.append(plsEl('span', 'msg', text));
  let timer;
  let gone = false;
  function dismiss() {
    // Once. A timer re-armed by the pointer or focus leaving after the button
    // was pressed would otherwise run it again and take the next toast's turn.
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    if (plsToastDismiss === dismiss) plsToastDismiss = null;
    try { box.hidePopover(); } catch { /* already hidden */ }
    setTimeout(() => host.remove(), PLS_OUT_MS + 50);
    const next = plsToastWaiting.shift();
    if (next) plsToast(...next);
  }
  if (action) {
    const b = plsEl('button', 'act', action.label);
    b.type = 'button';
    // Once: the toast is still there to be clicked while it fades out, and a
    // second run would be a second write.
    b.addEventListener('click', () => { dismiss(); action.run(); }, { once: true });
    box.append(b);
  }
  shadow.append(box);
  document.documentElement.append(host);
  try { box.showPopover(); } catch { /* no popover support: it still renders in place */ }
  // Long enough to read and reach the button; held while the pointer is on it
  // or the keyboard is in it.
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(dismiss, ms); };
  box.addEventListener('pointerenter', () => clearTimeout(timer));
  box.addEventListener('pointerleave', () => arm(3000));
  box.addEventListener('focusin', () => clearTimeout(timer));
  box.addEventListener('focusout', () => arm(3000));
  arm(action ? 10000 : 4000);
  plsToastDismiss = dismiss;
}

// The playlist's picture, as YouTube draws it in its own sheet. The URLs are the
// ones YouTube sent (innertube.js keeps only its image CDN), so the browser
// fetches and caches them exactly as it does for YouTube's pages; `srcset` lets
// it pick the smallest that fills 56px, and `lazy` means only rows on screen
// load at all. No picture (a playlist made a moment ago) leaves the empty tile.
/** @param {{thumb?: Array<{url: string, width?: number}>}} p */
const plsSources = (p) => (Array.isArray(p.thumb) ? p.thumb.filter((x) => x && typeof x.url === 'string') : []);

// Everything a row's leading tile draws, as one string: a refresh that brings
// the same picture and the same colours compares equal and the tile is left alone.
/** @param {{thumb?: Array<{url: string, width?: number}>, stack?: {light: string, dark: string}}} p */
const plsThumbKey = (p) =>
  plsSources(p).map((x) => `${x.url} ${x.width}`).join(',') + (p.stack ? `|${p.stack.light}|${p.stack.dark}` : '');

// Draw a playlist's picture into its row's tile (`stk` is the coloured card
// behind, `th` the frame the picture sits in). The <img> is made once and then
// kept: when a refresh brings a different address the same element is pointed
// at it, so it goes on showing the picture it has until the new one has loaded.
/** @param {HTMLElement} stk @param {HTMLElement} th @param {{thumb?: Array<{url: string, width?: number}>, stack?: {light: string, dark: string}}} p */
function plsDrawThumb(stk, th, p) {
  if (p.stack) {
    stk.style.setProperty('--stk-l', p.stack.light);
    stk.style.setProperty('--stk-d', p.stack.dark);
  } else {
    stk.style.removeProperty('--stk-l');
    stk.style.removeProperty('--stk-d');
  }
  const src = plsSources(p);
  let img = th.querySelector('img');
  if (!src.length) { img?.remove(); return; }
  if (!img) {
    const made = (img = document.createElement('img'));
    made.alt = '';
    made.loading = 'lazy';
    made.decoding = 'async';
    // A dead link shows YouTube's empty tile rather than a broken-image glyph.
    made.addEventListener('error', () => made.remove(), { once: true });
    // A picture fetched for the first time fades in; one this page has shown
    // before is simply there.
    if (!plsSeen.has(src[0].url)) made.classList.add('fresh');
    made.addEventListener('load', () => {
      // `src` is set below before anything can load, and is only ever replaced.
      const at = made.getAttribute('src');
      if (at === null) throw new Error('[pls] a thumbnail loaded with no src');
      plsSeen.add(at);
      if (made.classList.contains('fresh')) made.classList.add('shown');
    });
    th.append(made);
  }
  const sized = src.filter((x) => typeof x.width === 'number');
  if (sized.length === src.length) {
    img.setAttribute('srcset', sized.map((x) => `${x.url} ${x.width}w`).join(', '));
    img.setAttribute('sizes', '56px');
  } else {
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
  }
  img.src = src[0].url;
}

// Text nodes + spans only — never a string sink.
function plsWriteRun(node, text) {
  if (!PLS_EMOJI) { node.append(text); return; }
  let last = 0;
  for (const m of text.matchAll(PLS_EMOJI)) {
    if (m.index > last) node.append(text.slice(last, m.index));
    node.append(plsEl('span', 'emo', m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) node.append(text.slice(last));
}

// ── Matching ────────────────────────────────────────────────────────────────
// A query is words, and a title matches when it contains every one of them, in
// any order: "lofi study" finds "Study — Lofi". Case and accents fold away, so
// "cafe" finds "Café". Folding is per code point and remembers where each folded
// unit came from, so a highlight maps back onto the ORIGINAL title exactly —
// even when folding changes length ("ﬁ" → "fi", "İ" → "i̇") — and a boundary can
// never land inside a surrogate pair, because it is only ever a code point edge.

/** @param {string} text */
function plsFold(text) {
  let s = '';
  /** @type {number[]} */ const from = [];
  /** @type {number[]} */ const to = [];
  let i = 0;
  for (const ch of text) {
    const f = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    for (let k = 0; k < f.length; k++) { from.push(i); to.push(i + ch.length); }
    s += f;
    i += ch.length;
  }
  return { s, from, to };
}

// Titles are folded once per row object, not once per keystroke.
/** @type {WeakMap<object, ReturnType<typeof plsFold>>} */
const plsFoldCache = new WeakMap();
function plsFolded(p) {
  let f = plsFoldCache.get(p);
  if (!f || f.title !== p.title) {
    f = Object.assign(plsFold(p.title), { title: p.title });
    plsFoldCache.set(p, f);
  }
  return f;
}

/** @param {string} raw */
const plsTokens = (raw) => plsFold(raw).s.split(/\s+/).filter(Boolean);

/** @param {{title: string}} p @param {string[]} toks */
const plsMatches = (p, toks) => {
  const s = plsFolded(p).s;
  return toks.every((t) => s.includes(t));
};

// Mark every run the query matched, each word separately, merged where they
// overlap. Words shorter than two characters are not marked: one character
// matches nearly every row, so the marks stop being information and become
// confetti. Two is where a highlight starts telling you something.
function plsWriteTitle(node, p, toks) {
  const text = p.title;
  /** @type {Array<[number, number]>} */
  const spans = [];
  const f = toks.length ? plsFolded(p) : null;
  for (const t of toks) {
    if (!f || t.length < PLS_MIN_HL) continue;
    const a = f.s.indexOf(t);
    if (a > -1) spans.push([f.from[a], f.to[a + t.length - 1]]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let at = 0;
  for (const [a0, b] of spans) {
    const a = Math.max(a0, at);
    if (b <= a) continue;
    if (a > at) plsWriteRun(node, text.slice(at, a));
    const hit = plsEl('span', 'hit');
    plsWriteRun(hit, text.slice(a, b));
    node.append(hit);
    at = b;
  }
  if (at < text.length) plsWriteRun(node, text.slice(at));
  if (!node.firstChild) node.textContent = text;
}

// ── Ordering ────────────────────────────────────────────────────────────────
// Each mode has to be defensible if a user asks "why is this row above that
// one?", so each one is computed from data we actually hold — the title, what
// they typed, or the order YouTube sent. Nothing here consults a date, because
// YouTube does not give us one: neither `gridPlaylistRenderer` nor
// `lockupViewModel` carries a timestamp, an "updated" string, or a publish time
// on a playlist entry, in the real captures or the rendered page. `innertube.js`
// records the evidence. "Recent" is therefore the server's response order
// (`fetchAllPlaylists` preserves it), labelled for what it is — "YouTube order"
// in its accessible name — and never "Recently updated", which would be
// inventing a claim: the one failure mode this codebase has already shipped
// once and written down.

// Ties break on title, then id, so the order is total and a re-render can never
// shuffle two rows that compare equal.
const plsAZ = (a, b) =>
  a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const PLS_SORTS = [
  // YouTube's order: content.js hands the rows over in the order YouTube's picker
  // endpoint returns them (innertube.js orderLikePicker), and this mode keeps that
  // order inside each membership group. Members still group first (see plsOrder):
  // 2.0.5 left them where YouTube puts them, and users asked for them back on top.
  { id: 'recent', say: 'recently added, YouTube order', cmp: (x, y) => x.i - y.i },
  {
    id: 'match',
    // Where the query lands in the title, then the shorter title, then A→Z. With
    // an empty field there is no match to rank by, so it resolves to A→Z rather
    // than to an order nobody could explain.
    say: 'best match, closest to the start of the title first',
    cmp: (x, y, q) =>
      (q.length ? x.pos - y.pos || x.p.title.length - y.p.title.length : 0) || plsAZ(x.p, y.p),
  },
  { id: 'az', say: 'A to Z', cmp: (x, y) => plsAZ(x.p, y.p) },
  { id: 'za', say: 'Z to A', cmp: (x, y) => -plsAZ(x.p, y.p) },
];

// Privacy for a playlist created from the sheet. Private is the default because
// it is the choice nobody regrets: a playlist made public by accident has already
// been seen. The new-playlist form shows which one is live before it creates.
const PLS_PRIVACY = [
  { id: 'PRIVATE', label: 'Private' },
  { id: 'UNLISTED', label: 'Unlisted' },
  { id: 'PUBLIC', label: 'Public' },
];

// What each row state looks like and says. Keyed by the session state in the
// sheet's `state` map, plus `member` (a playlist YouTube says the video is
// already in) and `idle` (a plain target) for rows the user has not touched.
//   cls        extra class on the row
//   busy       aria-busy: a write is in flight
//   disabled   aria-disabled: nothing to do here until it settles
//   mark       the trailing bookmark path
//   word       the state word in the subtitle, or '' for none. Membership has no
//              word: the filled bookmark says it, and filled versus outline is a
//              shape, so colour is still never the sole carrier
//   say        what the accessible name adds after the title
//   sayCount   whether the accessible name repeats privacy and count. The removal
//              states do not, and that is kept exactly as shipped.
//   tip        what the tooltip adds after the title, for the failures only
// The two in-flight states are optimistic: on screen they already look like
// the outcome, while aria-busy and the spoken name still say "saving" and
// "removing" until YouTube answers.
const PLS_ROW_STATES = {
  adding: { cls: 'busy', busy: true, disabled: true, mark: PLS_BOOKMARKED, word: 'Saved', say: ', saving', sayCount: true },
  added: { cls: 'done', mark: PLS_BOOKMARKED, word: 'Saved', say: ', saved. Activate to remove', sayCount: true },
  error: {
    cls: 'fail', mark: PLS_BOOKMARK, word: 'Retry', say: ', could not be saved. Activate to try again', sayCount: true,
    tip: ' — couldn’t be saved. Click to try again.',
  },
  removing: { cls: 'busy', busy: true, disabled: true, mark: PLS_BOOKMARK, word: 'Removed', say: ', removing', sayCount: false },
  // Settled, so it is a target again: a save that was undone, or a video that
  // was taken out, can go straight back in.
  removed: { cls: '', mark: PLS_BOOKMARK, word: 'Removed', say: ', removed. Activate to save again', sayCount: false },
  'remove-error': {
    cls: 'fail', mark: PLS_BOOKMARKED, word: 'Retry remove', say: ', could not be removed. Activate to try again',
    sayCount: false, tip: ' — couldn’t be removed. Click to try again.',
  },
  member: {
    cls: 'mem', mark: PLS_BOOKMARKED, word: '', say: ', already in this playlist. Activate to remove',
    sayCount: true,
  },
  idle: { cls: '', mark: PLS_BOOKMARK, word: '', say: '', sayCount: true },
};

const plsSortAt = (i) => PLS_SORTS[((i % PLS_SORTS.length) + PLS_SORTS.length) % PLS_SORTS.length];

/**
 * Order the rows that survived the filter.
 *
 * Membership groups FIRST in every mode, and it is not itself a mode: a
 * `member === true` row is not a save target (`pick()` returns early), so this
 * is a partition of facts from targets rather than an ordering of peers. The
 * comparison is `=== true` on both sides, so `false` and `undefined` land in
 * the same group — the tri-state promise holds through sorting, and an unmarked
 * row still claims nothing. Each mode orders the rows inside a group; the
 * cursor opens on the first row Enter can add to, below the members.
 *
 * @param {Array<{id: string, title: string, member?: boolean}>} rows
 * @param {number} sortIdx
 * @param {string[]} q folded query words, or []
 * @param {(p: any) => boolean} [isIn] which group a row is drawn in. The sheet
 *        passes one that counts a write in flight as already landed, so an
 *        optimistic save moves its row once, when it is made.
 */
function plsOrder(rows, sortIdx, q, isIn = (p) => p.member === true) {
  const mode = plsSortAt(sortIdx);
  // Decorate once: the match position is O(title) to compute and a sort would
  // otherwise ask for it O(n log n) times. Ranked by where the FIRST word lands —
  // the word typed first is the one the user is leading with.
  const dec = rows.map((p, i) => ({ p, i, pos: q.length ? plsFolded(p).s.indexOf(q[0]) : -1, m: Number(isIn(p)) }));
  dec.sort(
    (x, y) =>
      y.m - x.m ||
      mode.cmp(x, y, q) ||
      x.i - y.i,
  );
  return dec.map((d) => d.p);
}

// The longest strictly rising run in `seq`, as the set of its indices. Entries
// below zero take no part. (Patience sorting: O(n log n).)
/** @param {number[]} seq @returns {Set<number>} */
function plsRising(seq) {
  /** @type {number[]} */ const tops = []; // tops[k]: the index that ends the best run of length k + 1
  /** @type {number[]} */ const prev = [];
  seq.forEach((v, i) => {
    if (v < 0) return;
    let lo = 0, hi = tops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tops[mid]] < v) lo = mid + 1; else hi = mid;
    }
    prev[i] = lo ? tops[lo - 1] : -1;
    tops[lo] = i;
  });
  /** @type {Set<number>} */ const run = new Set();
  for (let i = tops.length ? tops[tops.length - 1] : -1; i > -1; i = prev[i]) run.add(i);
  return run;
}

// onPick(playlist) -> Promise. onClose() fires exactly once.
//
// Two jobs, one sheet. With `onPick` it saves a video (the Save sheet). Without it
// it is a finder: the same search, list, ordering and keyboard, but a row OPENS its
// playlist — Enter or a click in this tab, Ctrl/⌘ or middle-click in a new one —
// and there is no membership, bookmark, undo or create.
/**
 * @param {object} opts
 * @param {string} [opts.videoId]            diagnostic only; never rendered
 * @param {string} [opts.videoTitle]         the video's name, if known yet
 * @param {(p: any) => Promise<any>} [opts.onPick]  resolve `{already: true}` when the
 *                                           video turned out to be in it already
 * @param {(p: any) => Promise<any>} [opts.onRemove]
 * @param {() => void} [opts.onClose]        fires exactly once
 * @param {() => void} [opts.onSaved]        confirmed new save, not Undo or already-present
 * @param {(title: string, privacy: string) => Promise<any>} [opts.onCreate]
 * @param {string} [opts.sort]               initial ordering: recent (default) | match | az | za
 * @param {(id: string) => void} [opts.onSort]  fires when the user changes it
 * @param {string} [opts.privacy]            privacy for new playlists: PRIVATE (default) | UNLISTED | PUBLIC
 * @param {(privacy: string) => void} [opts.onPrivacy]  fires when the user changes it
 * @param {(p: any, newTab: boolean) => void} [opts.onOpen]  Ctrl/⌘-click, middle-click or
 *                                           Ctrl/⌘+Enter on a row (newTab); any pick in a finder
 */
export function createSheet({
  videoId, videoTitle, onPick, onRemove, onCreate, onClose, sort, onSort, privacy, onPrivacy, onOpen, onSaved,
}) {
  const finding = !onPick;
  if (finding) { onRemove = undefined; onCreate = undefined; }
  // A sheet that can save a video can take it back out: a member row arms a
  // removal and Undo reverses a save, and both call onRemove.
  if (onPick && !onRemove) throw new Error('[pls] createSheet: onPick needs onRemove');
  const uid = 'pls' + Math.random().toString(36).slice(2, 8);
  const host = document.createElement('pls-save-sheet');
  const shadow = host.attachShadow({ mode: 'closed' });
  const css = new CSSStyleSheet();
  css.replaceSync(PLS_CSS);
  shadow.adoptedStyleSheets = [css];

  // ── Keystrokes stop here ──────────────────────────────────────────────────
  // While the sheet is open the keyboard is ours, and the host page must not see
  // it. This is not theoretical: YouTube binds single-key shortcuts on `document`
  // (f fullscreen, k play/pause, m mute, t theater, j/l seek, digits scrub), and
  // guards them with the usual "ignore this if the user is typing" check against
  // the event target.
  //
  // That guard cannot see us. Events from inside a shadow root are RETARGETED on
  // the way out, so by the time the event reaches `document` its target is the
  // host element — `<pls-save-sheet>`, which is not an input — and the guard
  // waves it through. `document.activeElement` reports the host for the same
  // reason. Measured: typing "f" into the search field toggled fullscreen.
  //
  // `showModal()` does not help either. It makes the rest of the page `inert`,
  // which blocks focus and pointer hits, but document-level key listeners still
  // fire. So we stop the events at the boundary they are escaping through.
  //
  // Bubble phase, on the host: our own handlers live below it and have already
  // run. This cannot block a capture-phase listener on window/document — nothing
  // inside the tree can — but YouTube's shortcuts are bubble-phase, and
  // tests/e2e/specs/intent-chain.sh checks the real thing on a real watch page
  // rather than trusting this comment.
  //
  // It costs one thing, and it is not obvious: the UA's close watcher for
  // <dialog> also sits above the host, so Escape stops closing the sheet unless
  // we handle it ourselves. The keydown handler below does.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }

  const dlg = document.createElement('dialog');
  // The field is the title, so the name lives on the dialog itself.
  const job = finding ? 'Open a playlist' : 'Save to playlist';
  dlg.setAttribute('aria-label', job);

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = job;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Search playlists');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', uid + '-l');

  const readout = plsEl('div', 'readout');
  readout.title = 'Playlists matching your search';
  // The bordered box around the two. A press on its border or on the count is a
  // press on the field: focus goes to (or stays in) the input.
  const field = plsEl('div', 'field');
  field.append(input, readout);
  field.addEventListener('mousedown', (e) => {
    if (e.target === input) return;
    e.preventDefault();
    input.focus();
  });

  const closeBtn = plsEl('button', 'x');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.append(plsIcon(PLS_CROSS));

  const head = plsEl('header', 'head');
  // The heading is the video being saved. The finder has no video.
  const ttl = plsEl('h2', 'ttl', finding ? 'Your playlists' : '');
  ttl.dir = 'auto';

  const list = plsEl('div', 'list');
  list.id = uid + '-l';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Your playlists');
  // Chrome makes any scrollable container a tab stop so a keyboard user can reach
  // its scrollbar. This one is already fully keyboard-driven from the query field,
  // so that stop is pure noise — and worse, it exists only when the list happens to
  // overflow, which made the number of Tabs to anything else in the sheet depend on
  // how many playlists matched. The listbox of a combobox does not belong in the
  // tab order anyway; the field owns focus and aria-activedescendant owns the row.
  list.tabIndex = -1;

  const status = plsEl('div', 'status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const cancelRemoveBtn = plsEl('button', null, 'Cancel');
  cancelRemoveBtn.type = 'button';
  // Arming a removal moves focus here. The question it answers is the status
  // line, so that line is what describes it.
  status.id = uid + '-s';
  cancelRemoveBtn.setAttribute('aria-describedby', status.id);
  const confirmRemoveBtn = plsEl('button', 'danger', 'Remove');
  confirmRemoveBtn.type = 'button';
  const confirmRemove = plsEl('div', 'confirm');
  confirmRemove.hidden = true;
  confirmRemove.append(cancelRemoveBtn, confirmRemoveBtn);
  // Undo for the most recent save. No confirmation: it reverses the user's own
  // action of a moment ago, which is the opposite of a surprise.
  const undoBtn = plsEl('button', 'undo', 'Undo');
  undoBtn.type = 'button';
  undoBtn.hidden = true;

  // The id is diagnostic, not user-facing: it goes on the host element where
  // console-poking and e2e specs can still reach it, and never on screen.
  if (videoId) host.setAttribute('data-video-id', videoId);
  // `setTitle` lets the caller fill the heading in once the name has been
  // fetched, which happens after the sheet is already on screen — the sheet
  // must open instantly on intent, so nothing in it waits on a network round
  // trip. A name that lands late fades into the row held for it (see .head).
  // The finder's heading is fixed: it has no video to name.
  function setTitle(t) {
    if (finding) return;
    const name = t == null ? '' : String(t).trim();
    const late = !ttl.textContent && name && dlg.open;
    ttl.textContent = name;
    plsAttr(ttl, 'title', name);
    if (late) plsAnimate(ttl, [{ opacity: 0 }, { opacity: 1 }], 200, 'ease-out');
  }
  setTitle(videoTitle);

  // Ordering. A plain button beside the query, in the natural tab order, that cycles. No chord:
  // every modifier+letter that is free on one platform is taken on the other, and
  // Option+letter types a real character into a field people search in — a sort
  // shortcut that eats a keystroke someone meant for the query is a worse bug
  // than no shortcut. One Tab from the field reaches it; a click reaches it; and
  // typing anywhere puts focus straight back in the query (see the keydown
  // handler), so wandering here never costs the common path a keystroke.
  let sortIdx = Math.max(0, PLS_SORTS.findIndex((s) => s.id === sort));
  const sortBtn = plsEl('button', 'sort');
  sortBtn.type = 'button';
  sortBtn.append(plsIcon(PLS_SORT));

  // The button is an icon: the order it is on is said here and nowhere else.
  function paintSort() {
    const s = plsSortAt(sortIdx);
    // The name is the announcement: activating a cycling button re-reads it, so
    // the change is spoken without hijacking the status line's live region —
    // that region is reserved for what happened to the user's playlists.
    sortBtn.setAttribute('aria-label', `Sort order: ${s.say}. Activate to change.`);
    sortBtn.title = `Sort: ${s.say}.` +
      (finding ? '' : ' Playlists you’re already in stay at the top.');
  }

  function setSort(next) {
    cancelRemoval(false);
    sortIdx = (next + PLS_SORTS.length) % PLS_SORTS.length;
    paintSort();
    // Every row just moved, so the cursor cannot keep its index — treat it like a
    // new query and reopen on the top target. Unlike a new query, the rows that
    // stay on screen glide to their new places, so the reorder can be followed.
    lastQ = null;
    render({ glide: true });
    onSort?.(plsSortAt(sortIdx).id);
  }
  paintSort();

  // ── New playlist ─────────────────────────────────────────────────────────
  // One create control, where YouTube puts it. It opens what YouTube's own
  // dialog asks for (a title and a visibility) in the footer it sits in, with
  // the title taken from the query. Enter on a query that matches nothing opens
  // the same form. Nothing in the list creates: the list is playlists only, and
  // the search field is never also a name field.
  const newBtn = onCreate ? plsEl('button', 'new-btn') : null;
  const composer = onCreate ? plsEl('div', 'compose') : null;
  const titleIn = document.createElement('input');
  const visSel = document.createElement('select');
  const cancelCreateBtn = plsEl('button', null, 'Cancel');
  const createBtn = plsEl('button', 'primary', 'Create');
  if (newBtn && composer) {
    newBtn.type = 'button';
    newBtn.append(plsIcon(PLS_PLUS), plsEl('span', null, 'New playlist'));
    newBtn.addEventListener('click', () => openCompose(input.value.trim()));

    composer.hidden = true;
    composer.setAttribute('role', 'group');
    titleIn.type = 'text';
    titleIn.placeholder = 'Choose a title';       // YouTube's wording
    titleIn.maxLength = 150;                      // YouTube's limit for a title
    titleIn.autocomplete = 'off';
    titleIn.id = uid + '-t';
    const titleLbl = plsEl('label', null, 'New playlist');
    titleLbl.htmlFor = titleIn.id;
    titleIn.addEventListener('input', paintCompose);
    visSel.className = 'priv';
    visSel.setAttribute('aria-label', 'Visibility');
    for (const x of PLS_PRIVACY) visSel.append(new Option(x.label, x.id));
    visSel.addEventListener('change', () => onPrivacy?.(visSel.value));
    const vis = plsEl('span', 'vis');
    vis.append(visSel);
    cancelCreateBtn.type = 'button';
    cancelCreateBtn.addEventListener('click', () => closeCompose());
    createBtn.type = 'button';
    createBtn.addEventListener('click', submitCompose);
    const acts = plsEl('div', 'confirm');
    acts.append(cancelCreateBtn, createBtn);
    const row = plsEl('div', 'compose-row');
    row.append(vis, acts);
    composer.append(titleLbl, titleIn, row);
  }

  // DOM order is tab order: close, then the field, then — one Tab away — the sort.
  head.append(ttl, closeBtn, field, sortBtn);

  const foot = plsEl('div', 'foot');
  foot.append(status, confirmRemove, undoBtn);

  // "New playlist" sits where YouTube puts it: a full-width button in the footer.
  const pfoot = plsEl('div', 'pfoot');
  if (newBtn && composer) pfoot.append(newBtn, composer);

  const reviewPrompt = plsEl('section', 'review-prompt');
  reviewPrompt.hidden = true;
  reviewPrompt.setAttribute('aria-label', 'Rate YouTube Playlist Search');
  const reviewText = plsEl('p', null, 'Finding your playlists faster? Share an honest review of YouTube Playlist Search.');
  const reviewActions = plsEl('div', 'review-actions');
  const rateBtn = plsEl('button', 'review-button', 'Rate extension');
  rateBtn.type = 'button';
  const dismissReviewBtn = plsEl('button', 'review-button', 'No thanks');
  dismissReviewBtn.type = 'button';
  dismissReviewBtn.addEventListener('click', hideReview);
  reviewActions.append(rateBtn, dismissReviewBtn);
  reviewPrompt.append(reviewText, reviewActions);

  dlg.append(head, list, foot, ...(newBtn ? [pfoot] : []), reviewPrompt);
  shadow.append(dlg);
  document.documentElement.append(host);

  let data = [];                 // {id, title, member}
  const state = new Map();       // id -> add/remove pending, success, or error
  // The playlist a removal is waiting on confirmation for, as setData gave it.
  /** @type {any} */
  let armedRemove = null;
  // Every save and removal this sheet made, newest last. Undo (the footer button,
  // or Ctrl/⌘+Z while the query is empty) reverses the newest and exposes the one
  // before it, so a run of saves can be walked back one at a time. Entries hold
  // ids, not row objects: a background refresh replaces the objects. An entry is
  // pushed when its write is made, not when YouTube confirms it, so Undo is there
  // at once; `wrote` records whether the write actually landed, which is what an
  // Undo queued behind it checks before reversing anything.
  /** @typedef {{kind: 'add' | 'remove', id: string, wrote?: boolean}} PlsUndo */
  /** @type {PlsUndo[]} */
  const undoStack = [];
  // Playlists made in this sheet, drafts included. A refresh fetched before one
  // existed must not erase it.
  /** @type {any[]} */
  const made = [];
  let steered = false;           // the user has put the cursor somewhere themselves
  visSel.selectedIndex = Math.max(0, PLS_PRIVACY.findIndex((x) => x.id === privacy));
  let dead = false;
  // Where the library is. One value, so "not here yet", "here and empty" and
  // "could not be fetched" cannot be mistaken for one another: only `ready`
  // has a list that Enter may create into.
  //   loading   skeletons
  //   waiting   it has taken long enough to stop promising rows
  //   ready     setData has been called; `data` is the library, possibly empty
  //   failed    setFailed has been called; `failure` says why
  /** @type {'loading' | 'waiting' | 'ready' | 'failed'} */
  let phase = 'loading';
  let failure = '';
  let shown = [];                // playlists currently rendered
  let nodes = [];                // row elements for shown[0 .. nodes.length - 1]
  /** @type {Map<string, PlsRow>} */
  let drawn = new Map();         // playlist id -> its row, for exactly the rows in `nodes`
  /** @type {{key: string, nodes: HTMLElement[]}} */
  let extra = { key: '', nodes: [] }; // what follows the rows in the list (see trail)
  /** @type {HTMLElement | null} */
  let lit = null;                // the row wearing the cursor
  let rowsMade = 0;              // numbers each row's element id
  let active = 0;
  /** @type {string | null} */
  let lastQ = null;
  let rest = false;
  /** @type {number | null} */
  let pressedPointer = null;
  let renderPending = false;
  let releaseTimer;
  // The status line is an aria-live region, so what it currently asserts matters
  // beyond the pixels. `restingStatus` is the last thing the caller set. An
  // operation's own line ("Saved to …", "Removed from …", a failure, a removal
  // prompt) overwrites it and stays until the next one. Only a cancelled
  // removal puts it back (cancelRemoval). It also blocks the review prompt
  // while set (canOfferReview).
  let restingStatus = '';
  let reviewOffered = false;

  // The one way a control goes away. Focus never stays on something hidden:
  // from there it falls to <body>, outside the sheet, and the keyboard with it.
  /** @param {HTMLElement} node */
  function hide(node) {
    if (node.contains(shadow.activeElement)) input.focus();
    node.hidden = true;
  }

  function hideReview() { hide(reviewPrompt); }

  function canOfferReview() {
    return !finding && !dead && phase === 'ready' && !creating && !armedRemove && !restingStatus && !reviewOffered &&
      (!composer || composer.hidden) &&
      pressedPointer === null &&
      reviewPrompt.hidden && ![...state.values()].some(
        (s) => s === 'adding' || s === 'removing' || s === 'error' || s === 'remove-error',
      );
  }

  // ── Motion bookkeeping ────────────────────────────────────────────────────
  const openedAt = performance.now();
  let lastKind = '';             // skeleton | rows | note: what the list last held
  /** @type {Animation | null} */
  let ease = null;               // the list's box, while it eases to a new height

  const patienceTimer = setTimeout(() => { phase = 'waiting'; render(); }, PLS_LOAD_PATIENCE);

  function setStatus(t) {
    if (dead) return;
    const s = t == null ? '' : String(t);
    if (status.textContent === s) return;
    status.textContent = s;
    // The line clamps at two; the tooltip never truncates.
    plsAttr(status, 'title', s);
    // A new line arrives instead of overwriting the old one in place.
    if (s) plsAnimate(status, plsEnter(4, false), 200);
  }

  // The placeholder names the job until the library lands, then names the
  // tool: "what is this" first, "what do I do" once there is something to do.
  function setPlaceholder() {
    input.placeholder = data.length
      ? `Search ${data.length} ${plsPlural(data.length, 'playlist')}`
      : job;
  }

  // The session ends at once; the pixels leave in 150ms. onClose fires now and
  // the sheet takes no further updates, but the host stays until the exit has
  // played, closing the dialog first if a caller tore it down while open.
  function destroy() {
    if (dead) return;
    dead = true;
    clearTimeout(patienceTimer);
    clearTimeout(releaseTimer);
    life.abort();
    resized.disconnect();
    if (dlg.open) dlg.close();
    setTimeout(() => host.remove(), PLS_OUT_MS + 50);
    onClose?.();
  }

  // The list's height is the layout's: as tall as its rows, up to the room the
  // dialog has (see .list). Nothing sets it from script, so nothing can lag
  // behind the footer, the review prompt or the window changing that room.
  // When a render changes what the list holds, the box eases from the height it
  // had to the height it now has, so a narrowing query does not yank the
  // sheet's bottom edge. Only the box moves; the rows inside are already final.
  /** @param {number} from the list's height before the render */
  function easeList(from) {
    ease?.cancel();
    ease = null;
    const to = list.offsetHeight;
    if (from === to || plsCalm()) return;
    ease = plsAnimate(list, [{ height: `${from}px` }, { height: `${to}px` }], 150);
  }
  // The footer, header and New playlist bar change the room the list has. When
  // the footer opens under a save, it must not cover the row that was saved: a
  // cursor row it starts to clip rides up with it, frame by frame. A row already
  // scrolled out of view is left there.
  function keepCursor() {
    const cur = nodes[active];
    if (!cur) return;
    const bottom = cur.offsetTop + cur.offsetHeight;
    const edge = list.scrollTop + list.clientHeight;
    if (bottom > edge && cur.offsetTop < edge) list.scrollTop = bottom + PLS_PAD - list.clientHeight;
  }
  const resized = new ResizeObserver(keepCursor);
  // What surrounds the list, not the list: its own box easing open is a row
  // being revealed, not one being covered.
  for (const n of [head, foot, pfoot, reviewPrompt]) resized.observe(n);
  // Everything this sheet registers outside its own tree is tied to this, so
  // tearing down cannot miss one.
  const life = new AbortController();
  // A shorter window is less room for the list as well, and none of the parts
  // observed above changes size when it happens.
  window.addEventListener('resize', keepCursor, { signal: life.signal });

  // Where each on-screen row is now, by playlist. Measured with transforms, so a
  // glide interrupted mid-flight carries on from where the row really is.
  function onScreen() {
    const a = Math.max(0, Math.floor(list.scrollTop / PLS_ROW_H) - 1);
    const b = Math.min(nodes.length, Math.ceil((list.scrollTop + list.clientHeight) / PLS_ROW_H) + 1);
    return [a, b];
  }
  // `top` is where the row is drawn (transforms included); `rest` is where the
  // layout has it, within the list's window.
  const restOf = (n) => n.offsetTop - list.scrollTop;
  function measure() {
    /** @type {Map<string, {top: number, rest: number}>} */
    const m = new Map();
    const [a, b] = onScreen();
    for (let i = a; i < b; i++) m.set(shown[i].id, { top: nodes[i].getBoundingClientRect().top, rest: restOf(nodes[i]) });
    return m;
  }

  // Rows that moved slide from where they were to where they are (FLIP). A row
  // that was not on screen before fades in. Reduced motion: every moved row
  // cross-fades in place instead.
  /** @param {ReturnType<typeof measure>} before */
  function glide(before) {
    if (!before.size) return;
    const calm = plsCalm();
    const reach = list.clientHeight + PLS_ROW_H;
    const [a, b] = onScreen();
    for (let i = a; i < b; i++) {
      // lay() has just given every playlist on screen its row.
      const r = drawn.get(shown[i].id);
      if (!r) throw new Error(`[pls] glide: no row drawn for playlist ${shown[i].id}`);
      const n = r.node;
      const was = before.get(shown[i].id);
      // A row still gliding to the place it is still bound for is left to finish.
      if (r.go && was && Math.abs(was.rest - restOf(n)) < 1) continue;
      // Otherwise that glide ends here: `before` holds where it had got to, and
      // what is measured next has to be the row's resting place, not a row in flight.
      if (r.go) { r.go.cancel(); r.go = null; n.classList.remove('lift', 'far'); }
      if (!was) { plsAnimate(n, [{ opacity: 0 }, { opacity: 1 }], 200, 'ease-out'); continue; }
      const dy = Math.max(-reach, Math.min(reach, was.top - n.getBoundingClientRect().top));
      if (Math.abs(dy) < 1) continue;
      if (calm) { plsAnimate(n, [{ opacity: 0 }, { opacity: 1 }], 150, 'ease-out'); continue; }
      // Every moving row rides on the sheet's own colour, so two rows crossing
      // occlude rather than overprint; one jumping several places rides highest.
      n.classList.add('lift');
      if (Math.abs(dy) > PLS_ROW_H) n.classList.add('far');
      const go = plsAnimate(n, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], PLS_SWAP_MS);
      if (go) { r.go = go; go.onfinish = () => { r.go = null; n.classList.remove('lift', 'far'); }; }
    }
  }

  // A render that does not glide (a keystroke, a create) puts every row where it
  // belongs at once. A row still mid-glide from the render before would go on
  // sliding, raised and opaque, across a list that has since changed under it.
  function land() {
    for (const r of drawn.values()) {
      if (!r.go) continue;
      r.go.cancel();
      r.go = null;
      r.node.classList.remove('lift', 'far');
    }
  }

  // An undo button or removal prompt that appears in a footer already showing
  // scales in from the press size rather than popping.
  function popIn(n) { plsAnimate(n, plsPop(), 150, 'ease-out'); }

  // ── Rows ──────────────────────────────────────────────────────────────────
  // A row's node is made once, when its playlist comes into the rows drawn (the
  // first page, and each further page as the list is scrolled), and lives until
  // that playlist leaves them. Every render in between brings the same node
  // up to date in place, so nothing a row is in the middle of (its picture, a
  // hover, a press, a cross-fade, a glide) is thrown away by a refresh that did
  // not change it. Three things hold that up, and each can be checked by reading:
  //   · rowFor() is the only place a row node is made, and lay() is its only
  //     caller, for a playlist id that `drawn` does not hold;
  //   · place() is the only place the list's children are added, moved or removed;
  //   · every write in draw() sits behind a comparison with what the row already
  //     shows, so drawing the same thing twice writes nothing.
  // A row holds no playlist object and no index. Which playlist it stands for is
  // read off the list when it matters (rowAt): nodes[i] is the row of shown[i].
  // Its element id is its own, made with it and never rewritten, so the id that
  // `aria-activedescendant` names cannot come to mean a different playlist.
  /**
   * One row: its nodes, and what they are showing now.
   * @typedef {object} PlsRow
   * @property {HTMLButtonElement} node
   * @property {HTMLElement} stk
   * @property {HTMLElement} th
   * @property {HTMLElement} txt
   * @property {HTMLElement} t
   * @property {HTMLElement} sub
   * @property {HTMLElement} gut
   * @property {string | null} title      title and query the title was written for
   * @property {string | null} thumb      plsThumbKey of the picture drawn
   * @property {string} cls               the state class it wears
   * @property {string | null} facts      privacy, count and state word, as written
   * @property {HTMLElement | null} pv
   * @property {HTMLElement | null} cnt
   * @property {HTMLElement | null} tag
   * @property {string} word              the state word `tag` holds
   * @property {string | null} mark       the bookmark path showing
   * @property {string | null} from       the bookmark it last changed from
   * @property {number} at                when that change's cross-fade began
   * @property {Animation | null} go      its glide, while it is moving
   */

  /** @returns {PlsRow} */
  function rowFor() {
    const node = /** @type {HTMLButtonElement} */ (plsEl('button', 'row'));
    node.type = 'button';
    node.id = `${uid}-r${++rowsMade}`;
    node.setAttribute('role', 'option');
    node.setAttribute('aria-selected', 'false');
    // Out of the tab order, per the combobox pattern: the query field holds focus
    // and `aria-activedescendant` names the current row. These are <button>s, so
    // without this every one of them is a tab stop — 200 presses to get past the
    // list to anything else in the sheet, which is not a tab order, it is a wall.
    // A press does not move focus to them either (see the list's mousedown).
    node.tabIndex = -1;

    // A YouTube list item: title over an optional subtitle, bookmark trailing.
    const lead = plsEl('span', 'lead');
    lead.setAttribute('aria-hidden', 'true');
    const stk = plsEl('span', 'stk');
    const th = plsEl('span', 'th');
    lead.append(stk, th);
    const txt = plsEl('span', 'txt');
    const t = plsEl('span', 't');
    // A right-to-left title elides at its own end, not through its first words.
    t.dir = 'auto';
    txt.append(t);
    const gut = plsEl('span', 'gut');
    node.append(lead, txt, gut);
    return {
      node, stk, th, txt, t, sub: plsEl('span', 'sub'), gut,
      title: null, thumb: null, cls: '', facts: null,
      pv: null, cnt: null, tag: null, word: '', mark: null, from: null, at: -Infinity, go: null,
    };
  }

  // One of the subtitle's facts (privacy, count): made when there is something to
  // say, rewritten when it changes, gone when there is not.
  /** @param {HTMLElement | null} el @param {string} cls @param {string | null} text */
  function fact(el, cls, text) {
    if (text == null) return null;
    const n = el ?? plsEl('span', cls);
    if (!el) n.setAttribute('aria-hidden', 'true');
    if (n.textContent !== text) n.textContent = text;
    return n;
  }

  // The subtitle reads as YouTube's does — privacy first — then the count, then
  // the state word of a session change. Membership adds no word: the filled
  // bookmark carries it. A fact that has not changed keeps its node and its
  // place; only the bullets between them are laid again.
  /** @param {PlsRow} r @param {string | null} priv @param {string | null} vids @param {string} word @param {boolean} live */
  function writeSub(r, priv, vids, word, live) {
    const facts = `${priv}\n${vids}\n${word}`;
    if (r.facts === facts) return;
    r.facts = facts;
    r.pv = fact(r.pv, 'pv', priv);
    r.cnt = fact(r.cnt, 'cnt', vids);
    if (r.word !== word) {
      r.word = word;
      r.tag = word ? plsEl('span', 'tag', word) : null;
      // A word that changed while the user watched fades in. The fade is started
      // here and nowhere else, so it plays once per change.
      if (r.tag && live) r.tag.animate([{ opacity: 0 }, { opacity: 1 }], { duration: PLS_SWAP_MS, easing: PLS_EASE });
    }
    const want = [r.pv, r.cnt, r.tag].filter((f) => f !== null);
    for (const c of [...r.sub.children]) if (!want.includes(/** @type {HTMLElement} */ (c))) r.sub.removeChild(c);
    /** @type {ChildNode | null} */
    let at = r.sub.firstChild;
    for (const f of want) { if (f === at) at = at.nextSibling; else r.sub.insertBefore(f, at); }
    for (const f of want.slice(1)) r.sub.insertBefore(plsEl('span', 'sep'), f);
    if (want.length && !r.sub.parentNode) r.txt.append(r.sub);
    else if (!want.length && r.sub.parentNode) r.txt.removeChild(r.sub);
  }

  // The bookmark. One that changes while the user watches holds both glyphs in
  // one cell, the old fading out under the new, and the old one is taken out
  // when its fade ends. The fades are started here, by the change, and nowhere
  // else: nothing a later render does to the row can play them again.
  /** @param {PlsRow} r @param {string} mark @param {boolean} live */
  function writeMark(r, mark, live) {
    if (r.mark === mark) return;
    const now = performance.now();
    if (r.mark !== null) {
      // Reversed mid-fade (a save failing at once): the new fade starts where the
      // old one had got to, so nothing flashes back to full strength.
      const t = Math.min(1, (now - r.at) / PLS_SWAP_MS);
      r.at = !live ? -Infinity : mark === r.from ? now - (1 - t) * PLS_SWAP_MS : now;
    }
    r.from = r.mark ?? mark;
    r.mark = mark;
    const into = plsIcon(mark);
    if (now - r.at >= PLS_SWAP_MS) { r.gut.replaceChildren(into); return; }
    const out = plsIcon(r.from);
    const frames = plsSwap();
    const how = { duration: PLS_SWAP_MS, easing: PLS_EASE, delay: r.at - now };
    into.animate(frames, how);
    out.animate([frames[1], frames[0]], { ...how, fill: 'forwards' }).onfinish = () => out.remove();
    r.gut.replaceChildren(out, into);
  }

  // Bring a row up to date with its playlist.
  // `live`: the row was already on screen and this render is not a new query, so
  // a state that changed since the last one is a change the user is watching,
  // and it animates.
  /** @param {PlsRow} r @param {any} p @param {string[]} toks @param {boolean} live */
  function draw(r, p, toks, live) {
    const b = r.node;
    const title = `${p.title}\n${toks.join(' ')}`;
    if (r.title !== title) { r.title = title; r.t.replaceChildren(); plsWriteTitle(r.t, p, toks); }
    const thumb = plsThumbKey(p);
    if (r.thumb !== thumb) { r.thumb = thumb; plsDrawThumb(r.stk, r.th, p); }

    // A session state wins; otherwise the row is a member or a plain target.
    // Tri-state: only an explicit `true` is a claim. `false` and `undefined`
    // both render bare — we will not draw an affordance for an answer we do
    // not have, and an unmarked row is simply a target.
    const rs = PLS_ROW_STATES[state.get(p.id)] ?? PLS_ROW_STATES[p.member === true ? 'member' : 'idle'];
    if (r.cls !== rs.cls) {
      if (r.cls) b.classList.remove(r.cls);
      if (rs.cls) b.classList.add(rs.cls);
      r.cls = rs.cls;
    }
    plsAttr(b, 'aria-busy', rs.busy ? 'true' : '');
    plsAttr(b, 'aria-disabled', rs.disabled ? 'true' : '');

    // Only what YouTube actually reported is drawn; absent means absent.
    const n = typeof p.count === 'number' ? p.count : null;
    const vids = n == null ? null : `${n.toLocaleString()} ${plsPlural(n, 'video')}`;
    const priv = typeof p.privacy === 'string' ? p.privacy : null;
    writeSub(r, priv, vids, rs.word, live);
    // A finder's row is a link to the playlist, not a save target: no bookmark.
    if (!finding) writeMark(r, rs.mark, live);

    // Names the row for assistive tech and, via the tooltip, un-truncates it.
    const say = p.title + (rs.sayCount ? (priv ? `, ${priv}` : '') + (vids ? `, ${vids}` : '') : '') + rs.say;
    if (b.getAttribute('aria-label') !== say) b.setAttribute('aria-label', say);
    const tip = p.title + (rs.tip ?? '');
    if (b.getAttribute('title') !== tip) b.title = tip;
  }

  // Head line (which may mix text and spans, and must stay one flowing
  // sentence) over an optional quieter second line that says what to do next.
  function note(headKids, sub) {
    const n = plsEl('div', 'note');
    n.setAttribute('role', 'presentation');
    const h = plsEl('span', 'h');
    h.append(...(Array.isArray(headKids) ? headKids : [headKids]));
    n.append(h);
    if (sub) {
      if (typeof sub === 'string') n.append(plsEl('span', 's', sub));
      else n.append(sub);
    }
    return n;
  }

  function skeletons() {
    return Array.from({ length: 13 }, () => {
      const n = plsEl('div', 'sk');
      n.setAttribute('role', 'presentation');
      n.append(plsEl('span'));
      return n;
    });
  }

  // The form replaces the button it came from, and gives it back on Cancel,
  // Escape or Create. `focus: false` is for a failed create coming back while
  // the user is typing somewhere else.
  /** @param {string} name @param {{focus?: boolean}} [how] */
  function openCompose(name, { focus = true } = {}) {
    if (!newBtn || !composer || dead) return;
    hideReview();
    cancelRemoval(false);
    titleIn.value = name.slice(0, titleIn.maxLength);
    paintCompose();
    if (composer.hidden) {
      hide(newBtn);
      composer.hidden = false;
      plsAnimate(composer, plsEnter(4, false), 200);
    }
    // Selected, so a title carried over from the query is replaced by typing.
    if (focus) { titleIn.focus(); titleIn.select(); }
  }
  function closeCompose() {
    if (!newBtn || !composer || composer.hidden) return;
    hide(composer);
    newBtn.hidden = false;
  }
  // Create needs a title, and waits for a create already on its way.
  function paintCompose() {
    createBtn.disabled = creating || !titleIn.value.trim();
  }
  function submitCompose() {
    const name = titleIn.value.trim();
    if (!name || creating) return;
    closeCompose();
    create(name);
  }

  // A row is drawn in the member group while a save to it is in flight, and out
  // of it while a removal is: the optimistic answer, decided once per write.
  function isIn(p) {
    const st = state.get(p.id);
    if (st === 'adding' || st === 'added' || st === 'remove-error') return true;
    if (st === 'removing' || st === 'removed' || st === 'error') return false;
    return p.member === true;
  }

  // What follows the rows in the list: placeholders while the library loads, or
  // a note when there is nothing to list. Made again only when what it says
  // changes. Nothing here creates: "New playlist" in the footer is the one way.
  /** @param {string} raw the query as typed */
  function trail(raw) {
    let key = '';
    /** @type {() => HTMLElement[]} */ let build = () => [];
    if (phase === 'loading') { key = 'skeleton'; build = skeletons; }
    else if (phase === 'waiting') {
      key = 'waiting';
      build = () => [note('Still waiting on YouTube.', 'Your playlists haven’t arrived yet.')];
    } else if (phase === 'failed') {
      key = `failed\n${failure}`;
      build = () => {
        const n = note('Couldn’t load your playlists.', failure);
        // The one note that is news: it is announced, like the status line is.
        n.setAttribute('role', 'alert');
        return [n];
      };
    } else if (!data.length) {
      key = 'empty';
      build = () => [note(
        'No playlists yet.',
        onCreate ? 'Make your first with New playlist, below.' : 'Create one on YouTube and it will show up here.',
      )];
    } else if (!shown.length) {
      key = `none\n${raw}`;
      build = () => [note(
        ['No playlist matches ', plsEl('span', 'q', '“' + raw + '”')],
        onCreate ? 'Press Enter to make it a new playlist.' : 'Try a shorter word.',
      )];
    }
    if (extra.key !== key) extra = { key, nodes: build() };
  }

  // Make the list hold exactly `kids`, in order. A child that is to stay is not
  // touched unless it is out of order: the longest run of children already in
  // order stays where it is, and only the others are put in around it.
  /** @param {HTMLElement[]} kids */
  function place(kids) {
    const keep = new Set(kids);
    for (const c of [...list.children]) if (!keep.has(/** @type {HTMLElement} */ (c))) list.removeChild(c);
    /** @type {Map<Element, number>} */
    const at = new Map();
    for (const c of list.children) at.set(c, at.size);
    const stay = plsRising(kids.map((n) => at.get(n) ?? -1));
    /** @type {HTMLElement | null} */
    let next = null;
    for (let i = kids.length - 1; i >= 0; i--) {
      if (!stay.has(i)) list.insertBefore(kids[i], next);
      next = kids[i];
    }
  }

  // Draw the first `count` playlists of `shown`. A playlist that already has a
  // row keeps it; one that has none gets one here, and nowhere else; a row whose
  // playlist is no longer among them is dropped by place().
  /** @param {number} count @param {string[]} toks @param {boolean} live */
  function lay(count, toks, live) {
    /** @type {Map<string, PlsRow>} */
    const now = new Map();
    nodes = [];
    for (let i = 0; i < count; i++) {
      const p = shown[i];
      const had = drawn.get(p.id);
      const r = had ?? rowFor();
      draw(r, p, toks, live && !!had);
      now.set(p.id, r);
      nodes.push(r.node);
    }
    drawn = now;
    place([...nodes, ...extra.nodes]);
  }

  // `glide`: rows still on screen afterwards slide to their new places. On by
  // default for a render that is not a new query (a write, a refresh, a late
  // membership answer); typing never glides, because it happens per keystroke.
  /** @param {{glide?: boolean}} [how] */
  function render(how = {}) {
    if (dead) return;
    // Keep the pressed row (including its SVG) attached until the native click.
    if (pressedPointer !== null) { renderPending = true; return; }
    const from = list.offsetHeight;
    const raw = input.value.trim();
    const toks = plsTokens(raw);
    const q = toks.join(' ');
    // `rest`: a refresh the user has not steered re-rests the cursor like a new
    // query does, but it is still the same query, so its changes animate.
    const same = q === lastQ;
    // Coming from an empty list there is no cursor to keep either, whoever
    // scrolled what: the first rows to arrive get one.
    const fresh = !same || rest || !shown.length;
    rest = false;
    const before = (how.glide ?? same) && dlg.open ? measure() : null;
    const keepScroll = fresh ? 0 : list.scrollTop;
    // A re-render that is not a new query (a save landing, membership arriving
    // late) can move rows. The cursor follows the PLAYLIST, not the index —
    // otherwise Enter could act on whichever row slid under it.
    const activeId = fresh ? null : shown[active]?.id;
    const keepRendered = fresh ? 0 : nodes.length;
    lastQ = q;

    const matches = plsOrder(
      toks.length ? data.filter((p) => plsMatches(p, toks)) : data,
      sortIdx,
      toks,
      isIn,
    );
    // Ordering happens BEFORE paging, so the first page is the best rows under
    // the current mode rather than the ones that happened to arrive first.
    shown = matches;
    trail(raw);
    lay(Math.min(shown.length, Math.max(PLS_PAGE, keepRendered)), toks, same);
    paintCompose();

    const count = toks.length && phase === 'ready' ? `${matches.length} of ${data.length}` : '';
    if (readout.textContent !== count) readout.textContent = count;

    plsAttr(input, 'aria-expanded', shown.length ? 'true' : 'false');
    // Rest on the first add target. Removal remains reachable with the arrows,
    // but Enter at rest must not arm a destructive action without navigation.
    if (fresh) active = shown.findIndex(canAdd);
    else {
      const j = activeId ? shown.findIndex((x) => x.id === activeId) : -1;
      active = j > -1 ? j : Math.min(active, Math.max(0, shown.length - 1));
    }
    if (active >= nodes.length) grow(active + 1);
    list.scrollTop = keepScroll;
    paint(false);
    if (before) glide(before); else land();
    reveal();
    if (dlg.open) easeList(from);
  }

  // What the list holds changing kind gets a little motion; within a kind, the
  // contents simply update. The first load, if the skeletons were ever visible,
  // resolves as one piece. An empty or no-match note fades in when it appears.
  function reveal() {
    const kind = phase === 'loading' ? 'skeleton' : nodes.length ? 'rows' : 'note';
    if (kind === lastKind) return;
    if (lastKind === 'skeleton' && performance.now() - openedAt > 150) {
      plsAnimate(list, plsEnter(), 300, 'ease-out');
    } else if (kind === 'note' && lastKind) {
      plsAnimate(list.querySelector('.note'), [{ opacity: 0 }, { opacity: 1 }], 150, 'ease-out');
    }
    lastKind = kind;
  }

  // Draw rows up to index `to` (exclusive), a page at a time. The rows already
  // there are the same rows afterwards; the new ones follow them.
  function grow(to) {
    const end = Math.min(shown.length, Math.max(to, nodes.length + PLS_PAGE));
    if (end <= nodes.length) return;
    lay(end, plsTokens(input.value.trim()), false);
  }

  function paint(scroll) {
    const cur = nodes[active] ?? null;
    if (lit !== cur) {
      if (lit) { lit.classList.remove('on'); lit.setAttribute('aria-selected', 'false'); }
      if (cur) { cur.classList.add('on'); cur.setAttribute('aria-selected', 'true'); }
      lit = cur;
    }
    const id = cur ? cur.id : '';
    if (input.getAttribute('aria-activedescendant') !== id) input.setAttribute('aria-activedescendant', id);
    if (!scroll || !cur) return;
    const top = cur.offsetTop;
    const bottom = top + cur.offsetHeight;
    if (top - PLS_PAD < list.scrollTop) list.scrollTop = top - PLS_PAD;
    else if (bottom + PLS_PAD > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom + PLS_PAD - list.clientHeight;
    }
  }

  function move(delta) {
    if (!shown.length) return;
    cancelRemoval(false);
    steered = true;
    active = Math.max(0, Math.min(shown.length - 1, active + delta));
    if (active >= nodes.length - 1) grow(active + 2);
    list.classList.add('kb');
    paint(true);
  }

  // Only a write in flight holds a row. Every settled state is pickable, and
  // `member` (set when a write lands) says which way the pick goes: a saved row
  // arms removal, exactly like a row that was already a member when the sheet
  // opened, and a removed row saves again.
  function canPick(p) {
    const cur = state.get(p.id);
    return cur !== 'adding' && cur !== 'removing';
  }

  // A failure line: what failed, then why when the data layer knows (offline,
  // signed out, rate-limited…), then what to do. The sheet does not interpret
  // errors — it only relays a `userMessage` if one was attached.
  function why(e) {
    const m = e && typeof e.userMessage === 'string' ? e.userMessage.trim() : '';
    return m ? ' ' + m : '';
  }

  const byId = (id) => data.find((x) => x.id === id);

  // The footer's Undo always names what it would reverse.
  function paintUndo() {
    const top = undoStack[undoStack.length - 1];
    const p = top && byId(top.id);
    const was = undoBtn.hidden;
    // Not while a playlist is being created: that save has no entry until
    // YouTube answers, so the newest entry is an older save, and Undo beside
    // "Saved to <the new one>" would reverse the wrong thing.
    if (p && onRemove && onPick && !creating) undoBtn.hidden = false; else hide(undoBtn);
    plsAttr(undoBtn, 'aria-label', p ? (top.kind === 'add' ? `Undo save to ${p.title}` : `Undo removal from ${p.title}`) : '');
    plsAttr(undoBtn, 'title', p ? `${undoBtn.getAttribute('aria-label')} (${PLS_UNDO_KEY})` : '');
    if (was && !undoBtn.hidden) popIn(undoBtn);
  }

  // Reverse the newest entry. No confirmation either way: it puts back exactly
  // what the user changed a moment ago, which is the opposite of a surprise. It
  // works the instant a save or removal is made; if that write is still in
  // flight, the reversal queues behind it (see enqueue). The one wait is a
  // playlist being created: its save has no entry until YouTube answers.
  function undo() {
    if (creating) return;
    if (armedRemove) cancelRemoval(false);
    const top = undoStack.pop();
    paintUndo();
    const p = top && byId(top.id);
    if (!p) return;
    if (top.kind === 'add') remove(p, top);
    else add(p, top);
  }

  // Put the cursor on a playlist that just changed, wherever the re-render
  // moved it to.
  function focusRow(id) {
    const i = shown.findIndex((x) => x.id === id);
    if (i > -1) { active = i; paint(false); }
  }

  // ── Writes ────────────────────────────────────────────────────────────────
  // Optimistic: each write redraws its row as done before the request leaves.
  // Writes to one playlist reach YouTube in the order they were made, so an Undo
  // pressed while its save is in flight waits for that save rather than racing
  // it, and when they settle only the newest write for a playlist may redraw it.
  /** @type {Map<string, Promise<unknown>>} */
  const queues = new Map();
  /** @type {Map<string, object>} */
  const newest = new Map();

  /** @template T @param {string} id @param {() => Promise<T>} job @returns {Promise<T>} */
  function enqueue(id, job) {
    // Nothing ahead of it: the job starts now, in the same task as the click.
    // (For a playlist whose membership is still unknown the caller's onPick asks
    // YouTube about that first, so the write itself follows that answer.)
    const prev = queues.get(id);
    const run = prev ? prev.then(job) : job();
    const tail = run.then(() => {}, () => {});
    queues.set(id, tail);
    tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
    return run;
  }

  // A fact YouTube just confirmed, set on the row object the write was made with
  // and on whichever object a refresh has since put in its place.
  function know(p, member) {
    p.member = member;
    const now = byId(p.id);
    if (now) now.member = member;
  }

  function drop(entry) {
    const i = entry ? undoStack.indexOf(entry) : -1;
    if (i > -1) { undoStack.splice(i, 1); paintUndo(); }
  }

  // After the sheet has gone, a failed write is reported by a toast, which can
  // try it again. Its outcome is reported the same way.
  function lateFailure(base, e, work, ok) {
    plsToast(base + why(e), {
      label: 'Try again',
      run: () => work().then(() => plsToast(ok), (e2) => {
        console.warn('[pls] retry failed', e2);
        lateFailure(base, e2, work, ok);
      }),
    });
  }

  let creating = false;
  let drafts = 0;

  async function create(title) {
    const name = (title || '').trim();
    if (!name || !onCreate || creating) return;
    hideReview();
    cancelRemoval(false);
    creating = true;
    steered = true;
    paintUndo();
    // Read once: the form can be reopened and changed while this is in flight.
    const chosen = PLS_PRIVACY[visSel.selectedIndex];
    // The playlist joins the list at once, under a stand-in id until YouTube
    // answers with the real one. Until then it cannot be picked or opened.
    const pl = {
      id: `${uid}-new${++drafts}`, title: name, member: false, privacy: chosen.label, draft: true,
    };
    made.unshift(pl);
    data.unshift(pl);
    if (videoId) state.set(pl.id, 'adding');
    input.value = '';
    setPlaceholder();
    setStatus(videoId ? `Saved to “${name}”.` : `Created “${name}”.`);
    render();
    focusRow(pl.id);
    plsAnimate(nodes[shown.indexOf(pl)], plsEnter(), 300, 'ease-out');
    try {
      const created = await onCreate(name, chosen.id);
      const draftId = pl.id;
      Object.assign(pl, { id: created.id, title: created.title || name, member: Boolean(videoId), draft: false });
      // The draft's row is this playlist's row: it follows it to the real id.
      const row = drawn.get(draftId);
      if (row) { drawn.delete(draftId); drawn.set(pl.id, row); }
      state.delete(draftId);
      // A refresh may already have fetched the playlist under that id. The one
      // made here stands for both: an id is in the list once.
      data = data.filter((x) => x === pl || x.id !== pl.id);
      if (!data.includes(pl)) data.unshift(pl);
      creating = false;
      if (videoId) {
        state.set(pl.id, 'added');
        // Undo takes the video back out; the (now empty) playlist stays, because
        // deleting a playlist is not something a sheet should do on one keypress.
        undoStack.push({ kind: 'add', id: pl.id, wrote: true });
      }
      paintUndo();
      render();
      if (videoId) onSaved?.();
    } catch (e) {
      console.warn('[pls] create playlist failed', name, e);
      creating = false;
      made.splice(made.indexOf(pl), 1);
      data = data.filter((x) => x !== pl);
      state.delete(pl.id);
      setPlaceholder();
      paintUndo();
      const base = `Couldn’t create “${name}”.`;
      if (dead) {
        lateFailure(base, e, () => onCreate(name, chosen.id), `Created “${name}”.`);
        return;
      }
      // The name comes back in the form, so trying again is one Enter. Unless
      // the form is already open on something else the user has started.
      if (composer?.hidden) openCompose(name, { focus: !input.value });
      setStatus(`${base}${why(e)} Try again.`);
      render();
    }
  }

  function canAdd(p) {
    return p.member !== true && canPick(p);
  }

  function disarm() {
    armedRemove = null;
    hide(confirmRemove);
    confirmRemoveBtn.removeAttribute('aria-label');
  }

  function cancelRemoval(focus = true) {
    if (!armedRemove) return;
    disarm();
    setStatus(restingStatus);
    if (focus) input.focus();
  }

  function armRemoval(p) {
    if (armedRemove === p) return;
    hideReview();
    armedRemove = p;
    if (confirmRemove.hidden) { confirmRemove.hidden = false; popIn(confirmRemove); }
    confirmRemoveBtn.setAttribute('aria-label', `Remove from ${p.title}`);
    setStatus(`Remove from “${p.title}”?`);
    cancelRemoveBtn.focus();
  }

  // `cause`: the Undo entry this write reverses. It pushes no entry of its own,
  // because Undo walks back rather than ping-ponging, and it reverses only what
  // actually landed: if the write it undoes failed, there is nothing to undo.
  /** @param {any} p @param {PlsUndo | null} [cause] */
  async function remove(p, cause = null) {
    // Reached only from a Save sheet (pick() and undo()), which has both writes.
    const write = onRemove;
    if (!write) throw new Error('[pls] remove() in a sheet with no onRemove');
    hideReview();
    disarm();
    input.focus();
    const { id, title } = p;
    const op = {};
    newest.set(id, op);
    state.set(id, 'removing');
    /** @type {PlsUndo | null} */
    const entry = cause ? null : { kind: 'remove', id };
    if (entry) undoStack.push(entry);
    paintUndo();
    setStatus(`Removed from “${title}”.`);
    render();
    focusRow(id);
    try {
      const skipped = await enqueue(id, async () => {
        try {
          if (cause?.wrote === false) return true;
          await write(byId(id) ?? p);
          if (entry) entry.wrote = true;
          return false;
        } catch (e) {
          if (entry) entry.wrote = false;
          throw e;
        }
      });
      if (!skipped) know(p, false);
      if (newest.get(id) !== op || dead) return;
      if (skipped) state.delete(id); else state.set(id, 'removed');
      render();
    } catch (e) {
      console.warn('[pls] remove failed', id, e);
      drop(entry);
      const base = `Couldn’t remove from “${title}”.`;
      if (newest.get(id) !== op) return;
      if (dead) { lateFailure(base, e, () => write(byId(id) ?? p), `Removed from “${title}”.`); return; }
      state.set(id, 'remove-error');
      setStatus(`${base}${why(e)} Select it again to retry.`);
      render();
    }
  }

  /** @param {any} p @param {PlsUndo | null} [cause] */
  async function add(p, cause = null) {
    // Reached only from a Save sheet (pick() and undo()), which has both writes.
    const write = onPick;
    if (!write) throw new Error('[pls] add() in a sheet with no onPick');
    hideReview();
    cancelRemoval(false);
    const { id, title } = p;
    const op = {};
    newest.set(id, op);
    state.set(id, 'adding');
    /** @type {PlsUndo | null} */
    const entry = cause ? null : { kind: 'add', id };
    if (entry) undoStack.push(entry);
    paintUndo();
    setStatus(`Saved to “${title}”${cause ? ' again' : ''}.`);
    render();
    focusRow(id);
    try {
      const r = await enqueue(id, async () => {
        try {
          // Undoing a removal that never landed: the video is still there.
          const res = cause?.wrote === false ? { already: true } : await write(byId(id) ?? p);
          if (entry) entry.wrote = !res?.already;
          return res;
        } catch (e) {
          if (entry) entry.wrote = false;
          throw e;
        }
      });
      know(p, true);
      // The caller found the video already there (its membership answer landed
      // after the sheet drew the row): nothing was written, so nothing to undo.
      if (r?.already) drop(entry);
      // Undo restorations, already-present videos and saves already undone
      // are not new successes. Count confirmed writes even if the sheet closed.
      if (!r?.already && entry && undoStack.includes(entry)) onSaved?.();
      if (newest.get(id) !== op || dead) return;
      if (r?.already) {
        state.delete(id);
        setStatus(`Already in “${title}”.`);
      } else {
        state.set(id, 'added');
      }
      render();
    } catch (e) {
      console.warn('[pls] add failed', id, e);
      drop(entry);
      const base = `Couldn’t save to “${title}”.`;
      if (newest.get(id) !== op) return;
      if (dead) { lateFailure(base, e, () => write(byId(id) ?? p), `Saved to “${title}”.`); return; }
      state.set(id, 'error');
      setStatus(`${base}${why(e)} Select it again to retry.`);
      render();
    }
  }

  async function pick(p) {
    // A background refresh may have replaced the pressed row's model object.
    p = byId(p.id);
    if (!p || p.draft) return;
    if (finding) { onOpen?.(p, false); return; }
    if (!canPick(p)) return;
    const cur = state.get(p.id);
    if (p.member === true) {
      if (cur === 'remove-error') remove(p);
      else armRemoval(p);
      return;
    }
    await add(p);
  }

  list.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button > 1 || !/** @type {Element} */ (e.target).closest('.row')) return;
    clearTimeout(releaseTimer);
    pressedPointer = e.pointerId;
  });
  function releaseRows(e) {
    if (e.pointerId !== pressedPointer) return;
    // pointerup precedes click; also flush when released outside or cancelled.
    releaseTimer = setTimeout(() => {
      pressedPointer = null;
      if (renderPending) { renderPending = false; render(); }
    }, 0);
  }
  window.addEventListener('pointerup', releaseRows, { capture: true, signal: life.signal });
  window.addEventListener('pointercancel', releaseRows, { capture: true, signal: life.signal });
  // A press that opens the context menu (Ctrl+click on a Mac is a primary-button
  // press) may never report its release. The menu opening is the end of it.
  list.addEventListener('contextmenu', () => {
    if (pressedPointer !== null) releaseRows({ pointerId: pressedPointer });
  });

  input.addEventListener('input', () => { cancelRemoval(false); steered = false; render(); });
  list.addEventListener('pointermove', () => list.classList.remove('kb'), { passive: true });

  // ── One listener for every row ────────────────────────────────────────────
  // Which playlist an event is for is read off the list as it stands when the
  // event arrives: nodes[i] is the row of shown[i]. -1 when it is not on a row.
  /** @param {Event} e */
  const rowAt = (e) => nodes.indexOf(/** @type {any} */ (/** @type {Element} */ (e.target).closest('.row')));
  list.addEventListener('click', (e) => {
    const i = rowAt(e);
    if (i < 0) return;
    const p = shown[i];
    // A playlist still being created has no YouTube id to open yet.
    if ((e.metaKey || e.ctrlKey) && onOpen) { if (!p.draft) onOpen(p, true); return; }
    active = i; steered = true; paint(false); pick(p);
  });
  // Middle-click opens, as it does on any link.
  if (onOpen) {
    list.addEventListener('auxclick', (e) => {
      const i = rowAt(e);
      if (i < 0 || e.button !== 1) return;
      e.preventDefault();
      if (!shown[i].draft) onOpen(shown[i], true);
    });
  }
  // The field owns focus; the rows are its options. A press on a row therefore
  // leaves focus in the field instead of taking it (the default action of
  // mousedown is to focus what was pressed). A row is a node the list may move
  // or drop, and focus resting on one would go with it, out of the sheet, and
  // the keyboard with it. Cancelling the default also stops the middle button's
  // autoscroll. Only rows: a press on the list's own scrollbar must keep its
  // default.
  list.addEventListener('mousedown', (e) => {
    if (!/** @type {Element} */ (e.target).closest('.row')) return;
    e.preventDefault();
    input.focus();
  });

  // ── The wheel is ours too ─────────────────────────────────────────────────
  // YouTube's own Save popup stays open under the sheet, and it is a
  // tp-yt-iron-dropdown with scroll-action="lock". While it is open, a
  // capture-phase wheel listener on `document` cancels every wheel event that
  // did not start inside that dropdown. Ours never do, so the list would not
  // scroll by wheel or trackpad at all, only by dragging the scrollbar
  // (measured 2026-11-16: preventDefault from _scrollInteractionHandler in
  // tp_yt_iron_scroll_manager).
  //
  // Nothing inside the tree can get ahead of a capture listener on `document`,
  // but `window` is one step earlier. Stopping the event there keeps it from
  // YouTube's lock; the scroll itself is the default action and still happens.
  // Only a wheel over the list is taken. Out here the event is retargeted to
  // the host, so the list is found by its box. A wheel anywhere else, the
  // backdrop included, goes to YouTube exactly as before.
  //
  // The event never reaches the list now, so this is also where scrolling by
  // hand counts as steering: a list refresh must not yank it to the top.
  /** @param {WheelEvent} e */
  function ownWheel(e) {
    if (e.target !== host) return;
    const r = list.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    e.stopPropagation();
    steered = true;
  }
  window.addEventListener('wheel', ownWheel, { capture: true, passive: true, signal: life.signal });
  closeBtn.addEventListener('click', () => dlg.close());
  sortBtn.addEventListener('click', () => setSort(sortIdx + 1));
  cancelRemoveBtn.addEventListener('click', () => cancelRemoval());
  confirmRemoveBtn.addEventListener('click', () => { if (armedRemove) remove(armedRemove); });
  undoBtn.addEventListener('click', undo);
  // Scrolling reaches every match: the next page is built before the end arrives.
  list.addEventListener('scroll', () => {
    if (nodes.length < shown.length &&
        list.scrollTop + list.clientHeight > list.scrollHeight - PLS_GROW_MARGIN) grow(nodes.length + PLS_PAGE);
  }, { passive: true });
  dlg.addEventListener('keydown', (e) => {
    // The new-playlist form keeps its own keys: typing, the field's undo, the
    // select's arrows, Enter on its buttons. Enter in the title creates. Escape
    // is the one key it hands on, to the peel-one-layer rule below.
    if (composer?.contains(/** @type {Node} */ (e.target)) && e.key !== 'Escape') {
      if (e.key === 'Enter' && e.target === titleIn && !e.isComposing && e.keyCode !== 229 &&
          !e.altKey && !e.ctrlKey && !e.metaKey) {
        submitCompose();
        e.preventDefault();
      }
      return;
    }
    // Ctrl/⌘+Enter opens the cursor's playlist, as Ctrl/⌘-click does. Only from
    // the query field: on a focused button, Enter is that button's activation.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'Enter' && e.target === input) {
      if (shown[active] && !shown[active].draft && onOpen && !e.isComposing) { onOpen(shown[active], true); e.preventDefault(); }
      return;
    }
    // Ctrl/⌘+Z undoes the last save or removal — but only while the query is
    // empty. With text in the field it is the field's own undo, and taking that
    // away to reverse a write would be the more surprising of the two.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z' &&
        !input.value && undoStack.length) {
      undo();
      e.preventDefault();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // An IME owns the arrows and Enter while a candidate window is open: those
    // keys are picking a character, not a playlist. Acting on them would both
    // break composition for every CJK user and commit an unintended write.
    // keyCode 229 is the pre-`isComposing` spelling, kept for engines that still
    // report it that way.
    if (e.isComposing || e.keyCode === 229) return;
    // Close on Escape OURSELVES rather than leaning on the UA's close watcher.
    // Stopping key events at the host (see above) also stops them reaching the
    // window, which is where that watcher lives — so the containment fix silently
    // broke Escape. Owning the key is the right answer anyway: the sheet's
    // dismissal should not depend on a platform behaviour we are deliberately
    // cutting off. destroy() is idempotent, so a UA close on top of ours is fine.
    if (e.key === 'Escape') {
      if (armedRemove) cancelRemoval();
      else if (composer && !composer.hidden) { closeCompose(); input.focus(); }
      else dlg.close();
      e.preventDefault();
      return;
    }
    // A palette's field must never be out of reach. If focus has wandered to one
    // of the header buttons, a typed character belongs in the query, not
    // on the floor — otherwise adding a focusable control would have quietly put
    // a "click back into the box first" step in front of the common path. Space
    // is left alone: it is how a focused button is activated.
    if (e.target !== input && e.key.length === 1 && e.key !== ' ') {
      cancelRemoval(false);
      input.focus();
      input.value += e.key;
      render();
      e.preventDefault();
      return;
    }
    // The list keys below belong to the list. While a button owns focus, Enter
    // and Space are its activation and the arrows are its own business — running
    // both would have made Enter on the close button save a playlist instead of
    // closing, because preventDefault here suppresses the button's click.
    // `contains` / `closest`, not `===`: the chips hold an icon and a label, and a
    // key event retargeted from either of them is still the button's.
    // The sort button is the one exception that wants arrows: they cycle it.
    if (sortBtn.contains(/** @type {Node} */ (e.target))) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') setSort(sortIdx + 1);
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') setSort(sortIdx - 1);
      else return;
      e.preventDefault();
      return;
    }
    // Every other button keeps its own keys. (The rows are buttons too, but a
    // press never gives one focus and they are out of the tab order.) The field,
    // the list and the dialog fall through.
    if (/** @type {Element} */ (e.target)?.closest?.('button')) return;
    // Home/End belong to the text caret while focus is in the query field —
    // the ARIA combobox pattern reserves them for exactly that — and Shift+
    // anything is a selection gesture, not navigation.
    if (e.shiftKey) return;
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'PageDown') move(8);
    else if (e.key === 'PageUp') move(-8);
    else if (e.key === 'Enter') {
      if (shown[active]) {
        // Enter is the user placing the cursor, as a click is: a refresh landing
        // after it must not re-rest the cursor on the next playlist, where a
        // second Enter (or the key repeating) would save to that one too.
        steered = true;
        pick(shown[active]);
      } else if (phase === 'ready' && !shown.length) {
        // Only a library that has arrived can be said to hold no match. While
        // it is loading, or after it failed, an empty list is not that claim.
        const raw = input.value.trim();
        if (raw) openCompose(raw);
      }
    }
    else return;
    e.preventDefault();
  });
  // Outside-click dismissal: a modal dialog reports backdrop clicks as its own,
  // so compare against its box rather than trusting the target alone. The press
  // and the release must both be outside. A click whose press and release land
  // on different elements is reported on their common ancestor, which for a
  // press in the field (or on a row) released past the sheet's edge is this
  // dialog, at the release point: a drag-select that overshoots would close the
  // sheet and take the query with it.
  /** @param {MouseEvent} e */
  const outside = (e) => {
    if (e.target !== dlg) return false;
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dlg.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
  dlg.addEventListener('click', (e) => { if (pressedOutside && outside(e)) dlg.close(); });
  // A double-click is one decision. Its first click can move things: a saved
  // row leaves for the member group and another slides under the pointer, a
  // create clears the query and rows fill the space, Undo appears where Remove
  // was. The second click then counts only on the control the first one hit;
  // on anything else it would be a write nobody chose. (`detail` is the click
  // count; a keyboard activation has 0.) This also covers "New playlist": its
  // second click lands on the form that replaced it, and is dropped.
  /** @type {Element | null} */
  let clicked = null;
  dlg.addEventListener('click', (e) => {
    const target = /** @type {Element} */ (e.target);
    const hit = target.closest('button') ?? target;
    if (e.detail > 1 && hit !== clicked) { e.stopPropagation(); return; }
    clicked = hit;
  }, true);
  dlg.addEventListener('close', destroy);

  render();
  dlg.showModal();
  input.focus();

  return {
    get canOfferReview() { return canOfferReview(); },
    /** @param {() => void} onReview */
    offerReview: (onReview) => {
      if (!canOfferReview()) return;
      reviewOffered = true;
      rateBtn.onclick = () => { hideReview(); onReview(); };
      reviewPrompt.hidden = false;
      // No focus movement, modal, timer, or unsolicited store tab.
    },
    setTitle: (t) => { if (!dead) setTitle(t); },
    // The caller's status is the resting truth — the line a transient save
    // failure temporarily overwrites, and the one a successful retry restores.
    setStatus: (t) => {
      if (dead) return;
      const was = restingStatus;
      restingStatus = t == null ? '' : String(t);
      if (restingStatus) hideReview();
      // A removal waiting on its answer keeps its question (cancelRemoval puts
      // the resting line back). And clearing the resting line clears the footer
      // only if that is what the footer still says: "Couldn’t save to …" is not
      // the caller's to erase.
      if (armedRemove || (!restingStatus && status.textContent !== was)) return;
      setStatus(restingStatus);
    },
    // May be called more than once: a cached list first, then the fresh one. A later
    // call must not undo what the user did in between — a write this session made
    // outranks a list fetched before it landed — and it keeps the cursor on the
    // same playlist once the user has steered; until then the cursor re-rests on
    // the first add target of the new list (membership may have just arrived).
    setData: (rows) => {
      if (dead) return;
      // A finder has no video, so "already in" means nothing there.
      if (finding) rows = rows.map(({ member, ...p }) => p);
      // Rows are kept by playlist id, so an id is in the list once.
      /** @type {Set<string>} */
      const got = new Set();
      rows = rows.filter((r) => !got.has(r.id) && got.add(r.id));
      // Playlists made here stay put, even in a list fetched before they existed.
      rows = [...made.filter((m) => !got.has(m.id)), ...rows];
      for (const p of rows) {
        const st = state.get(p.id);
        if (st === 'added' || st === 'removing' || st === 'remove-error') p.member = true;
        else if (st === 'removed' || st === 'adding' || st === 'error') p.member = false;
      }
      if (armedRemove) {
        const again = rows.find((x) => x.id === armedRemove.id);
        if (again) armedRemove = again; else cancelRemoval(false);
      }
      // Undo reverses writes to playlists that are in the list. An entry whose
      // playlist this list no longer has would sit on top of the ones that can
      // still be undone and hide them.
      const have = new Set(rows.map((r) => r.id));
      for (let i = undoStack.length - 1; i >= 0; i--) if (!have.has(undoStack[i].id)) undoStack.splice(i, 1);
      data = rows;
      if (!steered) rest = true;
      phase = 'ready';
      clearTimeout(patienceTimer);
      setPlaceholder();
      render();
      paintUndo();
    },
    // Late membership, e.g. from the >200 tail walk. Only ever upgrades what the
    // sheet shows: a row the user has acted on this session keeps its own state,
    // and `undefined` is never written (that would erase an answer we had).
    setMember: (id, member) => {
      if (dead || typeof member !== 'boolean') return;
      const p = data.find((x) => x.id === id);
      if (!p || state.has(p.id) || p.member === member) return;
      p.member = member;
      // `false` over `undefined` draws the same row (see STATE), and a render
      // that arrives at the same rows writes nothing to them (see draw).
      render();
    },
    // The library could not be fetched and there is no earlier copy to show.
    // Not setData([]): an empty library is a different fact, and the sheet
    // offers to create a first playlist in it.
    /** @param {string} why */
    setFailed: (why) => {
      if (dead) return;
      // Nothing was fetched, but a playlist made in this sheet exists all the same.
      data = [...made];
      failure = why == null ? '' : String(why).trim();
      phase = 'failed';
      clearTimeout(patienceTimer);
      setPlaceholder();
      render();
      paintUndo();
    },
    destroy,
    get dead() { return dead; },
  };
}
