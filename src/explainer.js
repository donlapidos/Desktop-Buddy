// Renders an explanation from the structured blocks the model writes. After open-intelligent-ui (OpenUI's approach to
// generated answers): the model chooses and fills components from a fixed library; this file owns every pixel. It
// draws nothing the model wrote as markup: every field is plain text, escaped, so the page needs no cleaning and runs
// no script at all.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = (f) => path.join(here, "ui", f);

/** The block types the model may use (show_explainer in brain.js describes each). */
export const BLOCK_TYPES = /** @type {const} */ (["anatomy", "steps", "flow", "table", "compare", "terms", "keys", "callout", "prose"]);

let cachedHead;
function head() {
  if (cachedHead) return cachedHead;
  const font = fs.readFileSync(ui("fonts/schibsted-grotesk-var.woff2")).toString("base64");
  cachedHead = `@font-face{font-family:"Schibsted Grotesk";font-weight:400 900;font-display:block;src:url(data:font/woff2;base64,${font}) format("woff2")}\n${fs.readFileSync(ui("explainer.css"), "utf8")}`;
  return cachedHead;
}

export const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Every text the model writes is cut to a length the layout was designed for, then escaped.
const text = (s, max = 400) => escapeHtml(String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max));
const arr = (a, max) => (Array.isArray(a) ? a.filter((x) => x != null).slice(0, max) : []);

// Part colours, in order: the same tone marks a part in the expression and its line in the legend.
const TONES = ["blue", "green", "amber", "purple", "pink", "teal"];

const BUDDY_MARK = `<svg width="14" height="14" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 2 L19 10 L11.5 12 L8.5 19.5 Z" fill="var(--accent)"/></svg>`;
const ICON = {
  tip: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8a4.6 4.6 0 0 0-2.7 8.3c.5.4.8.9.8 1.5v.4h3.8v-.4c0-.6.3-1.1.8-1.5A4.6 4.6 0 0 0 8 1.8Z"/><path d="M6.3 14.2h3.4"/></svg>`,
  warning: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2 14.3 13H1.7Z"/><path d="M8 6.4v3.1M8 11.3v.1"/></svg>`,
  note: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.3v3.9M8 4.9v.1"/></svg>`,
};

/** A section's own heading, when the model gave one. */
const heading = (b) => (b.title ? `<h2>${text(b.title, 80)}</h2>` : "");

// --- Blocks ---

/** An expression (a formula, a command, a path, a URL) with its parts named, numbered and coloured. */
function anatomy(b) {
  const expr = String(b.text ?? "").slice(0, 240);
  const parts = arr(b.parts, 6).map((p, i) => ({ ...p, n: i + 1, tone: TONES[i % TONES.length], at: -1 }));
  // Each part is found in the expression in order, after the one before it; a part that isn't there is still named.
  let from = 0;
  for (const p of parts) {
    const want = String(p.text ?? "");
    const at = want ? expr.indexOf(want, from) : -1;
    if (at >= 0) {
      p.at = at;
      from = at + want.length;
    }
  }
  let html = "";
  let pos = 0;
  for (const p of parts.filter((x) => x.at >= 0)) {
    html += escapeHtml(expr.slice(pos, p.at));
    html += `<span class="part t-${p.tone}">${escapeHtml(String(p.text))}<sup>${p.n}</sup></span>`;
    pos = p.at + String(p.text).length;
  }
  html += escapeHtml(expr.slice(pos));
  const legend = parts.length
    ? `<ol class="legend">${parts.map((p) => `<li><span class="num t-${p.tone}">${p.n}</span><div><b>${text(p.label, 60)}</b>${p.detail ? `<span>${text(p.detail, 200)}</span>` : ""}</div></li>`).join("")}</ol>`
    : "";
  return expr ? `${heading(b)}<div class="expr"><code>${html}</code></div>${legend}` : "";
}

/** Numbered steps, in order: how it works. */
function steps(b) {
  const items = arr(b.items, 8);
  return items.length
    ? `${heading(b)}<ol class="steps">${items.map((s, i) => `<li><span class="n">${i + 1}</span><div><b>${text(s.label, 90)}</b>${s.detail ? `<span>${text(s.detail, 240)}</span>` : ""}</div></li>`).join("")}</ol>`
    : "";
}

/** A process: stages joined by arrows, in one even row up to four, stacked from five. */
function flow(b) {
  const items = arr(b.items, 6);
  if (!items.length) return "";
  const across = items.length <= 4;
  // Across: each stage a column of equal width, with a narrow column for each arrow between.
  const columns = across ? ` style="grid-template-columns:${["1fr", ...Array(items.length - 1).fill("14px 1fr")].join(" ")}"` : "";
  return `${heading(b)}<div class="flow ${across ? "across" : "down"}"${columns}>${items
    .map((s, i) => `${i ? `<span class="arrow" aria-hidden="true">${across ? "→" : "↓"}</span>` : ""}<div class="node"><b>${text(s.label, 40)}</b>${s.detail ? `<span>${text(s.detail, 100)}</span>` : ""}</div>`)
    .join("")}</div>`;
}

/** A small example table, with one row picked out (the match, the result, the row that matters). */
function table(b) {
  const columns = arr(b.columns, 6);
  const width = columns.length || Math.max(0, ...arr(b.rows, 8).map((r) => arr(r, 6).length));
  const rows = arr(b.rows, 8).map((r) => arr(r, 6));
  if (!width || !rows.length) return "";
  const pick = Number.isInteger(b.highlight_row) ? b.highlight_row - 1 : -1;
  const cell = (c) => `<td>${text(c, 60)}</td>`;
  return `${heading(b)}<div class="table"><table>${columns.length ? `<thead><tr>${columns.map((c) => `<th>${text(c, 40)}</th>`).join("")}</tr></thead>` : ""}<tbody>${rows
    .map((r, i) => `<tr${i === pick ? ` class="picked"` : ""}>${Array.from({ length: width }, (_, k) => cell(r[k] ?? "")).join("")}</tr>`)
    .join("")}</tbody></table>${pick >= 0 && pick < rows.length && b.highlight_note ? `<p class="table-note"><span class="dot"></span>${text(b.highlight_note, 120)}</p>` : ""}</div>`;
}

