// Static docs builder: docs/src/pages/**/*.html → docs/site/**/*.html
//
// Page front matter is an HTML comment at the top of the file:
//   <!--
//   title: Modal
//   description: One-line summary
//   section: Components
//   order: 10
//   -->
//
// Custom blocks (processed as text, before anything else):
//   <x-example [class="…"] [title="…"]>…</x-example>  live preview + source
//   <x-code [lang="html|scss|css|bash"]>…</x-code>       source only
//   <x-callout [type="info|warning|danger"]>…</x-callout>
//   <x-toc></x-toc>                                      "On this page" list from <h2 id>
//   <x-palette theme="kaiju"></x-palette>                swatches read from the compiled CSS
//   <x-modes theme="kaiju">…</x-modes>                   one sample, light and dark side by side
//
// The docs are written once and built once per theme: `site/…` is the baseline
// and `site/kaiju/…` is the same tree under data-bs-theme="kaiju-auto". A link is
// all it takes to switch, so a choice survives navigation without a script.
// Front matter `theme: kaiju` nests the page's own content in that theme, while the
// navbar, sidebar and footer around it stay in the theme the reader picked.
// `href="@root/…"` links from the top of the site, to reach another theme's tree.

import {
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  cpSync,
  statSync,
  existsSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "docs/src");
const pagesDir = join(srcDir, "pages");
const outDir = join(root, "docs/site");

const SECTIONS = [
  "Getting started",
  "Customize",
  "Themes",
  "Layout",
  "Content",
  "Forms",
  "Components",
  "Helpers",
  "Utilities",
];

const THEMES = [
  { name: "", label: "Baseline" },
  { name: "kaiju", label: "Kaiju" },
  { name: "desert", label: "Desert" },
  { name: "lakehouse", label: "Lakehouse" },
  { name: "constructionzone", label: "Construction zone" },
  { name: "spreadsheet", label: "Spreadsheet" },
  { name: "lunchtime", label: "Lunchtime" },
];

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const bsVersion = JSON.parse(
  readFileSync(join(root, "node_modules/bootstrap/package.json"), "utf8"),
).version;

// ---------- helpers ----------------------------------------------------------

const escapeHtml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function dedent(text) {
  const lines = text.replace(/^\n+/, "").replace(/\s+$/, "").split("\n");
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(min)).join("\n");
}

function parseAttrs(str) {
  const attrs = {};
  const re = /([a-zA-Z-]+)(?:="([^"]*)")?/g;
  let m;
  while ((m = re.exec(str || ""))) attrs[m[1]] = m[2] ?? true;
  return attrs;
}

// Minimal tokenizer-based highlighter (no runtime JS in the docs).
function highlightHtml(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i);
      const stop = end === -1 ? src.length : end + 3;
      out += `<span class="tok-c">${escapeHtml(src.slice(i, stop))}</span>`;
      i = stop;
      continue;
    }
    if (src[i] === "<") {
      const end = src.indexOf(">", i);
      const stop = end === -1 ? src.length : end + 1;
      const tag = src.slice(i, stop);
      const m = tag.match(/^<(\/?)([a-zA-Z][\w:-]*)([\s\S]*?)(\/?)>$/);
      if (!m) {
        out += escapeHtml(tag);
      } else {
        const [, slash, name, rest, selfClose] = m;
        const attrs = rest.replace(
          /([^\s=]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"']+)?/g,
          (all, n, eq, v) =>
            `<span class="tok-a">${escapeHtml(n)}</span>${eq ? escapeHtml(eq) : ""}${
              v ? `<span class="tok-s">${escapeHtml(v)}</span>` : ""
            }`,
        );
        out += `<span class="tok-p">&lt;${slash}</span><span class="tok-t">${escapeHtml(name)}</span>${attrs}<span class="tok-p">${selfClose}&gt;</span>`;
      }
      i = stop;
      continue;
    }
    const next = src.indexOf("<", i);
    const stop = next === -1 ? src.length : next;
    out += escapeHtml(src.slice(i, stop));
    i = stop;
  }
  return out;
}

