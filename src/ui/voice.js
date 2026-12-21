// The voice page (voice.html), hidden. A classic script, not a module. Type-checked with the rest of Buddy
// (tsconfig.json).
// Buddy's ears and mouth: a hidden page that owns the microphone while Buddy listens and plays what it says.
// The microphone is open only between "listen" and the end of what the user says, never while Buddy speaks.
const RATE = 16000; // the speech recognizer's rate
const FRAME_MS = 50;
const END_SILENCE_MS = 700; // a pause this long after speech ends the request
const NO_SPEECH_MS = 7000;
const MAX_MS = 30000;
const PRE_ROLL_MS = 300;
const FLOOR_FRAMES = 40; // two seconds of frames: the window the room noise is read from
// Dictation that keeps going: each pause sends what was said so far to be typed, and the mic stays open until the
// key is pressed again, a minute passes with nothing said, or ten minutes in all. A run of speech with no pause is
// cut at 25 s so no piece is too long to transcribe well.
const CONTINUOUS_IDLE_MS = 60_000;
const CONTINUOUS_MAX_MS = 10 * 60_000;
const SEGMENT_MAX_MS = 25_000;
// While Buddy waits out the pause, what was said so far is transcribed as a draft: if nothing more is said, the
// answer uses it instead of transcribing again, and a whole "where is X?" can end the pause early (voice-drafts.js).
// Only for a question that ends at a pause (not a held key or dictation), at most twice, and only short ones.
const DRAFT_AFTER_MS = 300;
const DRAFT_MAX = 2;
const DRAFT_SPEECH_MAX_MS = 8000;

let take = null; // the request being recorded

// Mic samples arrive at the device rate; the recognizer wants 16 kHz mono. Average each output sample's span.
function downsample(chunks, from) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const input = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { input.set(c, o); o += c.length; }
  if (from === RATE) return input;
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(total / ratio));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * ratio), b = Math.min(total, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = a; j < b; j++) s += input[j];
    out[i] = s / Math.max(1, b - a);
  }
  return out;
}

// `held`: the user is holding the Talk key, so a pause doesn't end the request; letting go does ("finish").
// `n` is the take's number from Buddy (sound.js), sent back with everything heard, so a cancelled take's late answer
// can't count for the next one.
async function listen({ continuous = false, held = false, take: n = 0 } = {}) {
  if (take) return;
  const t = { n, chunks: [], frame: [], frameLen: 0, speech: false, lastVoice: 0, started: performance.now(), opened: performance.now(), segmentStart: 0, segments: 0, continuous, held, floor: 0, recent: [], loud: 0,
    drafts: 0, draftVoice: -1 };
  take = t;
  try {
    t.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    take = null;
    return window.buddy.voiceHeard({ error: err.name === "NotAllowedError" ? "mic-blocked" : "no-mic", take: n });
  }
  if (take !== t) return t.stream.getTracks().forEach((x) => x.stop());
  t.ctx = new AudioContext();
  try {
    await t.ctx.audioWorklet.addModule("voice-capture.js");
  } catch {
    // The microphone opened but its samples can't be read: end the take, rather than leave it open and Buddy waiting.
    if (take === t) take = null;
    close(t);
    return window.buddy.voiceHeard({ error: "no-mic", take: n });
  }
  if (take !== t) return close(t);
  const src = t.ctx.createMediaStreamSource(t.stream);
  const node = new AudioWorkletNode(t.ctx, "capture");
  src.connect(node);
  const frameSize = Math.round((t.ctx.sampleRate * FRAME_MS) / 1000);
  window.buddy.voiceState("listening");
  node.port.onmessage = ({ data }) => {
    if (take !== t) return;
    t.chunks.push(data);
    for (const v of data) {
      t.frame.push(v * v);
      if (t.frame.length >= frameSize) onFrame(t, Math.sqrt(t.frame.reduce((a, b) => a + b, 0) / t.frame.length));
    }
  };
}

