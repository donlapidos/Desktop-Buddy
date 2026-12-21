import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { createDrafts } from "../src/voice-drafts.js";

// A spoken question's closing pause: what was said is transcribed as a draft while Buddy waits, used if nothing more
// was said, and a whole "where is X?" ends the pause early. Nothing here opens a microphone or runs a recognizer:
// the voice page runs against a stand-in microphone and clock, and transcription is a stand-in.

const tick = () => new Promise((r) => setImmediate(r));

// --- The main side (voice-drafts.js) ---

function drafting(texts = /** @type {Record<string, string>} */ ({})) {
  /** @type {{ pcm: any, draft: boolean }[]} */
  const heard = [];
  /** @type {any[]} */
  const sent = [];
  const d = createDrafts({
    hear: async (pcm, draft = false) => (heard.push({ pcm, draft }), { text: texts[pcm] ?? "", heardMs: 200 }),
    send: (m) => sent.push(m),
  });
  return { d, heard, sent };
}

test("a draft that holds all that was said is the answer's words: no second transcription", async () => {
  const { d, heard } = drafting({ a: "How do I sort by date?" });
  d.offer({ take: 1, mark: 1, pcm: "a" });
  const words = await d.words({ take: 1, pcm: "a+silence", draft: 1 });
  assert.equal(words.text, "How do I sort by date?");
  assert.equal(words.draft, true);
  assert.deepEqual(heard.map((h) => h.pcm), ["a"]);
});

test("without the voice page's say-so, or for another take or an older draft, the audio is transcribed again", async () => {
  for (const [offer, finished] of [
    [{ take: 1, mark: 1 }, { take: 1, draft: 0 }], // more was said after the draft
    [{ take: 1, mark: 1 }, { take: 2, draft: 1 }], // another question
    [{ take: 1, mark: 1 }, { take: 1, draft: 2 }], // not the latest draft
  ]) {
    const { d, heard } = drafting({ a: "Where is Sort", b: "Where is Sort and how do I use it" });
    d.offer({ ...offer, pcm: "a" });
    const words = await d.words({ ...finished, pcm: "b" });
    assert.equal(words.text, "Where is Sort and how do I use it", JSON.stringify(finished));
    assert.deepEqual(heard.map((h) => h.pcm), ["a", "b"]);
  }
});

test("a draft is used once, and reset forgets it", async () => {
  const { d, heard } = drafting({ a: "Where is Sort", b: "fresh" });
  d.offer({ take: 1, mark: 1, pcm: "a" });
  await d.words({ take: 1, pcm: "a", draft: 1 });
  assert.equal((await d.words({ take: 1, pcm: "b", draft: 1 })).text, "fresh");
  d.offer({ take: 2, mark: 1, pcm: "a" });
  d.reset();
  assert.equal((await d.words({ take: 2, pcm: "b", draft: 1 })).text, "fresh");
  assert.equal(heard.length, 4);
});

test("a whole 'where is X?' draft ends the pause early; anything else waits it out", async () => {
  const { d, sent } = drafting({ a: "Where is the Sort button?", b: "How do I sort by date", c: "Where is" });
  d.offer({ take: 3, mark: 1, pcm: "b" });
  d.offer({ take: 3, mark: 2, pcm: "c" });
  await tick();
  assert.deepEqual(sent, []);
  d.offer({ take: 3, mark: 1, pcm: "a" });
  await tick();
  assert.deepEqual(sent, [{ cmd: "end-draft", take: 3, mark: 1 }]);
});

test("an older draft that finishes after a newer one was offered doesn't end the pause", async () => {
  /** @type {any[]} */
  const sent = [];
  /** @type {((v: any) => void)[]} */
  const waiting = [];
  const d = createDrafts({ hear: () => new Promise((r) => waiting.push(r)), send: (m) => sent.push(m) });
  d.offer({ take: 1, mark: 1, pcm: /** @type {any} */ ("a") });
  d.offer({ take: 1, mark: 2, pcm: /** @type {any} */ ("b") });
  waiting[0]({ text: "Where is Sort" });
  await tick();
  assert.deepEqual(sent, []);
});

// --- The voice page (src/ui/voice.js), run against a stand-in microphone and clock ---

const RATE = 16000;
const FRAME = 800; // 50 ms at 16 kHz