function highlightCss(src) {
  return escapeHtml(src)
    .replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, '<span class="tok-c">$1</span>')
    .replace(/(^|\n)(\s*)(\$[\w-]+)/g, '$1$2<span class="tok-a">$3</span>')
    .replace(/(^|\n)(\s*)(--[\w-]+)/g, '$1$2<span class="tok-a">$3</span>')
    .replace(/(@[\w-]+)/g, '<span class="tok-t">$1</span>')
    .replace(/(&quot;[^&]*?&quot;|'[^']*')/g, '<span class="tok-s">$1</span>');
}

function highlight(lang, src) {
  if (lang === "html") return highlightHtml(src);
  if (lang === "scss" || lang === "css") return highlightCss(src);
  return escapeHtml(src);
}

function codeBlock(lang, src) {
  return `<pre class="docs-code" tabindex="0"><code class="language-${lang}">${highlight(lang, src)}</code></pre>`;
}

let exampleCounter = 0;

function renderBlocks(html) {
  html = html.replace(/<x-example([^>]*)>([\s\S]*?)<\/x-example>/g, (_, attrStr, body) => {
    const attrs = parseAttrs(attrStr);
    const code = dedent(body);
    const id = `example-${++exampleCounter}`;
    const title = attrs.title ? `<div class="docs-example-title">${attrs.title}</div>` : "";
    const cls = attrs.class ? ` ${attrs.class}` : "";
    const codeHtml = attrs["hide-code"]
      ? ""
      : `<details class="docs-example-code collapse" ${attrs["open-code"] === undefined ? "" : "open"}><summary class="btn btn-sm btn-link">HTML</summary>${codeBlock("html", code)}</details>`;
    return `<div class="docs-example" id="${id}">${title}<div class="docs-example-preview${cls}">\n${code}\n</div>${codeHtml}</div>`;
  });

  html = html.replace(/<x-code([^>]*)>([\s\S]*?)<\/x-code>/g, (_, attrStr, body) => {
    const attrs = parseAttrs(attrStr);
    return codeBlock(attrs.lang || "html", dedent(body));
  });

  html = html.replace(/<x-callout([^>]*)>([\s\S]*?)<\/x-callout>/g, (_, attrStr, body) => {
    const attrs = parseAttrs(attrStr);
    const type = attrs.type || "info";
    return `<div class="docs-callout docs-callout-${type}">${dedent(body)}</div>`;
  });

  html = html.replace(/<x-palette([^>]*)><\/x-palette>/g, (_, a) => palette(parseAttrs(a).theme));

  html = html.replace(/<x-modes([^>]*)>([\s\S]*?)<\/x-modes>/g, (_, attrStr, body) => {
    const { theme } = parseAttrs(attrStr);
    const pane = (mode) =>
      `<div class="docs-mode theme-pattern" data-bs-theme="${theme}-${mode}"><p class="docs-eyebrow">${theme}-${mode}</p>${dedent(body).replaceAll("{mode}", mode)}</div>`;
    return `<div class="docs-modes">${pane("light")}${pane("dark")}</div>`;
  });

  return html;
}

const themesCss = readFileSync(join(root, "dist/bitlariat-themes.css"), "utf8");

function palette(theme) {
  const swatches = ["body-bg", "tertiary-bg", "body-color", "primary", "secondary"];
  swatches.push("success", "info", "warning", "danger");
  const block = (mode) => {
    const start = themesCss.indexOf(`[data-bs-theme=${theme}-${mode}]`);
    return themesCss.slice(start, themesCss.indexOf("}", start));
  };
  const column = (mode) => {
    const css = block(mode);
    const items = swatches
      .map((name) => {
        const value = css.match(new RegExp(`--bs-${name}: ([^;]+);`))[1];
        return `<li class="docs-swatch"><span class="docs-swatch-chip" style="background-color: var(--bs-${name})"></span><span><code>--bs-${name}</code><br><small>${value}</small></span></li>`;
      })
      .join("");
    return `<div class="docs-mode" data-bs-theme="${theme}-${mode}"><p class="docs-eyebrow">${theme}-${mode}</p><ul class="list-unstyled mb-0">${items}</ul></div>`;
  };
  return `<div class="docs-modes">${column("light")}${column("dark")}</div>`;
}

