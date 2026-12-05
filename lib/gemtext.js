// Converts a Markdown source string to Gemtext (the Gemini protocol's line
// format). Gemtext already shares headings ("#", "##", "###") and blockquotes
// (">") with Markdown, so those pass through almost unchanged. The one hard
// rule Gemtext enforces is that links can't be inline -- "=> url label" must
// be its own line -- so inline [label](url) and ![alt](url) are pulled out
// of the running text and appended as link lines after the paragraph or list
// item they came from. The lines of a paragraph are joined into one, since
// Gemtext clients do their own wrapping. Two authoring escape hatches: a line consisting of
// only a Markdown link becomes a bare "=> url label" line where it stands,
// and a hand-authored "=>" line passes through verbatim.

import { processInline, ANY_LINK_RE } from "./inline.js";
import {
  scanBlocks,
  footnoteNumbering,
  listNesting,
  indentWidth,
  dedent,
  HR_RE,
  SETEXT_RE,
  TABLE_ROW_RE,
  LIST_ITEM_RE,
  HARD_BREAK_RE,
} from "./blocks.js";

const STANDALONE_LINK_RE = new RegExp(`^\\s*(?:${ANY_LINK_RE.source})\\s*$`);

const linkLine = ({ url, label }) => `=> ${url}${label && label !== url ? " " + label : ""}`;

export function toGemtext(markdown = "") {
  const { lines, notes } = scanBlocks(markdown);
  const footnotes = footnoteNumbering(notes);
  const fnMarker = (label) => {
    const n = footnotes.number(label);
    return n && `[${n}]`;
  };
  const inline = (text) => stripInline(text, pendingLinks, fnMarker);
  const nesting = listNesting();
  const out = [];
  let preformatted = null; // "table" or "indented" while one is open
  // The paragraph or list item being collected: { parts, number?, level? }
  let block = null;
  let pendingLinks = [];

  const flushLinks = () => {
    for (const link of pendingLinks) out.push(linkLine(link));
    pendingLinks = [];
  };

  const closePreformatted = () => {
    if (preformatted) out.push("```");
    preformatted = null;
  };

  // The source lines of one Markdown paragraph or list item are joined into
  // a single Gemtext line: clients wrap text themselves and would show each
  // hard-wrapped source line as its own paragraph.
  const flushBlock = () => {
    if (!block) return;
    const { parts, item, number, level } = block;
    const text = inline(parts.join(" ")).trim();
    block = null;
    if (item) {
      // Gemtext lists are flat and unordered, so a nested item's depth is
      // shown with a "- " per level, and a numbered item stays a plain
      // "1. text" line rather than losing its number to a "*" bullet.
      const depth = "- ".repeat(level);
      out.push(number ? `${depth}${number}. ${text}` : `* ${depth}${text}`);
    } else if (text) {
      // Gemtext has no escape character, so a paragraph that would read as
      // another line type ("#hashtag" as a heading, say) gets a leading space.
      out.push(/^(?:#|=>|>|\* |```)/.test(text) ? ` ${text}` : text);
    }
  };

  // A trailing backslash marks a hard break; it isn't part of the text
  const addLine = (text, raw) => {
    block.parts.push(text.replace(/\\$/, "").trim());
    if (HARD_BREAK_RE.test(raw)) flushBlock();
  };

  // Any block but a list item, starting at the left margin, ends the list
  const startBlock = (line) => {
    flushBlock();
    closePreformatted();
    if (indentWidth(line) === 0) nesting.reset();
  };

  const pushHeading = (level, text) => {
    flushLinks();
    out.push(`${"#".repeat(Math.min(level, 3))} ${inline(text).trim()}`);
    flushLinks();
  };

  for (const { text: line, kind, indent } of lines) {
    if (kind === "fence") {
      flushBlock();
      closePreformatted();
      // Gemtext only recognizes ``` at the very start of a line, so an
      // indented fence has to be left-trimmed (and a ~~~ fence rewritten)
      // or clients won't toggle preformatted mode.
      out.push(line.trimStart().replace(/^~+/, "```"));
      continue;
    }
    if (kind === "code") {
      out.push(guardToggle(line));
      continue;
    }
    if (kind === "indented") {
      if (preformatted !== "indented") {
        startBlock("");
        out.push("```");
        preformatted = "indented";
      }
      out.push(guardToggle(dedent(line, indent)));
      continue;
    }

    // Table rows are kept verbatim in a preformatted block so the columns
    // stay aligned.
    if (TABLE_ROW_RE.test(line)) {
      if (preformatted !== "table") {
        startBlock(line);
        out.push("```");
        preformatted = "table";
      }
      out.push(line.trim());
      continue;
    }
    closePreformatted();

    if (kind === "blank") {
      flushBlock();
      flushLinks();
      out.push("");
      continue;
    }

    // A hand-authored Gemtext link line passes through verbatim -- it must
    // skip stripInline, which would mangle e.g. underscores in the URL.
    if (line.startsWith("=>")) {
      startBlock(line);
      flushLinks();
      out.push(line);
      continue;
    }

    // A line that is only a Markdown link becomes a bare link line in
    // place, instead of label text plus a trailing link line.
    if (STANDALONE_LINK_RE.test(line)) {
      startBlock(line);
      flushLinks();
      processInline(line, (match, label, url) => {
        out.push(linkLine({ url, label }));
        return "";
      });
      continue;
    }

    if (block && !block.item && SETEXT_RE.test(line)) {
      const text = block.parts.join(" ");
      block = null;
      pushHeading(line.trim().startsWith("=") ? 1 : 2, text);
      continue;
    }

    if (HR_RE.test(line)) {
      startBlock(line);
      out.push("---");
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      startBlock(line);
      pushHeading(heading[1].length, heading[2]);
      continue;
    }

    if (/^>\s?/.test(line)) {
      startBlock(line);
      out.push(`> ${inline(line.replace(/^>\s?/, ""))}`);
      continue;
    }

    const listItem = line.match(LIST_ITEM_RE);
    if (listItem) {
      flushBlock();
      const level = nesting.level(listItem);
      block = { item: true, number: listItem[2], level, parts: [] };
      addLine(listItem[3], line);
      continue;
    }

    // A line right under a paragraph or list item continues it; otherwise
    // it starts a paragraph (one indented under a list item is that item's
    // continuation paragraph, and keeps the list going).
    if (!block) {
      if (indentWidth(line) === 0) nesting.reset();
      block = { parts: [] };
    }
    addLine(line, line);
  }
  flushBlock();
  closePreformatted();
  flushLinks();

  // Footnotes are numbered in order of first reference and listed at the
  // end; an unreferenced definition is dropped.
  if (footnotes.order.length) {
    out.push("", "Footnotes:");
    for (let i = 0; i < footnotes.order.length; i++) {
      out.push(`[${i + 1}] ${inline(footnotes.text(footnotes.order[i])).trim()}`);
      flushLinks();
    }
  }

  return collapseBlankLines(out.join("\n"));
}

// Any line starting with ``` toggles Gemtext's preformatted mode, so one
// inside a code block gets a leading space or it would end the block early.
const guardToggle = (line) => (line.startsWith("```") ? ` ${line}` : line);

function stripInline(text, collector, footnoteMarker) {
  return processInline(
    text,
    (match, label, url) => {
      collector.push({ url, label: label || url });
      return label || url;
    },
    footnoteMarker
  );
}

function collapseBlankLines(text) {
  return text.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").replace(/\n+$/, "") + "\n";
}
