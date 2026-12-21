// Drafts of a spoken question, transcribed while Buddy waits out the pause at its end (the voice page sends one after
// 300 ms of quiet). If nothing more is said, the question's words are the draft's, with no second transcription. And
// when the draft is a whole "where is X?" (local-point.js), Buddy ends the pause there instead of waiting the full
// second: that question is answered on the PC, so the second is most of its wait. A draft that more speech made out of
// date is never used: the voice page says so (no `draft` on the finished take), and only the latest draft counts.

import { pointRequest } from "./local-point.js";

/**
 * @typedef {{ text?: string, lang?: string, heardMs?: number, error?: string }} Heard
 * @param {{ hear: (pcm: Float32Array, draft?: boolean) => Promise<Heard>, send: (msg: object) => void, trace?: (entry: object) => void,
 *   endsEarly?: (text: string) => boolean, now?: () => number }} o
 */
export function createDrafts({ hear, send, trace = () => {}, endsEarly = (text) => pointRequest(text).length > 0, now = Date.now }) {
  /** @type {{ take: number, mark: number, result: Promise<Heard> } | null} */
  let latest = null;
  return {
    /** A new question is being listened to: drafts of an earlier one don't count. */
    reset() {
      latest = null;
    },
    /** The voice page's draft `mark` of take `take`. @param {{ take: number, mark: number, pcm: Float32Array }} d */
    offer({ take, mark, pcm }) {
      const result = /** @type {Promise<Heard>} */ (hear(pcm, true).catch((err) => ({ error: String(err?.message ?? err) })));
      const draft = { take, mark, result };
      latest = draft;
      draft.result.then((r) => {
        if (latest !== draft) return;
        const early = !!r.text && endsEarly(r.text);
        trace({ kind: "voice-draft", mark, early });
        if (early) send({ cmd: "end-draft", take, mark });
      });
    },
    /**
     * The finished take's words: the draft's when the voice page says nothing was said after it, else transcribed now.
     * `heardMs` is how long this waited, the part of the transcription the user waited on.
     * @param {{ take: number, pcm: Float32Array, draft?: number }} heard
     * @returns {Promise<Heard & { draft?: boolean }>}
     */
    async words({ take, pcm, draft }) {
      const d = latest;
      latest = null;
      const t0 = now();
      if (draft && d && d.take === take && d.mark === draft) {
        const r = await d.result;
        if (r.text) return { ...r, heardMs: now() - t0, draft: true };
      }
      return hear(pcm);
    },
  };
}
