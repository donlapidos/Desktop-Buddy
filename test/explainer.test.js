import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_TYPES, renderExplainer } from "../src/explainer.js";
import { Brain } from "../src/brain.js";

// An explanation is built from a fixed set of blocks the model fills with words and values (after open-intelligent-ui):
// Buddy draws every block, and nothing the model writes is markup.

const render = (x) => renderExplainer(x, { n: 3, observedIn: "EXCEL", date: "21 Dec 2026" });
const page = (blocks, extra = {}) => render({ title: "VLOOKUP", subtitle: "Excel function", summary: "Finds a value.", blocks, ...extra });
const EVIL = '<img src=x onerror="alert(1)"><script>x()</script>';

test("every word the model writes is escaped, in every block and field", () => {
  const html = page(
    [
      { type: "anatomy", title: EVIL, text: `=F(${EVIL})`, parts: [{ text: EVIL, label: EVIL, detail: EVIL }] },
      { type: "steps", items: [{ label: EVIL, detail: EVIL }] },
      { type: "flow", items: [{ label: EVIL, detail: EVIL }, { label: "b" }] },
      { type: "table", columns: [EVIL], rows: [[EVIL]], highlight_row: 1, highlight_note: EVIL },
      { type: "compare", items: [{ label: EVIL, tag: EVIL, detail: EVIL, points: [EVIL] }, { label: "b" }] },
      { type: "terms", items: [{ label: EVIL, detail: EVIL }] },
      { type: "keys", items: [{ keys: `Ctrl+${EVIL}`, label: EVIL }] },
      { type: "callout", tone: EVIL, title: EVIL, text: EVIL },
      { type: "prose", text: EVIL },
    ],
    { title: EVIL, subtitle: EVIL, summary: EVIL, on_screen: EVIL },
  );
  assert.doesNotMatch(html, /<img|onerror="|<script>x\(\)/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  // In an expression, the text before, between and after its parts as well as the parts themselves.
  const expr = page([{ type: "anatomy", text: `${EVIL}=F(A1)${EVIL}`, parts: [{ text: "A1", label: "Cell" }] }]);
  assert.doesNotMatch(expr, /<img|<script>x\(\)/);
});

test("a page runs no script and loads nothing", () => {
  const html = page([{ type: "prose", text: "Hello." }]);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:"/);
  assert.doesNotMatch(html, /script-src|<script\b/i);
  assert.doesNotMatch(html, /https?:\/\//);
});

test("each block type draws its part of the page, and an unknown one is left out", () => {
  const sample = {
    anatomy: [{ type: "anatomy", text: "=SUM(A1:A3)", parts: [{ text: "A1:A3", label: "Cells" }] }, /class="expr"/],
    steps: [{ type: "steps", items: [{ label: "Click" }] }, /class="steps"/],
    flow: [{ type: "flow", items: [{ label: "In" }, { label: "Out" }] }, /class="flow across"/],
    table: [{ type: "table", columns: ["A"], rows: [["1"]] }, /<table>/],
    compare: [{ type: "compare", items: [{ label: "A" }, { label: "B" }] }, /class="compare c2"/],
    terms: [{ type: "terms", items: [{ label: "Row", detail: "A line." }] }, /class="terms"/],
    keys: [{ type: "keys", items: [{ keys: "Ctrl+S", label: "Save" }] }, /<kbd>Ctrl<\/kbd><span class="plus">\+<\/span><kbd>S<\/kbd>/],
    callout: [{ type: "callout", tone: "warning", text: "Careful." }, /class="callout warning"/],
    prose: [{ type: "prose", text: "Words." }, /class="prose"/],
  };
  assert.deepEqual(Object.keys(sample).sort(), [...BLOCK_TYPES].sort(), "every type has a case");
  for (const [type, [block, drawn]] of Object.entries(sample)) assert.match(page([block]), drawn, type);
  assert.doesNotMatch(page([{ type: "svg", text: "UNKNOWN-BLOCK-TEXT" }]), /UNKNOWN-BLOCK-TEXT/, "an unknown block draws nothing");
});

test("anatomy finds each part in order, numbers it, and still names a part that isn't in the expression", () => {
  const html = page([{ type: "anatomy", text: "=VLOOKUP(A2, Prices!A:C, 3, FALSE)", parts: [
    { text: "A2", label: "What to find" }, { text: "3", label: "Which column" }, { text: "TRUE", label: "Missing" },
  ] }]);
  assert.match(html, /=VLOOKUP\(<span class="part t-blue">A2<sup>1<\/sup><\/span>, Prices!A:C, <span class="part t-green">3<sup>2<\/sup><\/span>, FALSE\)/);
  assert.match(html, /<span class="num t-amber">3<\/span><div><b>Missing<\/b>/);
});

test("a table picks out the row asked for, and is cut to 8 rows and 6 columns", () => {
  const rows = Array.from({ length: 12 }, (_, r) => Array.from({ length: 9 }, (_, c) => `r${r}c${c}`));
  const html = page([{ type: "table", columns: ["a", "b", "c", "d", "e", "f", "g"], rows, highlight_row: 2, highlight_note: "This one." }]);
  assert.equal(html.match(/<tr/g)?.length, 1 + 8);
  assert.equal(html.match(/<th>/g)?.length, 6);
  assert.match(html, /<tr class="picked"><td>r1c0<\/td>/);
  assert.match(html, /class="table-note"><span class="dot"><\/span>This one\./);
});

test("compare needs two things; flow stacks from five stages", () => {
  assert.doesNotMatch(page([{ type: "compare", items: [{ label: "Only" }] }]), /class="compare/);
  const five = page([{ type: "flow", items: ["a", "b", "c", "d", "e"].map((label) => ({ label })) }]);
  assert.match(five, /class="flow down"/);
  assert.equal(five.match(/↓/g)?.length, 4);
});

test("an explanation in the older field-guide shape still opens, as words, without its drawings", () => {
  const html = render({
    common_name: "VLOOKUP", taxonomy: "Lookup function", summary: "Finds a value.",
    figure: { svg: "<svg><circle r='3'/></svg>" },
    field_marks: [{ label: "Lookup value", detail: "What to find." }],
    behavior: ["Search the first column", "Return the column asked for"],
    similar: [{ name: "XLOOKUP", tell_apart: "Searches any column.", svg: "<svg/>" }],
    field_note: "Seen in Sheet1.",
  });
  assert.match(html, /<h1>VLOOKUP<\/h1>/);
  assert.match(html, /What to look for/);
  assert.match(html, /<b>Search the first column<\/b>/);
  assert.match(html, /XLOOKUP/);
  assert.match(html, /Seen in Sheet1\./);
  assert.doesNotMatch(html, /<svg[^>]*><circle|&lt;svg/);
});

test("animations are off when Windows has them off", () => {
  assert.match(renderExplainer({ title: "A", blocks: [{ type: "prose", text: "B" }] }, { n: 1, date: "d", reducedMotion: true }), /<body class="still">/);
});

test("show_explainer needs a title and a block it knows, and passes on only the blocks it knows", async () => {
  /** @type {any[]} */
  const shown = [];
  const b = new Brain({ apiKey: "sk-test", status() {}, point: async () => {}, confirm: async () => "deny", explain: async (x) => void shown.push(x) });
  assert.match(await b.runTool("show_explainer", { title: "A", blocks: [{ type: "svg" }] }), /needs a title and at least one block/);
  assert.match(await b.runTool("show_explainer", { blocks: [{ type: "prose", text: "x" }] }), /needs a title/);
  assert.equal(shown.length, 0);
  assert.match(await b.runTool("show_explainer", { title: "A", summary: "B", blocks: [{ type: "prose", text: "x" }, { type: "html", text: "<b>" }] }), /open beside/);
  assert.deepEqual(shown[0].blocks.map((x) => x.type), ["prose"]);
});