function parseFrontMatter(src) {
  const m = src.match(/^\s*<!--([\s\S]*?)-->/);
  const meta = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const mm = line.match(/^\s*([a-zA-Z-]+):\s*(.*)$/);
      if (mm) meta[mm[1]] = mm[2].trim();
    }
  }
  return { meta, body: m ? src.slice(m[0].length) : src };
}

function slugFromPath(file) {
  const rel = relative(pagesDir, file).split(sep).join("/");
  return rel.replace(/\.html$/, "");
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".html")) out.push(p);
  }
  return out;
}

function toc(body) {
  // Headings inside live examples (modal titles etc.) are not page sections
  body = body.replace(/<div class="docs-example"[\s\S]*?<\/details><\/div>/g, "");
  const items = [];
  const re = /<h2[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g;
  let m;
  while ((m = re.exec(body))) items.push({ id: m[1], text: m[2].replace(/<[^>]+>/g, "") });
  if (!items.length) return "";
  return `<nav class="docs-toc" aria-label="On this page"><strong class="docs-toc-title">On this page</strong><ul class="nav flex-column">${items
    .map((i) => `<li class="nav-item"><a class="nav-link" href="#${i.id}">${i.text}</a></li>`)
    .join("")}</ul></nav>`;
}

// ---------- collect pages ----------------------------------------------------

const pages = walk(pagesDir).map((file) => {
  const raw = readFileSync(file, "utf8");
  const { meta, body } = parseFrontMatter(raw);
  const slug = slugFromPath(file);
  if (!meta.title) throw new Error(`Missing title in ${file}`);
  const theme = meta.theme || "";
  return {
    file,
    slug,
    theme, // set on theme pages only
    url: `${slug}.html`,
    depth: slug.split("/").length - 1,
    title: meta.title,
    description: meta.description || "",
    section: meta.section || "",
    order: Number(meta.order || 999),
    body,
  };
});

const bySection = new Map();
for (const p of pages) {
  if (!p.section) continue;
  if (!bySection.has(p.section)) bySection.set(p.section, []);
  bySection.get(p.section).push(p);
}
for (const list of bySection.values())
  list.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

const sectionOrder = [...SECTIONS, ...[...bySection.keys()].filter((s) => !SECTIONS.includes(s))];

// ---------- layout -----------------------------------------------------------

// Path from a page in one theme's tree to a page in another's (or an asset)
const dir = (theme) => (theme ? `${theme}/` : "");
const toRoot = (page, theme) => "../".repeat(page.depth + (theme ? 1 : 0));

// Fetch a theme's fonts early, so the fade between themes lands on the real type
const fontsOf = Object.fromEntries(
  THEMES.map(({ name }) => {
    if (!name) return [name, []];
    const start = themesCss.indexOf(`[data-bs-theme^=${name}-]`);
    const shape = themesCss.slice(start, themesCss.indexOf("}", start));
    const faces = [
      ...themesCss.matchAll(/font-family: "([^"]+)";[^}]*?url\("?fonts\/([\w-]+\.woff2)/g),
    ];
    return [name, faces.filter(([, family]) => shape.includes(`"${family}"`)).map((m) => m[2])];
  }),
);

function preloads(page, theme, assets) {
  return [...new Set([...fontsOf[theme], ...fontsOf[page.theme]])]
    .map(
      (f) =>
        `<link rel="preload" href="${assets}/fonts/${f}" as="font" type="font/woff2" crossorigin>\n`,
    )
    .join("");
}

function themeMenu(page, theme, cls) {
  return THEMES.map((t) => {
    const href = `${toRoot(page, theme)}${dir(t.name)}${page.url}`;
    const on = t.name === theme;
    return `<li><a class="${cls}${on ? " active" : ""}" href="${href}"${on ? ' aria-current="true"' : ""}>${t.label}</a></li>`;
  }).join("");
}

