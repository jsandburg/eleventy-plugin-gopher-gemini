// Converts a Markdown source string to the plain, word-wrapped text a
// Gopher type-0 (text file) selector serves. Gopher has no markup at all,
// so headings/lists/quotes are rendered as plain-text conventions instead,
// and every link or image reference is replaced inline with a "[n]" citation
// and collected into a numbered list at the end -- the same footnote-style
// link handling the original hugo2gg.py script uses.

import { processInline } from "./inline.js";
import {
  scanBlocks,
  footnoteNumbering,
  listNesting,
  indentWidth,
  HR_RE,
  SETEXT_RE,
  TABLE_ROW_RE,
  LIST_ITEM_RE,
  HARD_BREAK_RE,
} from "./blocks.js";

export function toGopherText(markdown = "", { maxLineWidth = 70 } = {}) {
  const { lines, notes } = scanBlocks(markdown);
  const footnotes = footnoteNumbering(notes);
  // "[^n]" rather than "[n]", which already cites a link
  const fnMarker = (label) => {
    const n = footnotes.number(label);
    return n && `[^${n}]`;
  };
  const inline = (text) => stripMarkdown(text, links, fnMarker);
  const nesting = listNesting();
  const out = [];
  const links = [];
  // The paragraph or list item being collected:
  // { parts, item?, number?, level?, indent? }
  let block = null;
  // Where the last list item's text starts, for its continuation paragraphs
  let itemTextIndent = "";

  // `rest` indents the wrapped continuation lines; it defaults to the
  // first-line indent, but a list item continues under its text instead of
  // repeating the bullet.
  const pushWrapped = (text, indent = "", rest = indent, breakLong = true) => {
    if (text.trim() === "") {
      out.push("");
      return;
    }
    wrap(text, maxLineWidth - indent.length, breakLong).forEach((wrapped, i) =>
      out.push((i ? rest : indent) + wrapped)
    );
  };

  // The source lines of one Markdown paragraph or list item are joined and
  // re-wrapped together, so hard-wrapped source doesn't come out ragged.
  const flushBlock = () => {
    if (!block) return;
    const { parts, item, number, level, indent = "" } = block;
    const text = inline(parts.join(" "));
    block = null;
    if (item) {
      // Each nesting level indents the bullet two more spaces
      const lead = "  ".repeat(level + 1) + (number ? `${number}. ` : "* ");
      itemTextIndent = " ".repeat(lead.length);
      pushWrapped(text, lead, itemTextIndent);
    } else if (text.trim()) {
      pushWrapped(text, indent);
    }
  };

  // A trailing backslash marks a hard break; it isn't part of the text
  const addLine = (text, raw) => {
    block.parts.push(text.replace(/\\$/, "").trim());
    if (HARD_BREAK_RE.test(raw)) {
      const { item, indent } = block;
      flushBlock();
      // The rest of a broken list item continues under its text
      if (item) block = { parts: [], indent: itemTextIndent };
      else if (indent) block = { parts: [], indent };
    }
  };

  // Any block but a list item, starting at the left margin, ends the list
  const startBlock = (line) => {
    flushBlock();
    if (indentWidth(line) === 0) nesting.reset();
  };

  const pushHeading = (text) => {
    const headingLines = wrap(inline(text).toUpperCase(), maxLineWidth);
    const longest = Math.max(...headingLines.map((l) => l.length));
    out.push("");
    out.push(...headingLines);
    out.push("-".repeat(Math.max(0, Math.min(longest, maxLineWidth))));
  };

  for (const { text: line, kind } of lines) {
    if (kind === "fence") {
      flushBlock();
      continue;
    }
    // Code is preformatted, so it is never re-wrapped, even past the width.
    // An indented code block keeps its indentation, the only thing that
    // marks it as code in plain text.
    if (kind === "code" || kind === "indented") {
      if (kind === "indented") startBlock("");
      out.push(line);
      continue;
    }

    if (kind === "blank") {
      flushBlock();
      out.push("");
      continue;
    }

    // Table rows are kept verbatim so the columns stay aligned
    if (TABLE_ROW_RE.test(line)) {
      startBlock(line);
      out.push(line.trim());
      continue;
    }

    if (block && !block.item && SETEXT_RE.test(line)) {
      const text = block.parts.join(" ");
      block = null;
      pushHeading(text);
      continue;
    }

    if (HR_RE.test(line)) {
      startBlock(line);
      out.push("-".repeat(Math.max(3, maxLineWidth) || 3));
      continue;
    }

    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      startBlock(line);
      pushHeading(heading[1]);
      continue;
    }

    const listItem = line.match(LIST_ITEM_RE);
    if (listItem) {
      flushBlock();
      const level = nesting.level(indentWidth(listItem[1]));
      block = { item: true, number: listItem[2], level, parts: [] };
      addLine(listItem[3], line);
      continue;
    }

    if (/^>\s?/.test(line)) {
      startBlock(line);
      pushWrapped(inline(line.replace(/^>\s?/, "")), "  | ");
      continue;
    }

    // A line right under a paragraph or list item continues it; otherwise
    // it starts a paragraph. One indented under a list item is that item's
    // continuation paragraph, so it lines up with the item's text.
    if (!block) {
      const indent = indentWidth(line);
      if (indent === 0) nesting.reset();
      block = { parts: [], indent: indent && nesting.active ? itemTextIndent : "" };
    }
    addLine(line, line);
  }
  flushBlock();

  // Footnotes are numbered in order of first reference and listed before
  // the links (their text can cite links too); an unreferenced definition
  // is dropped.
  if (footnotes.order.length) {
    out.push("");
    out.push("Footnotes:");
    for (let i = 0; i < footnotes.order.length; i++) {
      const marker = `  [^${i + 1}] `;
      pushWrapped(inline(footnotes.text(footnotes.order[i])), marker, " ".repeat(marker.length));
    }
  }

  if (links.length) {
    out.push("");
    out.push("Links:");
    links.forEach((link, i) => {
      // Wrapped at word boundaries only: a URL broken across lines can't
      // be copied, so a long one may run past the width instead.
      const marker = `  [${i + 1}] `;
      const entry = link.label === link.url ? link.url : `${link.label} - ${link.url}`;
      pushWrapped(entry, marker, " ".repeat(marker.length), false);
    });
  }

  return { body: collapse(out), links };
}

function stripMarkdown(text, collector, footnoteMarker) {
  return processInline(
    text,
    (match, label, url) => {
      collector.push({ url, label: label || url });
      return `${label || url} [${collector.length}]`;
    },
    footnoteMarker
  );
}

function wrap(text, width, breakLong = true) {
  const words = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (breakLong && width > 0 && word.length > width) {
      // Hard-break a word longer than the width (usually a bare URL) so
      // body text never exceeds maxLineWidth.
      for (let i = 0; i < word.length; i += width) words.push(word.slice(i, i + width));
    } else {
      words.push(word);
    }
  }
  const lines = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > width) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function collapse(lines) {
  // A line consisting of just "." is the RFC 1436 type-0 end-of-file marker;
  // pad it with a trailing space so a strict server/client can't mistake it
  // for the terminator mid-document.
  const text = lines
    .map((line) => (line === "." ? ". " : line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "");
  return `${text}\n`;
}
