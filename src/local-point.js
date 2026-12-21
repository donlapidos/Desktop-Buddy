// "Where is Sort?" answered on the PC, with no model call. When the question is nothing but a request to be shown one
// control by name, and exactly one control on screen in the window Buddy already read has exactly that name, Buddy
// points at it itself: about a second instead of a model turn or two. Anything less certain (no match, several
// matches, a near miss, a question that asks for more) goes to the model as before. This only ever points: a match is
// never turned into a click or a keystroke.

const LEAD = /^(?:(?:hey |hi |ok |okay )?buddy[,!]?\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?/;
const ASKS = [
  /^where(?:'s| is| are)\s+(.+)$/,
  /^where (?:can|do|should) i find\s+(.+)$/,
  /^point (?:me )?(?:to|at)\s+(.+)$/,
  /^show me where\s+(.+?)(?: is| are)?$/,
  /^show me\s+(.+)$/,
];
// Words that make it a question about something other than a control's place: "show me how to sort".
const NOT_A_NAME = /^(?:how|what|why|which|when|who|if|whether|a way|some|something|anything|everything|all|every|it|that|this|them|there)\b|\b(?:and|then|so i can|to (?:do|make|change|add|get|turn|use)|in order)\b/;
const KIND = /\s+(?:button|tab|menu|icon|link|box|field|control|option|checkbox|check box|setting)$/;

const plain = (/** @type {string} */ s) => String(s ?? "").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”"«»]/g, "").replace(/[&…]/g, "").replace(/\.\.\.$/, "").replace(/\s+/g, " ").trim();

/**
 * The control name a question asks to be shown, in the forms Buddy tries to match: as said, then without a trailing
 * kind word ("the Sort button" → "Sort"), longest first. Empty when the question is anything more than that.
 * @param {string} text
 * @returns {string[]}
 */
export function pointRequest(text) {
  let q = plain(text).replace(/[?.!]+$/, "").replace(/,?\s*please$/, "").trim();
  q = q.replace(LEAD, "");
  if (!q || /[?.!;:]/.test(q)) return [];
  for (const re of ASKS) {
    const m = q.match(re);
    if (!m) continue;
    const name = m[1].replace(/^(?:the|a|an|my)\s+/, "").replace(/\s+(?:is|are)$/, "").replace(/\s+(?:on|in) (?:here|this|the) (?:screen|window|page)$/, "").trim();
    if (!name || NOT_A_NAME.test(name) || name.split(" ").length > 6) return [];
    const bare = name.replace(KIND, "").trim();
    return bare && bare !== name ? [name, bare] : [name];
  }
  return [];
}

/**
 * The one control on screen called exactly `name`, or null when none is or several are. Controls scrolled out of
 * view, or without a ref or a position, don't count.
 * @param {any} tree @param {string} name
 */
export function exactControl(tree, name) {
  const want = plain(name);
  if (!want) return null;
  /** @type {any[]} */
  const found = [];
  const walk = (/** @type {any} */ n) => {
    if (!n) return;
    if (n.ref_id && n.bounds && n.name && !(n.states ?? []).includes("offscreen") && plain(n.name) === want) found.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(tree);
  return found.length === 1 ? found[0] : null;
}

/**
 * The control to point at for `text` in `tree`, trying each form pointRequest gives; null when the model should answer.
 * @param {string} text @param {any} tree
 */
export function localTarget(text, tree) {
  for (const name of pointRequest(text)) {
    const node = exactControl(tree, name);
    if (node) return node;
  }
  return null;
}