function sidebar(current) {
  const prefix = "../".repeat(current.depth);
  return sectionOrder
    .filter((s) => bySection.has(s))
    .map((s) => {
      const items = bySection
        .get(s)
        .map(
          (p) =>
            `<li class="nav-item"><a class="nav-link${p === current ? " active" : ""}" href="${prefix}${p.url}"${
              p === current ? ' aria-current="page"' : ""
            }>${p.title}</a></li>`,
        )
        .join("");
      const open = s === current.section ? " open" : "";
      return `<details class="docs-sidebar-group" name="docs-sidebar"${open}><summary class="docs-sidebar-heading">${s}</summary><ul class="nav flex-column">${items}</ul></details>`;
    })
    .join("");
}

function layout(page, content, theme) {
  const prefix = "../".repeat(page.depth); // this theme's tree
  const assets = `${toRoot(page, theme)}assets`;
  const label = THEMES.find((t) => t.name === theme).label;
  const isHome = page.slug === "index";
  const header = isHome
    ? ""
    : `<header class="docs-page-header"><p class="docs-eyebrow">${page.section}</p><h1 class="docs-title">${page.title}</h1>${
        page.description ? `<p class="lead">${escapeHtml(page.description)}</p>` : ""
      }</header><div class="theme-edge docs-edge" aria-hidden="true"></div>`;
  return `<!doctype html>
<html lang="en"${theme ? ` data-bs-theme="${theme}-auto"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(page.title)} · Bitlariat</title>
<meta name="description" content="${escapeHtml(page.description)}">
${theme ? '<meta name="robots" content="noindex">\n' : ""}<link rel="icon" href="${assets}/favicon.svg" type="image/svg+xml">
${preloads(page, theme, assets)}<link rel="stylesheet" href="${assets}/bitlariat.css">
<link rel="stylesheet" href="${assets}/bitlariat-themes.css">
<link rel="stylesheet" href="${assets}/docs.css">
</head>
<body class="docs-body">
<a class="visually-hidden-focusable" href="#docs-main">Skip to main content</a>
<nav class="navbar navbar-expand-lg docs-navbar bg-body border-bottom" aria-label="Site">
  <div class="container-fluid">
    <a class="navbar-brand" href="${prefix}index.html"><svg class="docs-brand-logo" viewBox="0 0 24 5" width="96" height="20" role="img" aria-label="Bitlariat"><path fill="currentColor" fill-rule="evenodd" d="M0 0h2.5l.5.5V2l-.5.5.5.5v1.5l-.5.5H0zM1 1v1h1V1zM1 3v1h1V3zM3.5 2h1v3h-1zM6 1h1v1h1v1h-1v1h1v1H6.5l-.5-.5V3h-1V2h1zM8.5 0h1v5h-1zM10.5 2H13V5H10.5l-.5-.5v-2zM11 3v1h1V3zM13.5 2h2v1h-1v2h-1zM16 2h1v3h-1zM18 2H20.5V5H18l-.5-.5v-2zM18.5 3v1h1V3zM22 1h1v1h1v1h-1v1h1v1H22.5l-.5-.5V3h-1V2h1z"/><path fill="#767676" d="M3.5 0h1v1h-1zM16 0h1v1h-1z"/></svg></a>
    <div class="d-flex align-items-center gap-3 ms-auto order-lg-last">
      <div class="dropdown d-none d-lg-block">
        <button class="btn btn-sm btn-outline-primary dropdown-toggle" type="button" popovertarget="docs-theme-menu">Theme: ${label}</button>
        <ul class="dropdown-menu dropdown-menu-end" popover id="docs-theme-menu">${themeMenu(page, theme, "dropdown-item")}</ul>
      </div>
      <fieldset class="color-mode-toggle btn-group btn-group-sm" aria-label="Color mode">
        <legend class="visually-hidden">Color mode</legend>
        <input type="radio" class="btn-check color-mode-check" name="color-mode" value="auto" id="docs-cm-auto" autocomplete="off" checked>
        <label class="btn btn-outline-primary" for="docs-cm-auto" title="Follow the system setting">Auto</label>
        <input type="radio" class="btn-check color-mode-check" name="color-mode" value="light" id="docs-cm-light" autocomplete="off">
        <label class="btn btn-outline-primary" for="docs-cm-light">Light</label>
        <input type="radio" class="btn-check color-mode-check" name="color-mode" value="dark" id="docs-cm-dark" autocomplete="off">
        <label class="btn btn-outline-primary" for="docs-cm-dark">Dark</label>
      </fieldset>
      <button class="navbar-toggler d-lg-none" type="button" popovertarget="docs-sidebar" aria-label="Toggle docs navigation"><span class="navbar-toggler-icon"></span></button>
    </div>
    <div class="navbar-collapse show d-none d-lg-flex me-lg-4">
      <ul class="navbar-nav ms-auto">
        <li class="nav-item"><a class="nav-link" href="${prefix}getting-started/introduction.html">Docs</a></li>
        <li class="nav-item"><a class="nav-link" href="${prefix}getting-started/no-javascript.html">No JS</a></li>
        <li class="nav-item"><a class="nav-link" href="${prefix}customize/theming.html">Theming</a></li>
        <li class="nav-item"><span class="nav-link disabled">v${pkg.version} · Bootstrap ${bsVersion}</span></li>
      </ul>
    </div>
  </div>
