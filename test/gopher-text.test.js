import { test } from "node:test";
import assert from "node:assert/strict";
import { toGopherText } from "../lib/gopher-text.js";

test("renders headings as uppercase text underlined with dashes", () => {
  const { body } = toGopherText("# A Heading");
  assert.equal(body, "A HEADING\n---------\n");
});

test("replaces inline links with numbered citations and a trailing link list", () => {
  const { body, links } = toGopherText("See the [docs](https://example.com/docs) for more.");
  assert.equal(body, "See the docs [1] for more.\n\nLinks:\n  [1] docs - https://example.com/docs\n");
  assert.deepEqual(links, [{ url: "https://example.com/docs", label: "docs" }]);
});

test("strips bold/italic/code markup, since Gopher text has no inline formatting", () => {
  const { body } = toGopherText("This is **bold**, *italic*, and `code`.");
  assert.equal(body, "This is bold, italic, and code.\n");
});

test("wraps long lines to maxLineWidth", () => {
  const { body } = toGopherText("word ".repeat(30).trim(), { maxLineWidth: 20 });
  for (const line of body.trim().split("\n")) {
    assert.ok(line.length <= 20, `line "${line}" exceeds width 20`);
  }
});

test("renders list items and blockquotes with plain-text markers", () => {
  const { body } = toGopherText("- one\n> a quote");
  assert.equal(body, "  * one\n  | a quote\n");
});

test("passes fenced code block contents through without the fence markers", () => {
  const { body } = toGopherText("```\nconst x = 1;\n```");
  assert.equal(body, "const x = 1;\n");
});

test("indents wrapped list-item continuation lines without repeating the bullet", () => {
  const { body } = toGopherText("- a rather long list item text here", { maxLineWidth: 20 });
  assert.equal(body, "  * a rather long\n    list item text\n    here\n");
  for (const line of body.trim().split("\n")) {
    assert.ok(line.length <= 20, `line "${line}" exceeds width 20`);
  }
});

test("handles empty input without throwing", () => {
  assert.deepEqual(toGopherText(""), { body: "\n", links: [] });
  assert.deepEqual(toGopherText(), { body: "\n", links: [] });
});

test("leaves an unpaired asterisk alone instead of misparsing it as emphasis", () => {
  assert.equal(toGopherText("5 * 3 = 15").body, "5 * 3 = 15\n");
});

test("does not hang or throw on an unclosed code fence", () => {
  assert.equal(toGopherText("```\ncode line").body, "code line\n");
});

test("does not hang or throw on a degenerate (zero or negative) maxLineWidth", () => {
  assert.doesNotThrow(() => toGopherText("- a fairly long item", { maxLineWidth: 0 }));
  assert.doesNotThrow(() => toGopherText("- a fairly long item", { maxLineWidth: -5 }));
});

test("a heading does not throw on a negative maxLineWidth (String.repeat needs a non-negative count)", () => {
  assert.doesNotThrow(() => toGopherText("# A Heading", { maxLineWidth: -5 }));
});

test("normalizes CRLF line endings", () => {
  assert.equal(toGopherText("one\r\n\r\ntwo\r\n").body, "one\n\ntwo\n");
});

test("numbers multiple links across a document in order, not per line", () => {
  const { body, links } = toGopherText("[a](https://a.example)\n\n[b](https://b.example)");
  assert.match(body, /a \[1\]/);
  assert.match(body, /b \[2\]/);
  assert.deepEqual(links, [
    { url: "https://a.example", label: "a" },
    { url: "https://b.example", label: "b" },
  ]);
});

test("indents nested list items two spaces per level", () => {
  const { body } = toGopherText("- parent\n  - nested\n    1. deeper\n  - sibling\n- back");
  assert.equal(body, "  * parent\n    * nested\n      1. deeper\n    * sibling\n  * back\n");
});

test("passes non-ASCII text through unchanged", () => {
  const { body } = toGopherText("emoji 🎉 unicode ☃ text");
  assert.equal(body, "emoji 🎉 unicode ☃ text\n");
});

test("keeps a URL with balanced parentheses intact", () => {
  const { body, links } = toGopherText("[Gopher](https://en.wikipedia.org/wiki/Gopher_(protocol))");
  assert.deepEqual(links, [
    { url: "https://en.wikipedia.org/wiki/Gopher_(protocol)", label: "Gopher" },
  ]);
  assert.match(body, /Gopher \[1\]/);
});

test("hard-breaks a word longer than maxLineWidth so no line exceeds it", () => {
  const { body } = toGopherText("see https://example.com/a/very/long/path/here ok", { maxLineWidth: 20 });
  for (const line of body.trim().split("\n")) {
    assert.ok(line.length <= 20, `line "${line}" exceeds width 20`);
  }
});

test("pads a lone '.' line so it cannot be taken for the type-0 terminator", () => {
  assert.equal(toGopherText("before\n\n.\n\nafter").body, "before\n\n. \n\nafter\n");
  assert.equal(toGopherText("```\n.\n```").body, ". \n");
});

test("strips underscore emphasis but leaves snake_case identifiers alone", () => {
  assert.equal(toGopherText("_italic_ and __bold__").body, "italic and bold\n");
  assert.equal(toGopherText("call snake_case_name here").body, "call snake_case_name here\n");
});

