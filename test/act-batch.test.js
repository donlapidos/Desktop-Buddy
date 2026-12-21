import assert from "node:assert/strict";
import { test } from "node:test";
import { ACT_BATCH_MAX, Brain, actSteps } from "../src/brain.js";

// Several actions in one act call: the model doesn't wait a turn between them, but each still has its own approval
// card, in order, and the run stops at the first that doesn't run. Nothing here reaches the desktop: the cards and
// the actions are counted stand-ins.

/** A Brain whose cards answer from `answers` (then "allow"), and whose actions "run" with the results in `results`. */
function doer({ answers = /** @type {string[]} */ ([]), results = /** @type {any[]} */ ([]) } = {}) {
  /** @type {string[]} */
  const cards = [];
  /** @type {string[]} */
  const ran = [];
  const b = new Brain({ apiKey: "sk-test", status() {}, point: async () => {}, record() {},
    confirm: async (summary) => (cards.push(summary), answers.shift() ?? "allow") });
  for (const [ref, name] of [["@s1:e1", "Name"], ["@s1:e2", "Email"], ["@s1:e3", "Submit"]]) {
    b.labels.set(ref, `"${name}" (control)`);
    b.refApps.set(ref, "notepad.exe");
  }
  b.performSlip = async (slip) => {
    ran.push(String(/** @type {any} */ (slip).args?.[1] ?? ""));
    return results.shift() ?? { ok: true, data: {} };
  };
  return { b, cards, ran };
}

const form = {
  action: "set_value", ref: "@s1:e1", text: "Ada", summary: "Fill in the name",
  steps: [
    { action: "set_value", ref: "@s1:e2", text: "ada@example.org", summary: "Fill in the email" },
    { action: "click", ref: "@s1:e3", summary: "Click Submit" },
  ],
};

test("an act with steps runs them in order, each after its own card, in one call", async () => {
  const { b, cards, ran } = doer();
  const out = await b.act(form);
  assert.deepEqual(cards.length, 3, "one card per action");
  assert.deepEqual(ran, ["@s1:e1", "@s1:e2", "@s1:e3"]);
  assert.match(out, /^1\. Fill in the name: .*\n2\. Fill in the email: .*\n3\. Click Submit: .*\nLook again/);
});

test("a declined card stops the run: nothing after it runs or asks", async () => {
  const { b, cards, ran } = doer({ answers: ["allow", "deny"] });
  const out = await b.act(form);
  assert.deepEqual(ran, ["@s1:e1"]);
  assert.equal(cards.length, 2);
  assert.match(out, /2\. Fill in the email: The user declined\.\nStopped here; the last action was not run\./);
});

test("an action that fails stops the run", async () => {
  const { b, cards, ran } = doer({ results: [{ ok: false, error: { code: "STALE_REF", message: "stale" } }] });
  const out = await b.act(form);
  assert.deepEqual(ran, ["@s1:e1"]);
  assert.equal(cards.length, 1);
  assert.match(out, /Stopped here; the last 2 actions were not run\./);
});

test("Stop during the run: nothing after it asks or runs", async () => {
  const { b, cards, ran } = doer();
  b.abort = new AbortController();
  const perform = b.performSlip;
  b.performSlip = async (slip) => {
    const r = await perform(slip);
    b.abort?.abort();
    return r;
  };
  const out = await b.act(form);
  assert.deepEqual(ran, ["@s1:e1"]);
  assert.equal(cards.length, 1);
  assert.match(out, /not run, the user stopped/);
});

test("a malformed list runs nothing and shows no card", async () => {
  for (const bad of [
    { ...form, steps: [{ action: "click", ref: "@s1:e3" }] }, // no summary
    { ...form, steps: [{ action: "format_disk", summary: "Do it" }] }, // not an action
    { ...form, steps: [{ action: "click", ref: "@s1:e3", summary: "Click", steps: [{ action: "click", summary: "Again" }] }] }, // nested
    { ...form, steps: Array.from({ length: ACT_BATCH_MAX }, () => ({ action: "click", ref: "@s1:e3", summary: "Click" })) }, // too many
  ]) {
    const { b, cards, ran } = doer();
    assert.match(await b.act(bad), /Nothing was done/);
    assert.equal(cards.length, 0);
    assert.equal(ran.length, 0);
  }
});

test("a single act is unchanged", async () => {
  const { b, cards, ran } = doer();
  const out = await b.act({ action: "click", ref: "@s1:e3", summary: "Click Submit" });
  assert.equal(cards.length, 1);
  assert.deepEqual(ran, ["@s1:e3"]);
  assert.doesNotMatch(out, /^1\./);
});

test("actSteps lists the call's own action first, without its steps", () => {
  assert.deepEqual(actSteps(form).map((s) => s.summary), ["Fill in the name", "Fill in the email", "Click Submit"]);
  assert.equal(actSteps(form)[0].steps, undefined);
  assert.equal(actSteps({ action: "click", summary: "x" }).length, 1);
});
