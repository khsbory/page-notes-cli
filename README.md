# page-notes-cli

English · [한국어](README.ko.md)

> This lightweight CLI reads HTML without a browser. If the main content is empty, it can follow iframes likely to contain the main content, up to one level deep, to extract it. Pages populated later by JavaScript may return empty results. Pages that require a login or are behind a paywall are unsupported.

Desktop URLs for Naver Blog are converted to the public mobile URLs for the same posts. In a separate test with only the generic iframe rules enabled, the tool also extracted the main content of the same three posts.

## What does this tool do?

This tool extracts the main content of a web page and saves it as a note. Defuddle, the extraction engine used by the official Obsidian Web Clipper, filters out elements such as menus, ads, sidebars, and comments to select the main content. The tool saves that content along with the title, original URL, and date. **Main content** means the portion selected automatically by the engine. Some elements may remain or some content may be omitted because the tool saves only the selected portion of the page. After saving, compare important passages with the original. Saving a note with the default settings requires no AI or API key. Using an external AI to read or summarize a saved note is a separate step.

- **What it saves** — Main text extracted from public HTML, the title, original URL, and date, plus any paragraphs, tables, lists, links, and other elements preserved during extraction. If the date is missing, the publication date is unknown. The save date is recorded separately.
- **What may remain** — Lists of related articles, image captions, image links, link cards, and parts of menus. The tool removes iframe and inline SVG markup by default to keep notes clean and preserves examples inside code blocks. `--keep-iframes` and `--keep-svg` retain their respective markup. The scope of iframe discovery stays the same with these options.
- **What it cannot get** — Iframes that do not meet the selection criteria, documents nested inside an iframe, main content that appears after JavaScript runs, pages that require a login or payment or otherwise block public access, and text that appears only in images. The tool does not follow links to other documents or comment pages.

The tool checks iframes only when the main content is empty or very short. It requests up to two likely content frames with a `src` in the static HTML, skipping small frames and likely widgets such as ads and like buttons. It uses the first document with enough text and records the URL of the document it actually read as the original URL. Only public URLs are requested for either the initial page or its frames. The tool may miss some frames or omit some of the main content.

## Installation and usage

You need Node.js 24 or later, npm, and Git. The build fetches the official extraction and template code from a pinned Git revision. After the build, the CLI reads public HTML URLs directly without a browser. You do not need to install the CLI globally with npm.

```sh
npm ci --ignore-scripts
npm run build
npm test
node dist/page-notes.mjs --help
```

`--vault` specifies an existing folder for your notes. If omitted, the CLI uses the working directory. The default template creates a new note under `Web Clips` in that folder. If a file already has the same name, the CLI adds a number and leaves existing files intact. You can use this public URL to try the CLI.

```sh
node dist/page-notes.mjs 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html' --vault .
node dist/page-notes.mjs 'https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html' --stdout
```

`--stdout` prints Markdown without saving a file. On a successful save, the CLI returns `저장: 경로` (saved, with the path). On failure, it returns `실패: 이유` (failed, with the reason). `--templates` accepts a single template JSON file, a directory containing multiple JSON files, or a settings export from the extension. If you also use `--template` with the exact name, the CLI uses that template in place of URL triggers. Only the `create` action is supported. See the short custom [example template](examples/title-and-text.json).

For templates with prompt variables, the CLI waits for every value before writing a file. If you receive exit code `3` and `needs_values` JSON, fill in only the slots from a template you trust. Use `--values` to pass a JSON object containing each string value and the `receipt` from the response. An example is `{"_receipt":"직전 receipt","slot_0":"채운 값"}`, where the values are the receipt from the previous response and the value supplied for the slot. You can also use `--values -` to read from standard input or `--values '@values.json'` to read from a file. The CLI itself does not call a model.

### Using the tool with agents

Copy the [Claude Code example](skills/claude-code/page-note/SKILL.md) to `.claude/skills/page-note/SKILL.md` in your chosen working directory. Copy the [Hermes example](skills/hermes/page-note/SKILL.md) to `skills/productivity/page-note/SKILL.md` in the active Hermes profile. In each environment, specify the folder where you want to save notes.

## Tested scope

Testing covered eight public URLs. The sample included one article each from ZDNet, Money Today, and Dailian, three public Naver Blog posts (SmartEditor ONE), and one W3C WCAG Understanding technical document. For non-Naver iframes, testing covered only opening an iframe and extracting text on one public University of Michigan page with ordering instructions. These samples provide no guarantee of completeness across those sites or for other articles. With some HTML structures, the tool may fail to identify the main content even on static pages. The public release includes only synthetic examples and offline regression tests in place of the original pages used in testing.

## License and copyright

This program is licensed under the [MIT](LICENSE) license. The sources and original license texts for external components used in the build are listed in [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES.txt). The software license grants no redistribution rights for collected articles. Use the tool for personal notes and to refer back to the originals. Redistributing other people’s writing requires permission from the original author or a license that permits redistribution. Rights to the original content remain with the original authors.

Obsidian is a trademark of Dynalist Inc. This project is unofficial.

[Back to top](#page-notes-cli)
