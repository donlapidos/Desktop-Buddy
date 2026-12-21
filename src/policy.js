// Where agents may work and how much they may do without asking (Settings › Agents). Every input action an agent
// wants to take is put to decide() before anything else: "block" refuses it outright, "allow" lets approvals.js issue
// its slip without asking, "ask" shows the approval card as before. The user's own dictation doesn't pass through
// here; it isn't an agent acting.

/**
 * @typedef {{ rope: string, trustedApps: string[], blockedApps: string[] }} AgentPolicy
 * @typedef {"click" | "double_click" | "right_click" | "set_value" | "type" | "clear" | "check" | "uncheck" | "toggle"
 *   | "expand" | "collapse" | "select" | "scroll_to" | "press" | "focus" | "restore" | "minimize" | "maximize"
 *   | "launch"} ActionKind
 */

// Moves that only change what's in view: they can't enter, send, delete or change anything.
export const SAFE_KINDS = Object.freeze(new Set(["scroll_to", "expand", "collapse", "focus", "restore", "minimize", "maximize"]));

/** The same app however it's written: "Excel", "EXCEL.EXE", " excel ", a full path to excel.exe. */
export const appKey = (name) => String(name ?? "").trim().split(/[\\/]/).pop().trim().toLowerCase().replace(/\.exe$/, "");

// The model names apps in launch_app and press, so a blocked app mustn't slip through by being spelled another way:
// blocking compares names with spaces and punctuation gone ("Keep-Pass" is "keeppass"), and a blocked name also blocks
// the longer names that start with it ("keepass" blocks "KeePassXC"). When in doubt, block. Trust is never widened
// like that: a trusted app is that app exactly ("notepad" doesn't trust "notepad++").
const compact = (/** @type {string} */ key) => key.replace(/[^\p{L}\p{N}]+/gu, "");
const blockedBy = (list, app) => {
  const a = compact(app);
  return !!a && list.some((x) => {
    const b = compact(appKey(x));
    return !!b && (b.length >= 3 ? a.startsWith(b) : a === b);
  });
};
const trustedIn = (list, app) => !!app && list.some((x) => appKey(x) === app);

/** Whether the Agents rules block `app` outright. @param {AgentPolicy} policy @param {string | null | undefined} app */
export const isBlocked = (policy, app) => blockedBy(policy.blockedApps, appKey(app));

// Steps that send, delete, buy or pay ask even in a trusted app: they are hard to take back, and a trusted app is
// where the user stopped watching. Judged from what the card says (`summary`: Buddy's words, with the control's name as
// the app reports it and any text typed), the agent's own description (`note`) and the keys pressed. English and
// Spanish, the languages Buddy speaks. Words, so it can miss a button with no name or an odd one: it errs toward
// asking, and a miss is no worse than trusting the app was.
const RISKY_WORDS = new RegExp([
  String.raw`\b(send|sends|sent|reply all|forward|submit|post|publish|share|delete|deletes|deleted|remove|erase|discard|trash`,
  String.raw`|empty (?:the )?(?:recycle bin|trash|bin)|uninstall|format (?:the )?(?:disk|drive)|wipe|reset|overwrite|replace all`,
  String.raw`|buy|purchase|place (?:the |my )?order|order now|checkout|check out|pay|payment|transfer|donate|subscribe|accept|confirm)\b`,
  String.raw`|(?:^|[^\p{L}])(enviar|env[ií]a|responder a todos|reenviar|publicar|compartir|eliminar|elimina|borrar|borra|suprimir|quitar`,
  String.raw`|desinstalar|vaciar|comprar|compra|pagar|paga|pago|transferir|realizar pedido|suscribirse|aceptar|confirmar)(?![\p{L}])`,
].join(""), "iu");
// Delete, and the usual send shortcuts. A plain Enter is everywhere (a cell, a search box), so it asks only when its
// summary says what it does is risky.
const RISKY_KEYS = /^(?:.*\+)?(?:delete|del)$|^(?:ctrl|control)\+(?:enter|return)$|^alt\+s$/i;

/**
 * Whether an action looks like one that sends, deletes, buys or pays (see RISKY_WORDS).
 * @param {{ kind: string, summary?: string, note?: string, args?: readonly string[] }} action
 */
export function isRisky({ kind, summary = "", note = "", args = [] }) {
  if (SAFE_KINDS.has(kind) || kind === "launch") return false;
  if (kind === "press" && RISKY_KEYS.test(String(args[1] ?? "").replace(/\s+/g, ""))) return true;
  return RISKY_WORDS.test(`${summary} ${note ?? ""}`);
}

/**
 * @param {AgentPolicy} policy
 * @param {{ kind: string, app?: string | null, summary?: string, note?: string, args?: readonly string[] }} action
 * @returns {"block" | "allow" | "ask"}
 */
export function decide(policy, action) {
  const { kind, app } = action;
  const a = appKey(app);
  if (blockedBy(policy.blockedApps, a)) return "block";
  if (policy.rope === "trusted" && trustedIn(policy.trustedApps, a) && !isRisky(action)) return "allow";
  if ((policy.rope === "safe" || policy.rope === "trusted") && SAFE_KINDS.has(kind)) return "allow";
  return "ask";
}
