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
// can't interrupt a paragraph, and never inside a list item or footnote,
// whose continuation paragraphs are indented too.
export function classifyLines(lines) {
  const kinds = [];
  let fence = null;
  let prevBlank = true;
  let inList = false;
  let inIndented = false;
  for (const line of lines) {
    const f = fenceChar(line);
    if (f && (!fence || f === fence)) {
      fence = fence ? null : f;
      kinds.push("fence");
      prevBlank = inIndented = false;
      continue;
    }
    if (fence) {
      kinds.push("code");
      continue;
    }
    if (line.trim() === "") {
      // A blank line between two indented lines belongs to the code block;
      // this is settled below, once the next non-blank line is known.
      kinds.push(inIndented ? "indented?" : "blank");
      prevBlank = true;
      continue;
    }
    const indent = indentWidth(line);
    if (indent >= 4 && (inIndented || (prevBlank && !inList))) {
      kinds.push("indented");
      inIndented = true;
      prevBlank = false;
      continue;
    }
    inIndented = false;
    if (LIST_ITEM_RE.test(line) || FOOTNOTE_DEF_RE.test(line)) inList = true;
    else if (indent === 0 && prevBlank) inList = false;
    kinds.push("text");
    prevBlank = false;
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
// footnote definitions removed. Returns { lines: [{ text, kind }], notes },
// where `notes` maps each footnote's refKey to its (single-line) text.
export function scanBlocks(markdown) {
  const raw = splitLines(markdown);
  const kinds = classifyLines(raw);
  const refs = new Map();
  const notes = new Map();
  const lines = [];

  for (let i = 0; i < raw.length; i++) {
    const text = raw[i];
    const kind = kinds[i];
    if (kind !== "text") {
      lines.push({ text, kind });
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
      const parts = [note[2].trim()];
      let j = i + 1;
      while (j < raw.length) {
        if (kinds[j] === "text" && indentWidth(raw[j]) > 0 && !FOOTNOTE_DEF_RE.test(raw[j])) {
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

// Tracks list nesting from item indentation. `level(indent)` returns the
// 0-based depth of an item at that indent: deeper than the item above
// nests, shallower climbs back out to the closest enclosing level.
export function listNesting() {
  const stack = [];
  return {
    level(indent) {
      while (stack.length && indent < stack[stack.length - 1]) stack.pop();
      if (!stack.length || indent > stack[stack.length - 1]) stack.push(indent);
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