// Energy-based end-of-speech: the room's noise is the quietest moment of the last two seconds, anything well above
// it is speech, and a short quiet after speech ends the request. Speech always dips between words, so the floor
// stays low while someone talks; noise that rises (a fan, the mic's own gain climbing) becomes the floor within two
// seconds instead of passing for speech until the 30-second limit.
function onFrame(t, rms) {
  t.frame = [];
  const now = performance.now();
  t.recent.push(rms);
  if (t.recent.length > FLOOR_FRAMES) t.recent.shift();
  t.floor = Math.min(...t.recent);
  const threshold = Math.max(0.012, t.floor * 3);
  window.buddy.voiceLevel(Math.min(1, rms / 0.12));
  if (rms > threshold) {
    if (++t.loud >= 2 && !t.speech) {
      t.speech = true;
      t.segmentStart = now;
    }
    t.lastVoice = now;
  } else t.loud = 0;
  // Keep only a short pre-roll until speech starts.
  if (!t.speech) {
    const keep = Math.ceil((t.ctx.sampleRate * PRE_ROLL_MS) / 1000 / 1536) + 1;
    if (t.chunks.length > keep) t.chunks.splice(0, t.chunks.length - keep);
  }
  if (t.continuous) {
    if (t.speech && (now - t.lastVoice > END_SILENCE_MS || now - t.segmentStart > SEGMENT_MAX_MS)) segment(t, now);
    else if (!t.speech && now - t.started > CONTINUOUS_IDLE_MS) finish();
    else if (now - t.opened > CONTINUOUS_MAX_MS) finish();
    return;
  }
  if (t.held) {
    if (now - t.started > MAX_MS) finish();
    return;
  }
  if (t.speech && now - t.lastVoice > END_SILENCE_MS) finish();
  else if (t.speech && now - t.lastVoice >= DRAFT_AFTER_MS && t.draftVoice !== t.lastVoice && t.drafts < DRAFT_MAX
    && t.lastVoice - t.segmentStart <= DRAFT_SPEECH_MAX_MS) {
    // Marked with the moment of the last speech it holds: any speech after it makes the draft out of date.
    t.draftVoice = t.lastVoice;
    t.drafts++;
    window.buddy.voiceDraft({ pcm: downsample(t.chunks, t.ctx.sampleRate), take: t.n, mark: t.drafts });
  } else if (!t.speech && now - t.started > NO_SPEECH_MS) finish();
  else if (now - t.started > MAX_MS) finish();
}

// Sends what was said since the last pause and keeps listening.
function segment(t, now) {
  window.buddy.voiceSegment({ pcm: downsample(t.chunks, t.ctx.sampleRate), take: t.n });
  t.chunks = [];
  t.speech = false;
  t.loud = 0;
  t.started = now;
  t.segments++;
}

// Safe to call twice (a take finished while it was still starting is closed by both).
function close(t) {
  t.stream?.getTracks().forEach((x) => x.stop());
  if (t.ctx && t.ctx.state !== "closed") t.ctx.close().catch(() => {});
}

function finish() {
  const t = take;
  if (!t) return;
  take = null;
  close(t);
  if (!t.speech || !t.ctx) return window.buddy.voiceHeard(t.segments ? { done: true, take: t.n } : { error: "silence", take: t.n });
  // `draft`: nothing was said after the latest draft, so its words are all of it.
  const draft = t.drafts && t.draftVoice === t.lastVoice ? { draft: t.drafts } : {};
  window.buddy.voiceHeard({ pcm: downsample(t.chunks, t.ctx.sampleRate), take: t.n, ...draft });
}

// Buddy heard a whole request in the draft: end the pause now, unless more was said since or the key is held.
function endAtDraft({ take: n, mark }) {
  const t = take;
  if (t && t.n === n && !t.held && !t.continuous && t.drafts === mark && t.draftVoice === t.lastVoice) finish();
}

function cancel() {
  const t = take;
  take = null;
  if (t) close(t);
}

// Playback: one clip at a time; "hush" cuts it off.
let player = null;
let playing = null;
function play({ id, audio, rate }) {
  hush();
  player ??= new AudioContext();
  const buffer = player.createBuffer(1, audio.length, rate);
  buffer.copyToChannel(audio, 0);
  const src = player.createBufferSource();
  src.buffer = buffer;
  src.connect(player.destination);
  playing = src;
  src.onended = () => {
    if (playing === src) playing = null;
    window.buddy.voicePlayed(id);
  };
  src.start();
}
function hush() {
  const p = playing;
  playing = null;
  try { p?.stop(); } catch {}
}

window.buddy.onVoice(({ cmd, ...rest }) => {
  if (cmd === "listen") listen(rest);
  else if (cmd === "finish") finish();
  else if (cmd === "end-draft") endAtDraft(/** @type {{ take: number, mark: number }} */ (rest));
  else if (cmd === "hold" && take && !take.continuous) take.held = true;
  else if (cmd === "cancel") cancel();
  else if (cmd === "play") play(/** @type {{ id: any, audio: any, rate: any }} */ (rest));
  else if (cmd === "hush") hush();
});