test("does not extract a link written inside an inline code span", () => {
  const { body, links } = toGopherText("run `curl [x](http://a)` now");
  assert.equal(links.length, 0);
  assert.equal(body, "run curl [x](http://a) now\n");
});

test("strips inline markup from a link's label in the link list too", () => {
  const { body, links } = toGopherText("See [**bold** link](https://x.example) ok");
  assert.equal(body, "See bold link [1] ok\n\nLinks:\n  [1] bold link - https://x.example\n");
  assert.deepEqual(links, [{ url: "https://x.example", label: "bold link" }]);
});

test("wraps a long heading so no line exceeds maxLineWidth", () => {
  const { body } = toGopherText("# a heading that is far too long", { maxLineWidth: 20 });
  assert.equal(body, "A HEADING THAT IS\nFAR TOO LONG\n-----------------\n");
});

test("re-wraps a hard-wrapped paragraph as one block", () => {
  const { body } = toGopherText("aaaa bbbb cccc\ndddd eeee\nffff", { maxLineWidth: 20 });
  assert.equal(body, "aaaa bbbb cccc dddd\neeee ffff\n");
});

test("keeps the numbers of an ordered list", () => {
  assert.equal(toGopherText("1. one\n2. two\n- three").body, "  1. one\n  2. two\n  * three\n");
});

test("wraps long Links entries at word boundaries without breaking the URL", () => {
  const url = "https://example.com/a/really/long/url/that/goes/past/the/width";
  const { body } = toGopherText(`[a fairly long label for this link](${url})`, { maxLineWidth: 40 });
  assert.ok(body.includes(`\n      ${url}\n`), body);
});

test("lists an autolink once instead of as 'url - url'", () => {
  assert.equal(
    toGopherText("<https://a.example>").body,
    "https://a.example [1]\n\nLinks:\n  [1] https://a.example\n"
  );
});

test("a linked image yields one link, to the outer target", () => {
  const { links } = toGopherText("[![alt](img.png)](https://x.example)");
  assert.deepEqual(links, [{ url: "https://x.example", label: "alt" }]);
});

test("renders setext headings, thematic breaks and tables", () => {
  assert.equal(toGopherText("Title\n=====", { maxLineWidth: 10 }).body, "TITLE\n-----\n");
  assert.equal(toGopherText("a\n\n---\n\nb", { maxLineWidth: 10 }).body, "a\n\n----------\n\nb\n");
  assert.equal(toGopherText("| a | b |\n|---|---|\n| 1 | 2 |").body, "| a | b |\n|---|---|\n| 1 | 2 |\n");
});

test("recognizes ~~~ fences", () => {
  assert.equal(toGopherText("~~~\n# code\n~~~").body, "# code\n");
});

test("treats null input as empty", () => {
  assert.equal(toGopherText(null).body, "\n");
});

test("aligns a list item's continuation lines and paragraphs under its text", () => {
  assert.equal(
    toGopherText("1. one\n   more\n\n   another para\n2. two").body,
    "  1. one more\n\n     another para\n  2. two\n"
  );
});

test("keeps an indented code block verbatim, indentation included", () => {
  assert.equal(
    toGopherText("Example:\n\n    const x = 1;   // a long comment that is not wrapped at all, ever, no matter what\n\nafter").body,
    "Example:\n\n    const x = 1;   // a long comment that is not wrapped at all, ever, no matter what\n\nafter\n"
  );
});

test("marks footnotes [^n] so they don't clash with link citations", () => {
  const { body } = toGopherText("Text[^1] with [a link](https://a.example).\n\n[^1]: A note citing [b](https://b.example).");
  assert.equal(
    body,
    "Text[^1] with a link [1].\n\nFootnotes:\n  [^1] A note citing b [2].\n\nLinks:\n  [1] a link - https://a.example\n  [2] b - https://b.example\n"
  );
});

test("a footnote's indented continuation paragraph is not taken for code", () => {
  const { body } = toGopherText("x[^n]\n\n[^n]: first\n\n    second");
  assert.equal(body, "x[^1]\n\nFootnotes:\n  [^1] first second\n");
});

test("an unindented line right after a footnote continues it lazily", () => {
  const { body } = toGopherText("Text[^a] [x].\n\n[^a]: First note\ncontinues lazily.\n\n    And more.\n[x]: https://x.example\n# Heading");
  assert.equal(
    body,
    "Text[^1] x [1].\n\nHEADING\n-------\n\nFootnotes:\n  [^1] First note continues lazily. And more.\n\nLinks:\n  [1] x - https://x.example\n"
  );
});

test("nests a list item by its parent's text column, as CommonMark does", () => {
  // "1. " puts the text at column 3, so a two-space bullet is a sibling
  assert.equal(
    toGopherText("1. one\n  - sibling\n1. two\n   - nested").body,
    "  1. one\n  * sibling\n  1. two\n    * nested\n"
  );
});

test("a ``` line inside an indented code block is code, not a fence", () => {
  assert.equal(toGopherText("Intro.\n\n    ```\n    code\n\nAfter.").body, "Intro.\n\n    ```\n    code\n\nAfter.\n");
});
