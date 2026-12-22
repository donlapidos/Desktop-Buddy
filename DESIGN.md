---
name: Desktop Buddy
description: Explanations as clean, modern answers built from a fixed set of components the model fills.
colors:
  bg: "#ffffff"
  sunk: "#f7f7f8"
  sunk-2: "#eeeeef"
  line: "#e7e7e7"
  line-2: "#d4d4d6"
  fg: "#0d0d0d"
  fg-2: "#5f5f63"
  fg-3: "#8f8f93"
  buddy-blue: "#2f7aff"
  accent-text: "#1f5fd6"
  accent-soft: "#edf3ff"
  blue: { bg: "#edf5ff", fg: "#0068bc" }
  green: { bg: "#edf9f2", fg: "#00805d" }
  amber: { bg: "#fff6e0", fg: "#8a5a00" }
  purple: { bg: "#f4f0ff", fg: "#7040c1" }
  pink: { bg: "#fff0f6", fg: "#b7377c" }
  teal: { bg: "#e9f8f8", fg: "#0b7a7a" }
  bg-dark: "#111113"
  sunk-dark: "#1a1a1d"
  line-dark: "#2a2a2f"
  fg-dark: "#ededee"
  fg-2-dark: "#a6a6ac"
  buddy-blue-dark: "#6ea2ff"
typography:
  title: { fontFamily: "Schibsted Grotesk, Segoe UI Variable Display, sans-serif", fontSize: "32px", fontWeight: 650, lineHeight: 1.15, letterSpacing: "-0.6px" }
  kicker: { fontFamily: "Segoe UI Variable Text, Segoe UI, sans-serif", fontSize: "12.5px", fontWeight: 600, color: "{colors.accent-text}" }
  summary: { fontFamily: "Segoe UI Variable Text, Segoe UI, sans-serif", fontSize: "17px", lineHeight: 1.55, color: "{colors.fg-2}" }
  heading: { fontFamily: "Schibsted Grotesk, Segoe UI, sans-serif", fontSize: "15px", fontWeight: 600 }
  body: { fontFamily: "Segoe UI Variable Text, Segoe UI, sans-serif", fontSize: "15px", lineHeight: 1.6 }
  mono: { fontFamily: "Cascadia Mono, Consolas, monospace", fontSize: "17px", fontWeight: 500 }
rounded: { card: "14px", chip: "7px", pill: "999px" }
---

# Design System: Desktop Buddy

## Overview

**North star: "A clear answer, laid out for you"**

Explanations follow [open-intelligent-ui](https://github.com/donlapidos/open-intelligent-ui), an open implementation
of generated interfaces on [OpenUI](https://openui.com): the model doesn't draw. It chooses components from a fixed
library and fills them with words and values; Buddy's renderer (`src/explainer.js`, `src/ui/explainer.css`) owns
every pixel. New subjects change content, never layout, and every explanation looks finished whatever model wrote it.

The page is a calm editorial answer: a small blue kicker saying what kind of thing it is, a large title, one plain
summary sentence, then a few blocks in reading order, and last, when it applies, what it means on the user's screen.
Neutral surfaces and type do the work; Buddy blue is the one accent; soft tints appear only to tell the parts of an
expression apart. Light and dark are full peers, token for token, through `prefers-color-scheme` (set from Settings ›
Look › Explainer appearance).

**Key characteristics:**
- One column, 600px at most, 28px side gutter, 28px between blocks.
- Cards are quiet: `sunk` or `bg` with a 1px `line` border and a 14px radius; a soft shadow in light mode only.
- Two voices of type: Schibsted Grotesk for the title and headings, Segoe UI Variable for reading text; Cascadia Mono
  for expressions.
- The model writes plain text only. Nothing it writes is markup, so nothing needs cleaning and the page runs no script.

## The block library

The model picks 2-5 of these per explanation (`show_explainer` in `src/brain.js` describes them to it):

| Block | Use it for | Drawn as |
| --- | --- | --- |
| `anatomy` | A formula, command, path, URL or shortcut | The expression in mono on a `sunk` card, each named part tinted and numbered (blue, green, amber, purple, pink, teal in order), then a two-column legend in the same tints |
| `steps` | How it works, how to do it | Blue numbered discs joined by a hairline, label and one-line detail |
| `flow` | Something moving through stages | Up to four stages in one even row of `sunk` chips with arrows between; five or six stack vertically |
| `table` | What it does to data | A small table on a `bg` card, header on `sunk`, the row that matters tinted `accent-soft` with a blue edge and a note beneath |
| `compare` | Look-alikes, choices | Two or three cards side by side, name, optional blue tag pill, one line and a few points |
| `terms` | Vocabulary | Word and meaning on hairline-divided rows |
| `keys` | Shortcuts | Keycaps and what they do |
| `callout` | One tip, warning or note | A tinted card with a line icon: tip in `accent-soft`, warning in amber, note in `sunk` |
| `prose` | Only when nothing else fits | A paragraph |

"On your screen" closes the page when the explanation applies to what the user is looking at: a card with a blue edge
and Buddy's mark. The footer says who explained it, in which app, when, and its number among the saved explanations.

Explanations sent in the older field-guide shape (an AI app that learned it) still open: their marks, steps and
look-alikes become `terms` and `steps` blocks, and their drawings are left out.

## Motion

Each part rises 8px and fades in, 70ms after the one before (500ms, `cubic-bezier(.2, .8, .2, 1)`, the island's curve).
That is all: nothing loops, nothing waits on the reader. Off under `prefers-reduced-motion: reduce` and when Windows
reports animations off (the renderer adds `class="still"`).

## Safety

Every field is cut to a designed length and escaped. The page's CSP is `default-src 'none'; style-src 'unsafe-inline';
font-src data:`: no script, no network, the one font embedded. The window's session refuses every request.

## Other Buddy surfaces

The island is one way in: "Ask Buddy" with its shortcut; a click turns the pill into a text box (360px, a Buddy-blue
edge) and Enter asks. A speaker button stays on the pill at rest, dimmed with a cross when Buddy's voice is off.
Settings shows on hover. The bubble keeps the pen (mark) and the
mic beside its text box. The on-screen annotation layer extends the pointer language: Buddy blue, Schibsted Grotesk,
3px geometric strokes with a white separation stroke, and dark `#0c0d10` labels with white text and an 8px radius.
Numbered 24px discs use Buddy blue mixed with navy `#0b1a33`. Batches fade in once over 180ms; reduced motion renders
them immediately. Drag paths are static dashed curves with a source ring and arrowhead, never an animation that could
be mistaken for a real drag. Every shape is renderer-owned geometry from control bounds; model text is rendered as
text. The layer stays click-through and disappears while Buddy hides its own visuals for capture.

## Do's and Don'ts

### Do:
- **Do** add a new kind of content as a new block in the library (renderer, stylesheet, schema and prompt together),
  never as free-form markup from the model.
- **Do** define every new colour in both the light and dark token sets.
- **Do** ground blocks in the user's real labels and numbers.
- **Do** check a change with the samples: `BUDDY_EXPLAINER_TEST=scripts/samples/vlookup.json npm start` (anatomy,
  table, compare, tip) and `scripts/samples/pivot-table.json` (flow, steps, terms, keys, warning).

### Don't:
- **Don't** let the model write SVG, HTML or styles.
- **Don't** use the part tints for anything but telling parts apart; Buddy blue is the only accent.
- **Don't** add heavy shadows, gradients, emoji or decorative badges.
- **Don't** load fonts, images or scripts from the network.
