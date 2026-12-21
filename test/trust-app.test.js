import assert from "node:assert/strict";
import { test } from "node:test";
import { createApprovalQueue } from "../src/approval-queue.js";
import { Brain, setAgentPolicy } from "../src/brain.js";
import { decide, isRisky } from "../src/policy.js";

// "Always allow in <app>" on the approval card: one click trusts an app, after which Buddy acts there without asking,
// except before a step that sends, deletes, buys or pays. Nothing here reaches the desktop: cards and actions are
// stand-ins.

const within = (/** @type {Promise<any>} */ p, ms = 2000) => Promise.race([p, new Promise((r) => setTimeout(() => r("hung"), ms))]);

test("steps that send, delete, buy or pay are risky, by the control's name, the card's words or the keys", () => {
  for (const a of [
    { kind: "click", summary: "Click \"Send\" (button)" },
    { kind: "click", summary: "Click \"Reply All\" (button)" },
    { kind: "click", summary: "Click \"Delete\" (button)" },
    { kind: "click", summary: "Click \"Remove Duplicates\" (button)" },
    { kind: "click", summary: "Click \"Place order\" (button)" },
    { kind: "click", summary: "Click \"Pay now\" (button)" },
    { kind: "click", summary: "Click \"Next\" (button)", note: "Submit the form" },
    { kind: "press", args: ["press", "enter"], summary: "Press enter in Teams", note: "Send the message" },
    { kind: "click", summary: "Haz clic en \"Enviar\" (botón)" },
    { kind: "click", summary: "Haz clic en \"Eliminar\" (botón)" },
    { kind: "click", summary: "Haz clic en \"Pagar ahora\" (botón)" },
    { kind: "press", args: ["press", "delete"], summary: "Press a key" },
    { kind: "press", args: ["press", "shift+delete"], summary: "Press a key" },
    { kind: "press", args: ["press", "ctrl+enter"], summary: "Press a key" },
    { kind: "press", args: ["press", "alt+s"], summary: "Press a key" },
  ]) assert.equal(isRisky(a), true, JSON.stringify(a));
});

test("everyday steps are not risky, even ones whose names look close", () => {
  for (const a of [
    { kind: "click", summary: "Click \"Sort A to Z\" (button)" },
    { kind: "click", summary: "Click \"Format as Table\" (button)" },
    { kind: "select", summary: "Click \"Order\" (combobox)" },
    { kind: "set_value", summary: "Click \"Name\" (edit)" },
    { kind: "press", args: ["press", "enter"], summary: "Press enter in Excel", note: "Finish the cell" },
    { kind: "click", summary: "Haz clic en \"Ordenar\" (botón)" },
    { kind: "click", summary: "Haz clic en \"Pagina siguiente\" (botón)" },
    { kind: "press", args: ["press", "ctrl+s"], summary: "Save" },
    { kind: "scroll_to", summary: "Click \"Delete\" (button)" },
    { kind: "launch", summary: "Open Outlook to send mail" },
  ]) assert.equal(isRisky(a), false, JSON.stringify(a));
});

test("a trusted app allows everyday steps, still asks for risky ones, and a blocked app stays blocked", () => {
  const policy = { rope: "trusted", trustedApps: ["Excel"], blockedApps: ["KeePass"] };
  assert.equal(decide(policy, { kind: "click", app: "EXCEL.EXE", summary: "Click \"Sort\" (button)" }), "allow");
  assert.equal(decide(policy, { kind: "click", app: "EXCEL.EXE", summary: "Click \"Delete Sheet\" (button)" }), "ask");
  assert.equal(decide(policy, { kind: "click", app: "notepad.exe", summary: "Click it" }), "ask");
  assert.equal(decide({ ...policy, trustedApps: ["KeePass"] }, { kind: "click", app: "KeePass.exe", summary: "Click" }), "block");
});

test("the card's trust answer counts only on a card that offered it", async () => {
  const q = createApprovalQueue({ show() {}, clear() {} });
  const plain = q.ask("Click Save", null);
  q.answer("trust");
  assert.equal(await within(plain), "deny");
  const offered = q.ask("Click Save", null, undefined, undefined, undefined, "Excel");
  q.answer("trust");
  assert.equal(await within(offered), "trust");
});

/** A Brain whose card records what it offered and answers `answer`, and whose actions "run". */
function doer(answer = "allow") {
  /** @type {(string | undefined)[]} */
  const offered = [];
  let ran = 0;
  const b = new Brain({ apiKey: "sk-test", status() {}, point: async () => {}, record() {},
    confirm: async (_s, _b, _n, _sig, _d, trust) => (offered.push(trust), answer) });
  b.labels.set("@e1", '"Sort" (button)');
  b.labels.set("@e2", '"Send" (button)');
  b.refApps.set("@e1", "EXCEL.EXE");
  b.refApps.set("@e2", "OUTLOOK.EXE");
  b.performSlip = async () => (ran++, { ok: true, data: {} });
  return { b, offered, ran: () => ran };
}

test("the card offers to trust the app for an everyday step, not for a risky one, and not when opening an app", async (t) => {
  t.after(() => setAgentPolicy(null));
  setAgentPolicy({ rope: "ask", trustedApps: [], blockedApps: [] });
  const { b, offered } = doer();
  await b.act({ action: "click", ref: "@e1", summary: "Click Sort" });
  await b.act({ action: "click", ref: "@e2", summary: "Click it" });
  await b.runTool("launch_app", { name: "Excel" });
  assert.deepEqual(offered, ["EXCEL", undefined, undefined]);
});

test("in a trusted app an everyday step runs with no card, and a risky one still asks", async (t) => {
  t.after(() => setAgentPolicy(null));
  setAgentPolicy({ rope: "trusted", trustedApps: ["Excel", "Outlook"], blockedApps: [] });
  const { b, offered, ran } = doer();
  await b.act({ action: "click", ref: "@e1", summary: "Click Sort" });
  assert.equal(offered.length, 0, "no card in a trusted app");
  await b.act({ action: "click", ref: "@e2", summary: "Click it" });
  assert.equal(offered.length, 1, "Send still asks, by the control's own name");
  await b.act({ action: "press", keys: "enter", app: "EXCEL.EXE", summary: "Send the message" });
  assert.equal(offered.length, 2, "an Enter the model says sends still asks");
  await b.act({ action: "press", keys: "enter", app: "EXCEL.EXE", summary: "Finish the cell" });
  assert.equal(offered.length, 2, "an everyday Enter doesn't");
  assert.equal(ran(), 4);
});