function voicePage() {
  const clock = { now: 0 };
  /** @type {any[]} */
  const drafts = [];
  /** @type {any[]} */
  const heard = [];
  /** @type {any} */
  let onVoice = null;
  /** @type {any} */
  let node = null;
  const context = vm.createContext({
    console,
    performance: { now: () => clock.now },
    navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
    AudioContext: class { sampleRate = RATE; state = "running"; audioWorklet = { addModule: async () => {} };
      createMediaStreamSource() { return { connect() {} }; } async close() { this.state = "closed"; } },
    AudioWorkletNode: class { constructor() { node = this; } port = { onmessage: /** @type {any} */ (null) }; },
    window: { buddy: {
      onVoice: (/** @type {any} */ cb) => { onVoice = cb; },
      voiceState() {}, voiceLevel() {}, voiceSegment() {},
      voiceDraft: (/** @type {any} */ d) => drafts.push(d),
      voiceHeard: (/** @type {any} */ h) => heard.push(h),
    } },
  });
  vm.runInContext(readFileSync(new URL("../src/ui/voice.js", import.meta.url), "utf8"), context);
  // `dips`: speech, which drops to the room's level between words (one frame in five here); the page reads the room from those drops.
  const frames = (/** @type {number} */ n, /** @type {number} */ level, /** @type {number | false} */ dips = false) => {
    for (let i = 0; i < n; i++) {
      clock.now += 50;
      node.port.onmessage({ data: new Float32Array(FRAME).fill(dips !== false && i % 5 === 2 ? dips : level) });
    }
  };
  return {
    drafts, heard,
    async listen(/** @type {any} */ o = {}) { onVoice({ cmd: "listen", take: 1, ...o }); await tick(); await tick(); frames(4, 0.001); },
    say: (/** @type {number} */ ms, room = 0.003) => frames(ms / 50, 0.2, room),
    quiet: (/** @type {number} */ ms) => frames(ms / 50, 0.001),
    noise: (/** @type {number} */ ms, /** @type {number} */ level) => frames(ms / 50, level),
    cmd: (/** @type {any} */ c) => onVoice(c),
  };
}

test("the page sends a draft 300 ms into the pause, and the finished question says it holds everything", async () => {
  const p = voicePage();
  await p.listen();
  p.say(1000);
  p.quiet(250);
  assert.equal(p.drafts.length, 0);
  p.quiet(100);
  assert.deepEqual(p.drafts.map((d) => [d.take, d.mark]), [[1, 1]]);
  p.quiet(300);
  assert.equal(p.heard.length, 0, "still listening 650 ms into the pause");
  p.quiet(100);
  assert.equal(p.heard.length, 1, "a 700 ms pause ends the question");
  assert.equal(p.heard[0].draft, 1);
});

test("noise that rises after the mic opens is learned as the room, not heard as more speech", async () => {
  // The mic opens in a quiet room (listen), then a fan or the mic's own gain lifts the noise well over the old floor.
  const p = voicePage();
  await p.listen();
  p.say(1500);
  p.noise(3000, 0.03);
  assert.equal(p.heard.length, 1, "the question ended within the noise, not at the 30-second limit");
  const steady = voicePage();
  await steady.listen();
  steady.noise(1000, 0.03);
  steady.say(4000, 0.03);
  assert.equal(steady.heard.length, 0, "speech over steady noise is still speech, however long");
  steady.noise(800, 0.03);
  assert.equal(steady.heard.length, 1);
});

test("speech after a draft makes it out of date: a new one is taken, and after two none", async () => {
  const p = voicePage();
  await p.listen();
  p.say(500); p.quiet(400); p.say(500); p.quiet(400);
  assert.deepEqual(p.drafts.map((d) => d.mark), [1, 2]);
  p.say(500); p.quiet(1100);
  assert.equal(p.drafts.length, 2, "two at most");
  assert.equal(p.heard[0].draft, undefined, "the last words are in no draft");
});

test("end-draft ends the pause at once, but not after more speech, for another take, or with the key held", async () => {
  const early = voicePage();
  await early.listen();
  early.say(800); early.quiet(350);
  early.cmd({ cmd: "end-draft", take: 1, mark: 1 });
  assert.equal(early.heard.length, 1);
  assert.equal(early.heard[0].draft, 1);

  const spokeAgain = voicePage();
  await spokeAgain.listen();
  spokeAgain.say(800); spokeAgain.quiet(350); spokeAgain.say(100);
  spokeAgain.cmd({ cmd: "end-draft", take: 1, mark: 1 });
  spokeAgain.cmd({ cmd: "end-draft", take: 2, mark: 1 });
  assert.equal(spokeAgain.heard.length, 0);

  const otherTake = voicePage();
  await otherTake.listen();
  otherTake.say(800); otherTake.quiet(350);
  otherTake.cmd({ cmd: "end-draft", take: 2, mark: 1 });
  assert.equal(otherTake.heard.length, 0, "another take's end-draft");

  // The key is found to be held after the draft was taken: letting go ends it, not the draft.
  const heldLate = voicePage();
  await heldLate.listen();
  heldLate.say(800); heldLate.quiet(350);
  heldLate.cmd({ cmd: "hold" });
  heldLate.cmd({ cmd: "end-draft", take: 1, mark: 1 });
  assert.equal(heldLate.heard.length, 0, "held after the draft");

  const held = voicePage();
  await held.listen({ held: true });
  held.say(800); held.quiet(1500);
  held.cmd({ cmd: "end-draft", take: 1, mark: 1 });
  assert.equal(held.drafts.length, 0, "no drafts while the key is held");
  assert.equal(held.heard.length, 0);
});

test("a long question gets no draft; dictation gets none", async () => {
  const long = voicePage();
  await long.listen();
  long.say(9000); long.quiet(1100);
  assert.equal(long.drafts.length, 0);
  assert.equal(long.heard.length, 1);

  const dictation = voicePage();
  await dictation.listen({ continuous: true });
  dictation.say(800); dictation.quiet(1100);
  assert.equal(dictation.drafts.length, 0);
});