/** Two or three things side by side: look-alikes, or options to choose between. */
function compare(b) {
  const items = arr(b.items, 3);
  return items.length >= 2
    ? `${heading(b)}<div class="compare c${items.length}">${items
        .map((s) => `<div class="option"><div class="name"><b>${text(s.label, 50)}</b>${s.tag ? `<span class="tag">${text(s.tag, 24)}</span>` : ""}</div>${s.detail ? `<p>${text(s.detail, 200)}</p>` : ""}${arr(s.points, 5).length ? `<ul>${arr(s.points, 5).map((p) => `<li>${text(p, 120)}</li>`).join("")}</ul>` : ""}</div>`)
        .join("")}</div>`
    : "";
}

/** Words worth knowing, each with its meaning. */
function terms(b) {
  const items = arr(b.items, 8);
  return items.length ? `${heading(b)}<dl class="terms">${items.map((s) => `<div><dt>${text(s.label, 60)}</dt><dd>${text(s.detail, 240)}</dd></div>`).join("")}</dl>` : "";
}

/** Keyboard shortcuts: keys as keycaps, and what they do. */
function keys(b) {
  const items = arr(b.items, 8);
  const caps = (k) => String(k ?? "").split("+").map((x) => x.trim()).filter(Boolean).slice(0, 5).map((x) => `<kbd>${text(x, 16)}</kbd>`).join(`<span class="plus">+</span>`);
  return items.length ? `${heading(b)}<div class="keys">${items.map((s) => `<div class="key-row"><span class="caps">${caps(s.keys)}</span><span>${text(s.label ?? s.detail, 120)}</span></div>`).join("")}</div>` : "";
}

/** One tip, warning or note, set apart. */
function callout(b) {
  const tone = ["tip", "warning", "note"].includes(b.tone) ? b.tone : "tip";
  return b.text ? `<div class="callout ${tone}">${ICON[tone]}<div>${b.title ? `<b>${text(b.title, 60)}</b>` : ""}<p>${text(b.text, 320)}</p></div></div>` : "";
}

/** A short paragraph, when nothing else fits. */
const prose = (b) => (b.text ? `${heading(b)}<p class="prose">${text(b.text, 700)}</p>` : "");

const RENDER = { anatomy, steps, flow, table, compare, terms, keys, callout, prose };

// Explanations written in the older field-guide shape (an AI app that learned it, a saved sample) still open: their
// words become blocks, and their drawings are left out.
function fromFieldGuide(x) {
  /** @type {any[]} */
  const blocks = [];
  if (Array.isArray(x.field_marks) && x.field_marks.length) blocks.push({ type: "terms", title: "What to look for", items: x.field_marks.map((m) => ({ label: m?.label, detail: m?.detail })) });
  if (Array.isArray(x.behavior) && x.behavior.length) blocks.push({ type: "steps", title: "How it works", items: x.behavior.map((s) => ({ label: s })) });
  if (Array.isArray(x.similar) && x.similar.length) blocks.push({ type: "terms", title: "Easily confused with", items: x.similar.map((s) => ({ label: s?.name, detail: s?.tell_apart })) });
  return blocks;
}

/**
 * The explanation's page. `n` numbers it among the saved ones; `observedIn` is the app it was asked about.
 * @param {any} x show_explainer's input
 * @param {{ n: number, observedIn?: string | null, date: string, reducedMotion?: boolean }} o
 */
export function renderExplainer(x, { n, observedIn = null, date, reducedMotion = false }) {
  const title = x.title ?? x.common_name ?? "";
  const subtitle = x.subtitle ?? x.taxonomy ?? "";
  const onScreen = x.on_screen ?? x.field_note ?? "";
  const blocks = arr(Array.isArray(x.blocks) && x.blocks.length ? x.blocks : fromFieldGuide(x), 10)
    .filter((b) => b && typeof b === "object" && Object.hasOwn(RENDER, b.type))
    .map((b) => RENDER[/** @type {keyof typeof RENDER} */ (b.type)](b))
    .filter(Boolean);
  // Each part arrives a moment after the one before (CSS only; none when Windows has animations off).
  let i = 0;
  const enter = (html, cls = "block") => `<section class="${cls}" style="--i:${i++}">${html}</section>`;
  const body = [
    enter(`${subtitle ? `<p class="kicker">${text(subtitle, 80)}</p>` : ""}<h1>${text(title, 60)}</h1>${x.summary ? `<p class="summary">${text(x.summary, 300)}</p>` : ""}`, "intro"),
    ...blocks.map((b) => enter(b)),
    onScreen
      ? enter(`<div class="onscreen">${BUDDY_MARK}<div><b>On your screen</b><p>${text(onScreen, 320)}</p></div></div>`)
      : "",
    `<footer>Explained by Buddy${observedIn ? ` · ${text(observedIn, 40)}` : ""} · ${text(date, 30)} · No. ${Number(n) || 1}</footer>`,
  ].join("\n");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<title>${text(title, 60)}</title><style>${head()}</style></head>
<body${reducedMotion ? ` class="still"` : ""}>
<div class="chrome">${BUDDY_MARK}<span>Buddy explains</span></div>
<main class="page">${body}</main></body></html>`;
}
