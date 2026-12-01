// The website's paste-a-link parser (docs/youtube-link.js), used by the
// homepage's phone layout and m.html. Inputs are what phones actually put on
// the clipboard or send through the share sheet.

import test from "node:test";
import assert from "node:assert/strict";

import { parseVideoId, watchUrl } from "../docs/youtube-link.js";

const ID = "dQw4w9WgXcQ";

test("accepts every YouTube link shape a phone hands out", () => {
  for (const link of [
    ID,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=AbCdEfGh12345678`,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}&pp=ygUJcmljayByb2xs`,
    `https://music.youtube.com/watch?v=${ID}&si=xyz`,
    `https://www.youtube.com/watch?app=desktop&v=${ID}&t=42s`,
    `https://youtube.com/shorts/${ID}?si=xyz`,
    `https://www.youtube.com/live/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `HTTPS://YOUTU.BE/${ID}`,
  ]) {
    assert.equal(parseVideoId(link), ID, link);
  }
});

test("tolerates what people type and what share sheets send", () => {
  for (const text of [
    `  https://youtu.be/${ID}\n`,
    `youtu.be/${ID}`,
    `youtube.com/watch?v=${ID}`,
    `www.youtube.com/shorts/${ID}`,
    `Never Gonna Give You Up https://youtu.be/${ID}?si=xyz`,
    `Watch this: (https://youtu.be/${ID}).`,
    `Check out this video\n\nhttps://www.youtube.com/watch?v=${ID}`,
  ]) {
    assert.equal(parseVideoId(text), ID, JSON.stringify(text));
  }
});

test("rejects links that are not a single YouTube video", () => {
  for (const text of [
    "",
    "   ",
    "hello world",
    "https://www.youtube.com/",
    "https://www.youtube.com/playlist?list=PL1234567890",
    "https://www.youtube.com/@channel",
    `https://vimeo.com/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`,
    `https://youtube.com.evil.example/watch?v=${ID}`,
    "https://youtu.be/tooshort",
    `https://www.youtube.com/watch?v=${ID}x`,
    `https://www.youtube.com/shorts/${ID}x`,
    null,
    undefined,
    42,
  ]) {
    assert.equal(parseVideoId(text), null, JSON.stringify(text));
  }
});

test("watchUrl points at the watch page, which the YouTube app opens", () => {
  assert.equal(watchUrl(ID), `https://www.youtube.com/watch?v=${ID}`);
});
