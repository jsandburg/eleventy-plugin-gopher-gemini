// Block-level Markdown recognition shared by the converters (and, for code
// blocks, by the shortcode preprocessor).

// A bare "\r" counts as a line break too, so it can't smuggle a second
// line (e.g. a "=> ..." link line) through as part of one.
export const splitLines = (text) => String(text ?? "").split(/\r\n?|\n/);

// Returns the fence character ("`" or "~") if `line` opens or closes a
// fenced code block. A backtick fence can't have another backtick after it,
// so a paragraph starting with an inline ```code``` span isn't a fence.
// Callers track the open fence's character: only the same one closes it.
function fenceChar(line) {
  const match = line.match(/^\s*(?:(`)``+[^`]*|(~)~~+.*)$/);
  return match ? match[1] || match[2] : null;
}

// "---", "***", "___" (optionally spaced out) -- a thematic break
export const HR_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

// "====" or "----" under a paragraph turns it into a level 1 / 2 heading
export const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/;

// A pipe-delimited table row; kept verbatim so its columns stay aligned
export const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;

// Group 1 = indentation, group 2 = the number of an ordered item (undefined
// for a bullet), group 3 = the item text
export const LIST_ITEM_RE = /^([ \t]*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;

// A hard line break: two (or more) trailing spaces or a trailing backslash.
// Only the last two spaces are matched, so a long run of spaces mid-line
// isn't rescanned from every position.
export const HARD_BREAK_RE = /(?: {2}|\\)$/;

// "[^label]: text" -- a footnote definition
const FOOTNOTE_DEF_RE = /^ {0,3}\[\^([^[\]\s]+)\]:[ \t]*(.*)$/;

// "[^label]" -- a footnote reference. The label can't contain "[", so a
// run of unclosed "[^" is scanned in linear rather than quadratic time.
export const FOOTNOTE_REF_RE = /\[\^([^[\]\s]+)\]/g;

// A line that starts a new block (heading, quote, list item, break or table
// row) rather than lazily continuing a footnote's text
const startsBlock = (line) =>
  /^ {0,3}(?:#{1,6}(?:\s|$)|>)/.test(line) || LIST_ITEM_RE.test(line) || HR_RE.test(line) || TABLE_ROW_RE.test(line);

// "[label]: url" with an optional title. Footnote definitions ("[^1]: ...")
// are not link references.
const REF_DEF_RE = /^ {0,3}\[(?!\^)([^[\]]+)\]:\s*(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*$/;

// [text][ref], [ref][] and the bare [ref] shortcut; not followed by "(",
// which would make it an ordinary inline link.
const REF_USE_RE = /(!?\[((?:[^[\]]|\[[^[\]]*\])*)\])(?:\[([^[\]]*)\])?(?!\()/g;

export const refKey = (label) => label.trim().replace(/\s+/g, " ").toLowerCase();

// Width of a line's leading whitespace, with tabs to the next multiple of 4
export function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width++;
    else if (ch === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

// Removes `count` columns of leading whitespace (a tab counts to its stop)
export function dedent(line, count) {
  let width = 0;
  let i = 0;
  while (i < line.length && width < count && (line[i] === " " || line[i] === "\t")) {
    width += line[i] === "\t" ? 4 - (width % 4) : 1;
    i++;
  }
  return line.slice(i);
}

// Tags each line with what it is as far as code is concerned:
//   "fence"    a ``` / ~~~ fence line
//   "code"     a line inside a fenced block
//   "indented" a line of an indented (4-space or tab) code block
//   "blank"    an empty line outside code
//   "text"     anything else
// An indented line only starts a code block after a blank line, since it
// can't interrupt a paragraph. Inside a list item it must be indented four
// columns past the item's text (a footnote's text counts as column 4), as
// shallower lines are the item's continuation paragraphs. Each indented
// line's code column -- the indentation that isn't part of the code -- is
// recorded in `codeIndents`.
export function classifyLines(lines, codeIndents = []) {
  const kinds = [];
  let fence = null;
  let prevBlank = true;
  const columns = []; // text columns of the open list items / footnote
  let codeIndent = 0; // while in an indented code block
  for (const [i, line] of lines.entries()) {
    if (fence) {
      const closes = fenceChar(line) === fence;
      if (closes) fence = null;
      kinds.push(closes ? "fence" : "code");
      prevBlank = false;
      continue;
    }
    if (line.trim() === "") {
      // A blank line between two indented lines belongs to the code block;
      // this is settled below, once the next non-blank line is known.
      kinds.push(codeIndent ? "indented?" : "blank");
      if (codeIndent) codeIndents[i] = codeIndent;
      prevBlank = true;
      continue;
    }
    const indent = indentWidth(line);
    const item = line.match(LIST_ITEM_RE);
    const note = FOOTNOTE_DEF_RE.test(line);
    // After a blank line, a line indented less than an item's text ends it
    if (prevBlank && !codeIndent && !item && !note) {
      while (columns.length && indent < columns[columns.length - 1]) columns.pop();
    }
    const start = (columns[columns.length - 1] ?? 0) + 4;
    if (codeIndent ? indent >= codeIndent : prevBlank && indent >= start) {
      codeIndent ||= start;
      codeIndents[i] = codeIndent;
      kinds.push("indented");
      prevBlank = false;
      continue;
    }
    codeIndent = 0;
    prevBlank = false;
    // Checked after indented code, so a ``` line inside one is just code
    const f = fenceChar(line);
    if (f) {
      fence = f;
      kinds.push("fence");
      continue;
    }
    if (item) {
      while (columns.length && indent < columns[columns.length - 1]) columns.pop();
      columns.push(listTextColumn(item));
    } else if (note) {
      columns.length = 0;
      columns.push(4);
    }
    kinds.push("text");
  }
  let codeFollows = false;
  for (let i = kinds.length - 1; i >= 0; i--) {
    if (kinds[i] === "indented?") kinds[i] = codeFollows ? "indented" : "blank";
    else codeFollows = kinds[i] === "indented";
  }
  return kinds;
}

// Splits Markdown into classified lines, with reference-style links
// rewritten to inline [text](url) links and both link reference and
// footnote definitions removed. Returns { lines: [{ text, kind, indent }],
// notes }, where `indent` is an indented code line's code column and
// `notes` maps each footnote's refKey to its (single-line) text.
export function scanBlocks(markdown) {
  const raw = splitLines(markdown);
  const codeIndents = [];
  const kinds = classifyLines(raw, codeIndents);
  const refs = new Map();
  const notes = new Map();
  const lines = [];

  for (let i = 0; i < raw.length; i++) {
    const text = raw[i];
    const kind = kinds[i];
    if (kind !== "text") {
      lines.push({ text, kind, indent: codeIndents[i] });
      continue;
    }
    const ref = text.match(REF_DEF_RE);
    if (ref) {
      if (!refs.has(refKey(ref[1]))) refs.set(refKey(ref[1]), ref[2]);
      continue;
    }
    const note = text.match(FOOTNOTE_DEF_RE);
    if (note) {
      // The definition continues on the indented lines after it, including
      // indented paragraphs after a blank line; they're joined into one.
      // An unindented line right after text continues it lazily, unless
      // it starts a block of its own.
      const parts = [note[2].trim()];
      let j = i + 1;
      while (j < raw.length) {
        const continues =
          indentWidth(raw[j]) > 0 || (kinds[j - 1] === "text" && !startsBlock(raw[j]));
        if (kinds[j] === "text" && continues && !FOOTNOTE_DEF_RE.test(raw[j]) && !REF_DEF_RE.test(raw[j])) {
          parts.push(raw[j].trim());
          j++;
        } else if (kinds[j] === "blank" && kinds[j + 1] === "text" && indentWidth(raw[j + 1]) >= 4) {
          j++;
        } else break;
      }
      i = j - 1;
      const key = refKey(note[1]);
      if (!notes.has(key)) notes.set(key, parts.filter(Boolean).join(" "));
      continue;
    }
    lines.push({ text, kind });
  }

  if (refs.size) {
    for (const line of lines) {
      if (line.kind !== "text") continue;
      line.text = line.text.replace(REF_USE_RE, (match, head, text, ref) => {
        const url = refs.get(refKey(ref || text));
        return url ? `${head}(${url})` : match;
      });
    }
  }
  return { lines, notes };
}

// Numbers footnotes in the order they are first referenced. `number(label)`
// returns the footnote's number, or undefined for a label with no
// definition (left as literal text); `order` lists the referenced keys and
// may grow while a footnote's own text is processed.
export function footnoteNumbering(notes) {
  const numbers = new Map();
  const order = [];
  const number = (label) => {
    const key = refKey(label);
    if (!notes.has(key)) return undefined;
    if (!numbers.has(key)) {
      order.push(key);
      numbers.set(key, order.length);
    }
    return numbers.get(key);
  };
  return { number, order, text: (key) => notes.get(key) };
}

// The column a list item's text starts at, from its LIST_ITEM_RE match
export const listTextColumn = (match) =>
  indentWidth(match[1]) + match.input.length - match[1].length - match[3].length;

// Tracks list nesting as CommonMark does. `level(item)` takes an item's
// LIST_ITEM_RE match and returns its 0-based depth: an item nests under
// the one above when its marker starts at or past that item's text column,
// so under "1. " (text at column 3) a two-space bullet is a sibling.
export function listNesting() {
  const stack = []; // text columns of the enclosing items
  return {
    level(item) {
      const indent = indentWidth(item[1]);
      while (stack.length && indent < stack[stack.length - 1]) stack.pop();
      stack.push(listTextColumn(item));
      return stack.length - 1;
    },
    reset() {
      stack.length = 0;
    },
    get active() {
      return stack.length > 0;
    },
  };
}
