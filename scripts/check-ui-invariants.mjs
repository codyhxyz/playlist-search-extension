#!/usr/bin/env node
// Static proof that the UI still has the structure its bugs cannot grow in.
//
// Not a test: nothing is run, rendered or simulated. Each rule below reads the
// real source and checks a property of its text. A rule is here only because
// the condition it forbids has already shipped a bug (CHANGELOG.md), and only
// because the check is exact: it cannot fail on code that keeps the rule.
//
//   node scripts/check-ui-invariants.mjs      exits 1 and says which rule broke
//
// When a rule fails, the fix is to keep the rule, not to loosen the check. If
// the rule itself is wrong for a change you are making, change the rule here,
// in the same commit, and say why in its comment.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const SHEET = 'lib/sheet.js';
// Everything we author that reaches a page. content.bundle.js is built from these.
const AUTHORED = ['content.js', 'intent-hook.js', 'welcome.js', 'lib/sheet.js', 'lib/innertube.js'];

/** Source lines, 1-based, with whole-line comments blanked so prose cannot trip a rule. */
function lines(file) {
  let inBlock = false;
  return readFileSync(join(SRC, file), 'utf8').split('\n').map((text, i) => {
    const t = text.trim();
    let code = text;
    if (inBlock) { code = ''; if (t.includes('*/')) inBlock = false; }
    else if (t.startsWith('//')) code = '';
    else if (t.startsWith('/*')) { code = ''; if (!t.includes('*/')) inBlock = true; }
    return { n: i + 1, text, code };
  });
}

/** The lines of `  function name(...) { ... }`: a two-space-indented function inside createSheet. */
function body(src, name) {
  const a = src.findIndex((l) => l.code.startsWith(`  function ${name}(`));
  if (a < 0) return null;
  const b = src.findIndex((l, i) => i > a && l.text === '  }');
  return b < 0 ? null : src.slice(a, b + 1);
}

const failures = [];
/** @param {string} rule @param {string} why @param {Array<{n: number, text: string}>} at @param {string} file */
function fail(rule, why, at, file) {
  failures.push(`✗ ${rule}\n  ${why}\n` + at.map((l) => `    src/${file}:${l.n}  ${l.text.trim()}`).join('\n'));
}

const sheet = lines(SHEET);
const hits = (src, re) => src.filter((l) => re.test(l.code));

// ── 1. A row's node lives exactly as long as its playlist is listed ──────────
// The condition this removes: rebuilding rows on every render. That shipped a
// lost click (2.0.7), a strobing hover and cursor (2.0.13) and the flicker on
// open (2.0.15), and grew a compensation for each thing a rebuilt node forgets.
{
  const made = hits(sheet, /plsEl\('button', 'row'\)|createElement\('button'\)/);
  const inRowFor = body(sheet, 'rowFor') ?? [];
  if (made.length !== 1 || !inRowFor.includes(made[0])) {
    fail('one place makes a row', 'A row node is created in rowFor() and nowhere else.', made, SHEET);
  }
  const calls = hits(sheet, /\browFor\(/);
  const inLay = body(sheet, 'lay') ?? [];
  const callers = calls.filter((l) => !l.code.startsWith('  function rowFor('));
  if (callers.length !== 1 || !inLay.includes(callers[0]) || !/\?\?\s*rowFor\(\)/.test(callers[0].code)) {
    fail('a row is made only on a keyed miss',
      'rowFor() has one caller: lay(), as `drawn.get(id) ?? rowFor()`. A second caller is a second way to rebuild a row.',
      callers, SHEET);
  }
  const inPlace = body(sheet, 'place') ?? [];
  const writes = hits(sheet, /\blist\.(append|prepend|replaceChildren|insertBefore|removeChild|replaceChild|before|after|remove|replaceWith|insertAdjacent\w*)\(/)
    .filter((l) => !inPlace.includes(l));
  if (!inPlace.length || writes.length) {
    fail('one place changes the list', 'The list\'s children are added, moved and removed in place() only.', writes, SHEET);
  }
  const wired = inRowFor.filter((l) => /addEventListener|\.on[a-z]+\s*=/.test(l.code));
  if (wired.length) {
    fail('rows carry no listeners',
      'A row holds no handler, so it can hold no stale playlist or index. The list has one delegated listener per event.',
      wired, SHEET);
  }
}

// ── 2. The list's height belongs to the layout ───────────────────────────────
// The condition this removes: a pixel height written from script and eased by
// CSS, lagging whatever changed the room. It shipped a footer covering the saved
// row and a jumping field (<= 2.0.9), and made "New playlist" leap and slide back.
{
  const set = hits(sheet, /\blist\.style\.(height|maxHeight|minHeight)\b|\blist\.style\.setProperty\(\s*'(height|max-height|min-height)'/);
  if (set.length) fail('script does not size the list', 'No inline height on the list: flex layout sizes it, render() only eases between two heights.', set, SHEET);
}

// ── 3. Whatever the sheet registers outside its own tree dies with it ────────
// The condition this removes: teardown paired by hand, one removeEventListener
// per addEventListener, where forgetting one leaks a listener into YouTube's page.
{
  const outside = hits(sheet, /\b(window|document)\.addEventListener\(/).filter((l) => !/\bsignal\b/.test(l.code));
  if (outside.length) fail('outside listeners take the sheet\'s signal', 'window/document listeners pass `signal: life.signal`; destroy() aborts it.', outside, SHEET);
  const byHand = hits(sheet, /\.removeEventListener\(/);
  if (byHand.length) fail('no teardown by hand', 'Listeners end with the AbortController, not with removeEventListener.', byHand, SHEET);
}

// ── 4. Nodes only ────────────────────────────────────────────────────────────
// YouTube enforces require-trusted-types-for 'script'. A string-to-HTML sink is
// a page that throws, so there are none: createElement / textContent / append.
// (Writes only. Reading markup is not a sink.)
for (const file of AUTHORED) {
  const sinks = hits(lines(file), /\.(innerHTML|outerHTML)\s*\+?=(?!=)|\.insertAdjacentHTML\(|\.createContextualFragment\(|document\.write(ln)?\(|\.parseFromString\(/);
  if (sinks.length) fail('no HTML-string sinks', 'Build nodes; never parse a string into them.', sinks, file);
}

if (failures.length) {
  console.error(failures.join('\n\n'));
  console.error(`\n[ui-invariants] ${failures.length} rule(s) broken. See the comment above each rule in scripts/check-ui-invariants.mjs.`);
  process.exit(1);
}
console.log('[ui-invariants] ok: rows reused, list sized by layout, outside listeners signalled, nodes only');