</nav>
<div class="docs-layout">
  <aside class="offcanvas-lg offcanvas-start docs-sidebar" popover id="docs-sidebar" aria-label="Docs navigation">
    <div class="offcanvas-header">
      <strong class="offcanvas-title">Navigate</strong>
      <button type="button" class="btn-close" popovertarget="docs-sidebar" popovertargetaction="hide" aria-label="Close"></button>
    </div>
    <div class="offcanvas-body">
      <details class="docs-sidebar-group d-lg-none"><summary class="docs-sidebar-heading">Theme: ${label}</summary><ul class="nav flex-column">${themeMenu(page, theme, "nav-link")}</ul></details>
      <nav class="docs-sidebar-nav">${sidebar(page)}</nav>
    </div>
  </aside>
  <main class="docs-main" id="docs-main">
    <div class="docs-page"${page.theme ? ` data-bs-theme="${page.theme}-auto"` : ""}>
    ${header}
    <div class="docs-content">
    ${content}
    </div>
    </div>
    <footer class="docs-footer">
      <p>Bitlariat v${pkg.version} on Bootstrap ${bsVersion}. No JavaScript on this page. Every interactive demo is native HTML and CSS.</p>
    </footer>
  </main>
</div>
</body>
</html>
`;
}

// ---------- write ------------------------------------------------------------

mkdirSync(join(outDir, "assets"), { recursive: true });
cpSync(join(srcDir, "assets"), join(outDir, "assets"), { recursive: true });
const cssSrc = join(root, "dist/bitlariat.css");
if (!existsSync(cssSrc)) throw new Error("dist/bitlariat.css missing — run build:css first");
for (const name of ["bitlariat", "bitlariat-themes"])
  for (const ext of ["css", "min.css"])
    cpSync(join(root, `dist/${name}.${ext}`), join(outDir, `assets/${name}.${ext}`));
cpSync(join(root, "dist/fonts"), join(outDir, "assets/fonts"), { recursive: true });

let written = 0;
for (const page of pages) {
  exampleCounter = 0;
  let content = renderBlocks(page.body);
  content = content.replace(/<x-toc><\/x-toc>/g, toc(content));
  for (const { name: theme } of THEMES) {
    const body = content
      .replaceAll('href="@root/', `href="${toRoot(page, theme)}`)
      .replace(/(href|src)="(?:\.\.\/)*assets\//g, `$1="${toRoot(page, theme)}assets/`);
    const out = join(outDir, dir(theme), page.url);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, layout(page, body, theme));
    written++;
  }
}

writeFileSync(
  join(outDir, "pages.json"),
  JSON.stringify(
    pages.map(({ slug, url, title, section, order }) => ({ slug, url, title, section, order })),
    null,
    2,
  ),
);

console.log(
  `docs: ${pages.length} pages, ${written} files in ${THEMES.length} themes → docs/site/`,
);
