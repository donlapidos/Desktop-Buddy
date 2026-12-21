import assert from "node:assert/strict";
import { test } from "node:test";
import { Brain, setBrainDefaults } from "../src/brain.js";
import { renderTree } from "../src/desktop.js";
import { exactControl, localTarget, pointRequest } from "../src/local-point.js";

// "Where is Sort?" answered on the PC with no model call, only when exactly one control on screen has exactly that
// name. Everything else still goes to the model. Nothing here reaches the desktop or a model: reading, pointing and
// the model are stand-ins.

const box = (x) => ({ x, y: 10, width: 40, height: 20 });
const control = (ref, name, x, extra = {}) => ({ ref_id: ref, role: "button", name, bounds: box(x), ...extra });
const excel = (...kids) => ({ role: "window", name: "Book1 - Excel", children: [
  control("@e1", "Sort", 100), control("@e2", "Sort A to Z", 200), control("@e3", "Name Box", 300), control("@e4", "Filter", 400), ...kids,
] });

test("a question that only asks where a control is gives its name, with and without a kind word", () => {
  assert.deepEqual(pointRequest("Where is Sort?"), ["sort"]);
  assert.deepEqual(pointRequest("where's the sort button"), ["sort button", "sort"]);
  assert.deepEqual(pointRequest("Point to the Name Box"), ["name box", "name"]);
  assert.deepEqual(pointRequest("Buddy, can you show me the Filter button please?"), ["filter button", "filter"]);
  assert.deepEqual(pointRequest("Where can I find Sort?"), ["sort"]);
  assert.deepEqual(pointRequest("Show me where Filter is."), ["filter"]);
});

test("a question that asks for more than a place goes to the model", () => {
  for (const q of [
    "How do I sort?",
    "Show me how to sort this column",
    "Where is the Data tab? Just point it out.",
    "Where is Sort and how do I use it?",
    "Show me something useful",
    "Where is it?",
    "Sort the table",
    "Point to the button that lets me remove duplicate rows from the table",
  ]) assert.deepEqual(pointRequest(q), [], q);
});

test("only one control with exactly that name counts: not a near name, not two, not one scrolled away", () => {
  assert.equal(exactControl(excel(), "sort")?.ref_id, "@e1", "Sort A to Z is not Sort");
  assert.equal(exactControl(excel(control("@e9", "Sort", 500)), "sort"), null, "two called Sort");
  assert.equal(exactControl(excel(), "sort a"), null, "no partial names");
  assert.equal(exactControl({ children: [control("@e1", "Sort", 1, { states: ["offscreen"] })] }, "sort"), null);
  assert.equal(exactControl({ children: [{ ref_id: "@e1", name: "Sort" }] }, "sort"), null, "no position");
  assert.equal(localTarget("Where is the Name Box?", excel())?.ref_id, "@e3", "a name that ends in a kind word");
  assert.equal(localTarget("Where is the Filter button?", excel())?.ref_id, "@e4", "the kind word dropped");
});

const target = { id: "w1", app_name: "EXCEL.EXE", title: "Book1" };

/** A Brain whose window read, pointer and model are counted stand-ins. */
function brain({ tree = excel(), readOk = true, live = /** @type {any} */ (null) } = {}) {
  setBrainDefaults({ model: "claude-opus-5-5", effort: "medium", providerModels: {} });
  /** @type {any[]} */
  const pointed = [];
  /** @type {any[]} */
  const traces = [];
  const b = new Brain({ apiKey: "sk-test", status() {}, point: async (bounds, caption) => { pointed.push({ bounds, caption }); },
    confirm: async () => "deny", screenContext: () => false, trace: (e) => traces.push(e) });
  const counts = { model: 0 };
  // Like the real look: the read is kept for reuse and its refs' places are known.
  b.look = async () => {
    if (!readOk) return null;
    b.lastRead = { id: target.id, at: Date.now(), res: { ok: true, data: { tree } } };
    renderTree(tree, b.bounds);
    return "window: Book1 · 4 refs";
  };
  b.screenImage = async () => null;
  b.liveBounds = async (ref) => live ?? b.bounds.get(ref) ?? null;
  b.turn = async () => {
    counts.model++;
    return { content: [{ type: "text", text: "From the model." }], stop_reason: "end_turn" };
  };
  return { b, pointed, counts, traces };
}

test("one control called that: Buddy points at it itself and no model is called", async () => {
  const { b, pointed, counts, traces } = brain();
  const reply = await b.ask("Where's the Sort button?", target);
  assert.equal(reply, "Here’s “Sort”.");
  assert.equal(counts.model, 0);
  assert.deepEqual(pointed, [{ bounds: box(100), caption: "Sort" }]);
  assert.ok(traces.some((e) => e.kind === "local-point" && e.ok));
  // The conversation keeps both, so a follow-up has them.
  assert.deepEqual(b.messages.map((m) => m.role), ["user", "assistant"]);
});

test("two controls called that: the model chooses, and Buddy doesn't point first", async () => {
  const { b, pointed, counts } = brain({ tree: excel(control("@e9", "Sort", 500)) });
  assert.equal(await b.ask("Where is Sort?", target), "From the model.");
  assert.equal(counts.model, 1);
  assert.equal(pointed.length, 0);
});

test("a question that asks for more goes to the model even when a control matches", async () => {
  const { b, pointed, counts } = brain();
  assert.equal(await b.ask("How do I sort this by date?", target), "From the model.");
  assert.equal(counts.model, 1);
  assert.equal(pointed.length, 0);
});

test("when this question's read of the window failed, an older read is not used", async () => {
  const { b, counts, pointed } = brain({ readOk: false });
  b.lastRead = { id: target.id, at: Date.now(), res: { ok: true, data: { tree: excel() } } };
  renderTree(excel(), b.bounds);
  assert.equal(await b.ask("Where is Sort?", target), "From the model.");
  assert.equal(counts.model, 1);
  assert.equal(pointed.length, 0);
});

test("a control that's gone since the read goes back to the model", async () => {
  const { b, counts } = brain({ live: "gone" });
  assert.equal(await b.ask("Where is Sort?", target), "From the model.");
  assert.equal(counts.model, 1);
});

test("the tour's Show me always goes to the model", async () => {
  const { b, counts } = brain();
  await b.ask("Where is Sort?", target, { showOff: true });
  assert.equal(counts.model, 1);
});
