# eleventy-plugin-gopher-gemini

Publish an [Eleventy](https://www.11ty.dev/) site as a web site *and* a
[Gopher](https://en.wikipedia.org/wiki/Gopher_(protocol)) hole and/or a
[Gemini](https://geminiprotocol.net/) capsule, from the same source content —
with per-page control over which of the three a given page ships to.

Inspired by
[Hugo-2-Gopher-and-Gemini](https://github.com/mkamarin/Hugo-2-Gopher-and-Gemini),
but built differently: rather than
post-processing the generated HTML with a separate script after the build,
this plugin adds filters/shortcodes you use directly in your own Eleventy
templates and collections, so Gopher/Gemini output is generated in the same
build as everything else.

## Install

Requires Eleventy 3.0 or later (this plugin reads `page.rawInput`, added in
3.0, to get at the raw Markdown source of a page — see below).

Pin a released tag rather than tracking `main`, so a future breaking change
doesn't silently break your build:

```bash
npm install github:jsandburg/eleventy-plugin-gopher-gemini#v0.5.0
```

```js
// eleventy.config.js
import gopherGemini from "eleventy-plugin-gopher-gemini";

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(gopherGemini, {
    maxLineWidth: 70, // Gopher text wrap width, RFC 1436 default
    host: "gopher.example.com", // default host for the gopherLink shortcode
    port: "70", // default port for the gopherLink shortcode
  });
}
```

## Per-page protocol targeting

Add an `outputs` front-matter field to any page. Omit it and the page ships
to all three protocols by default:

```yaml
---
title: "A web-only post"
outputs: [web]
---
```

```yaml
---
title: "A gopher-only note"
outputs: [gopher]
---
```

A bare string (`outputs: gopher`) is treated the same as a one-element list
(`outputs: [gopher]`). Any other kind of value (a number, an object) is
treated as a mistake and the page ships to no protocol, so it can't leak to
one you meant to exclude.

Use the exported `filterByOutput(items, protocol)` helper to build
protocol-specific collections in your `eleventy.config.js`:

```js
import gopherGemini, { filterByOutput } from "eleventy-plugin-gopher-gemini";

eleventyConfig.addCollection("gopherPosts", (api) =>
  filterByOutput(api.getFilteredByGlob("src/blog/*.md"), "gopher")
);

eleventyConfig.addCollection("geminiPosts", (api) =>
  filterByOutput(api.getFilteredByGlob("src/blog/*.md"), "gemini")
);
```

### Disabling the web page

Collections only control the Gopher/Gemini side. For a post that excludes
`web` to also get no web page, compute its permalink in the posts folder's
directory data file, using the exported `hasOutput` helper:

```js
// src/blog/blog.11tydata.js
import { hasOutput } from "eleventy-plugin-gopher-gemini";

export default {
  eleventyComputed: {
    // Only apply to markdown posts — see warning below.
    permalink: (data) =>
      data.page.inputPath.endsWith(".md")
        ? hasOutput(data, "web")
          ? `/blog/${data.page.fileSlug}/`
          : false
        : "/blog/",
  },
};
```

> **Warning: guard against non-post templates.** A directory data file
> applies to *every* template in the folder — including an archive page
> like `src/blog/index.njk` — and computed data overrides a template's own
> front-matter permalink. Without the `.md` guard above, an index page's
> permalink becomes `/blog/<its fileSlug>/`, i.e. `/blog/blog/`, leaving
> nothing at `/blog/` (and, behind a `/blog → /blog/` trailing-slash
> redirect rule, an infinite redirect loop). Adjust the guard's fallback
> (`"/blog/"`) if your folder holds anything other than posts and a single
> index page.

## Filters and shortcodes

| Name | Kind | Description |
|---|---|---|
| `hasOutput` | filter | `{{ post \| hasOutput("gopher") }}` — true if the page's `outputs` list includes the protocol (or has no `outputs` field at all) |
| `gemtext` | filter | Converts a Markdown string to Gemtext: headings/blockquotes pass through, inline formatting is unwrapped, inline links become trailing `=> url label` lines, and the lines of a paragraph are joined into one (Gemtext clients wrap text themselves). A line consisting of only a Markdown link becomes a bare `=> url label` line in place, and a hand-authored `=>` line passes through verbatim (note that raw `=>` lines appear as literal text in your web/Gopher output) |
| `gopherText` | filter | Converts a Markdown string to plain, word-wrapped Gopher body text; each paragraph is re-wrapped as a whole, and links become `[n]` citations with a numbered list at the end. Code blocks, table rows and the URLs in the link list are never broken, so those lines can run past `maxLineWidth` |
| `gopherLinks` | filter | Returns the `[{ url, label }]` array extracted from a Markdown string, for building gophermap menu lines separately from the body |
| `gopherItemType` | filter | `{{ "/images/keroppi.gif" \| gopherItemType }}` → `g`/`I`/`s`/`9`/`h`/`1`/`0`, the Gopher item-type code for a path |
| `gopherLink` | shortcode | `{% gopherLink "About", "/about" %}` — one gophermap menu line, item type auto-detected from the selector; an `http(s)://` selector — or any other non-Gopher URL, such as `gemini://…` or `mailto:…` — becomes a type-`h` `URL:` link; a `gopher://` URL is split into its own type, selector, host and port; host/port default to the plugin's configured `host`/`port` options and can be overridden with `{% gopherLink "About", "/about", "other.host", "70" %}`. Tabs and newlines in any argument are collapsed to spaces so a title can't corrupt the menu. Logs a one-time warning if no `host` is configured |
| `gemLink` | shortcode | `{% gemLink "/about.gmi", "About" %}` — one Gemtext link line; spaces in the URI are percent-encoded; with no URI it emits nothing |

> **Important:** `gemtext` and `gopherText` parse **Markdown**, not HTML. Pass
> them the page's raw Markdown source (`page.rawInput`, added in Eleventy
> 3.0) — never `templateContent` or `content`, which are already
> Eleventy's own compiled HTML output and will not parse as Markdown.

### Markdown coverage

The converters are line-based, not a full CommonMark parser. They handle:

- ATX (`#`) and setext (`===` / `---` underline) headings, blockquotes and
  thematic breaks
- bulleted (`-`, `*`, `+`) and numbered (`1.`, `1)`) lists, nested by
  indentation: Gopher text indents each level two more spaces; Gemtext,
  whose lists are flat, prefixes a nested item with `- ` per level
  (`* - nested`). A list item's continuation lines and indented
  continuation paragraphs stay with it, and numbers are kept
- fenced code blocks (```` ``` ```` or `~~~`) and indented (4-space or tab)
  code blocks, passed through preformatted: in Gemtext inside a ```` ``` ````
  block (an indented block loses its indent), in Gopher text verbatim (an
  indented block keeps its indent, the only thing marking it as code). Inside
  a list item, an indented block starts four columns past the item's text
- paragraphs, with hard-wrapped source lines joined; a Markdown hard break
  (two trailing spaces or a trailing backslash) still starts a new line
- inline links and images, reference-style links (`[text][ref]`),
  `<https://autolinks>`, and HTML `<a href>` / `<img src>`
- a linked image, `[![alt](img)](url)`, as a single link to the outer `url`
  labelled with the alt text
- footnotes (`text[^1]` with a `[^1]: note` definition anywhere, its
  continuation lines indented): numbered in order of first reference and
  listed under a `Footnotes:` line at the end, as `[1]` in Gemtext and as
  `[^1]` in Gopher text (where `[1]` already cites a link). A reference with
  no definition is left as written, and a definition nobody references is
  dropped
- tables, kept verbatim (inside a preformatted block in Gemtext)
- other inline HTML tags and comments, which are dropped (their text stays)

Multi-paragraph footnotes are joined into one paragraph.

## Shortcode tags in post markdown

Because `page.rawInput` is the raw source, Nunjucks shortcode tags a site
uses inside post markdown (`markdownTemplateEngine: "njk"`) are never
evaluated on the Gopher/Gemini path. Neither protocol can embed media, but
both link to it natively, so before conversion the `gemtext`, `gopherText`,
and `gopherLinks` filters rewrite known media tags to plain Markdown links —
which then get the same link-line treatment as a hand-written `![alt](url)`:

- `{% image "src/images/blog/frog.jpg", "a frog" %}` → `![a frog](/images/blog/frog.jpg)`
  → `=> /images/blog/frog.jpg a frog` in Gemtext, an `[n]` citation in Gopher text
- `{% youtube "dQw4w9WgXcQ" %}` → a `[YouTube video](https://www.youtube.com/watch?v=dQw4w9WgXcQ)` web link

Unrecognized `{% ... %}` tags are **stripped**, so raw template syntax never
reaches a reader. `{{ ... }}` expressions are stripped too, since there's no
data to evaluate them against. Comments — Nunjucks `{# ... #}` and Liquid
`{% comment %}...{% endcomment %}` — are removed **with their contents**, so
private notes stay as hidden as they are on the web. Template syntax inside
fenced or indented code blocks, inline `` `code` `` spans or a `{% raw %}`
block passes through verbatim, so a post *about* shortcodes can still show
them. A `{#id}` heading attribute is removed on its own.

Keyword arguments work too: `{% image src="src/images/frog.jpg", alt="a frog" %}`.
Custom builders find them on `args.named` (e.g. `args.named.src`).

Two plugin options control this:

```js
eleventyConfig.addPlugin(gopherGemini, {
  // Maps {% image %}'s repo path to the served path. Default strips a
  // leading "src/" ("src/images/foo.jpg" -> "/images/foo.jpg"), matching
  // the usual addPassthroughCopy("src/images") layout.
  imageSrcRewrite: (src) => src.replace(/^src\//, "/"),

  // Extend (or override) tag handling: name -> (args) => replacement
  // Markdown, where args is the parsed positional argument list (keyword
  // arguments are on args.named). Return null to strip.
  shortcodes: {
    stamp: ([name]) => `![stamp](/stamps/${name}.png)`,
    youtube: () => null, // e.g. drop videos from text protocols entirely
  },
});
```

## Example templates

> **Build paths from `page.fileSlug`, not `post.url`.** A site that honors
> `outputs` on the web side disables the web page for a gopher/gemini-only
> post by setting `permalink: false` — which makes `post.url` literally
> `false`, so a permalink like `/gemini{{ post.url }}index.gmi` collapses
> into garbage (`/geminifalseindex.gmi`) for exactly the posts this plugin
> exists to support. `{{ post.page.fileSlug }}` is stable no matter which
> protocols a post ships to, and produces the same path for ordinary posts.

> **Mark front-matter values `| safe`.** Eleventy's Nunjucks HTML-escapes
> `{{ ... }}` output, which is right for web pages but wrong for Gemtext and
> Gopher text: a title like `Q&A` would otherwise reach readers as `Q&amp;A`.

A Gemini capsule page per post (`src/gemini/blog.njk`, using Eleventy's
pagination over the `geminiPosts` collection):

```njk
---
pagination:
  data: collections.geminiPosts
  size: 1
  alias: post
permalink: "/gemini/blog/{{ post.page.fileSlug }}/index.gmi"
eleventyExcludeFromCollections: true
---
# {{ post.data.title | safe }}

{{ post.rawInput | gemtext | safe }}
```

A Gopher text page per post (`src/gopher/post.njk`). Gophermap selector
lines are also extensionless, so `eleventyAllowMissingExtension: true` is
required or Eleventy will refuse to write the file:

```njk
---
pagination:
  data: collections.gopherPosts
  size: 1
  alias: post
permalink: "/gopher/blog/{{ post.page.fileSlug }}/text"
eleventyExcludeFromCollections: true
eleventyAllowMissingExtension: true
---
{{ post.rawInput | gopherText | safe }}
```

A gophermap listing posts (`src/gopher/gophermap.njk`). The selectors point
at the Gopher text pages above, *relative to the Gopher root* — if you serve
`_site/gopher/` as the root of the hole, `/gopher/blog/foo/text` on disk is
selector `/blog/foo/text`:

```njk
---
permalink: "/gopher/gophermap"
eleventyExcludeFromCollections: true
eleventyAllowMissingExtension: true
---
{% for post in collections.gopherPosts -%}
{% gopherLink post.data.title, "/blog/" + post.page.fileSlug + "/text" %}
{% endfor -%}
```

## Images

Gopher and Gemini are line-oriented text protocols — neither can inline an
image, so an image reference always becomes its own link line, and the
client fetches it (and displays or downloads it) as a separate request:

- `gopherItemType` maps file extensions to the Gopher item-type codes clients
  use to decide how to handle the selector: `g` for GIF, `I` for other
  images (including SVG), `s` for audio, `9` for other binary files, `h` for
  web and other non-Gopher URLs, `1` for directories, `0` for plain text.
- `gemtext` and `gopherText` both pull `![alt](path)` and HTML `<img src>`
  image references out of the running text and turn them into their own
  link line (`=> path alt` for Gemini, an `[n]` citation for Gopher), the
  same way a regular link is handled.
- Copy the actual image files into your Gopher/Gemini output the same way you
  already do for the web build, e.g.:

  ```js
  eleventyConfig.addPassthroughCopy({ "src/images": "gopher/images" });
  eleventyConfig.addPassthroughCopy({ "src/images": "gemini/images" });
  ```

There's no thumbnailing, resizing, or inline rendering — that's a limitation
of the protocols themselves, not this plugin.

## Serving and deploying

The build puts everything under one output directory:

```
_site/
├── blog/…            ← web site (serve _site/ over HTTP as usual)
├── gopher/
│   ├── gophermap
│   └── blog/<slug>/text
└── gemini/
    └── blog/<slug>/index.gmi
```

The web part can go anywhere static HTML goes (GitHub Pages, Netlify, …),
but **Gopher and Gemini are their own protocols on their own ports (70 and
1965)** — no static-site host speaks them, so those two trees have to be
copied to a machine you control that runs a Gopher and/or Gemini server.

### Gopher

Configure any Gopher server with `_site/gopher/` (or wherever you copy it,
e.g. `/srv/gopher`) as its document root, and your hostname — the hostname
**must match the `host` option you gave the plugin**, since that's what the
`gopherLink` shortcode writes into every menu line. Most Gopher servers
look for a file named `gophermap` in a directory and serve it as that
directory's menu, which is exactly what the example gophermap template
emits at the root.

### Gemini

Configure any Gemini server with `_site/gemini/` (e.g. `/srv/gemini`) as
its content root, your hostname, and a TLS certificate — a self-signed one
is normal in Gemini (clients use trust-on-first-use), and many servers can
generate their own. Gemini servers conventionally serve `index.gmi` when a
directory is requested, which is why the example template's permalink ends
in `/index.gmi`.

### Deploying with GitHub Actions

A workflow that builds the site and rsyncs the two trees to your server
over SSH. This file goes in **your site's repository** (as
`.github/workflows/deploy.yml`), not the plugin's:

```yaml
name: Deploy
on:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npx @11ty/eleventy
      - name: Set up SSH
        env:
          DEPLOY_KEY: ${{ secrets.DEPLOY_KEY }}
          KNOWN_HOSTS: ${{ secrets.KNOWN_HOSTS }}
        run: |
          install -m 700 -d ~/.ssh
          (umask 077 && printf '%s\n' "$DEPLOY_KEY" > ~/.ssh/id_ed25519)
          printf '%s\n' "$KNOWN_HOSTS" >> ~/.ssh/known_hosts
      - name: Rsync gopher and gemini trees
        run: |
          rsync -az --delete _site/gopher/ deploy@example.com:/srv/gopher/
          rsync -az --delete _site/gemini/ deploy@example.com:/srv/gemini/
```

Things to replace with your own values:

- `deploy@example.com` — the SSH user and host of your server (twice).
- `/srv/gopher/` and `/srv/gemini/` — the root directories your Gopher and
  Gemini servers are configured to serve (see above).
- Two repository secrets (**Settings → Secrets and variables → Actions**):
  `DEPLOY_KEY`, a private SSH key whose public half is in the deploy user's
  `~/.ssh/authorized_keys` on the server, and `KNOWN_HOSTS`, the output of
  `ssh-keyscan example.com` (so the job isn't prompted to trust the host).
- If your web site deploys elsewhere (e.g. GitHub Pages), keep that workflow
  as-is and add this one alongside it; if the web site lives on the same
  server, add a third rsync line for the rest of `_site/`.

`--delete` makes the server mirror the build exactly, so posts you remove
(or switch off via `outputs`) disappear from the hole/capsule too.

## Development

```bash
npm install
npm test
```

The test suite covers the `gemtext`/`gopherText`/`gopherItemType`/`hasOutput`
conversion logic, shortcode-tag handling and the `gopherLink`/`gemLink`
shortcodes directly, plus fuzz and timing tests for malformed input and an
end-to-end test that runs a real Eleventy build against the plugin and
inspects the emitted web/Gemini/Gopher output.

## License

MIT
