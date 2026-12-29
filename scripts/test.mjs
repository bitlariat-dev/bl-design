// Smoke tests for the compiled theme and the built docs. No test framework:
// each check throws on failure; the process exits non-zero.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { compileTheme, scan, trim } from "../build/index.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (name, ok, detail = "") => {
  if (ok) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const css = readFileSync(join(root, "dist/bitlariat.css"), "utf8");
const min = readFileSync(join(root, "dist/bitlariat.min.css"), "utf8");
const upstream = readFileSync(join(root, "node_modules/bootstrap/dist/css/bootstrap.css"), "utf8");

console.log("upstream compatibility");
const classes = (s) =>
  new Set(
    [...s.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]),
  );
const props = (s) => new Set([...s.matchAll(/(--bs-[\w-]+)\s*:/g)].map((m) => m[1]));
const ours = classes(css.replace(/url\([^)]*\)/g, ""));
const missingClasses = [...classes(upstream.replace(/url\([^)]*\)/g, ""))].filter(
  (c) => !ours.has(c),
);
check(
  "every upstream class exists",
  missingClasses.length === 0,
  missingClasses.slice(0, 12).join(", "),
);
const ourProps = props(css);
const missingProps = [...props(upstream)].filter((p) => !ourProps.has(p));
check(
  "every upstream --bs-* custom property is declared",
  missingProps.length === 0,
  missingProps.slice(0, 12).join(", "),
);
check(
  "upstream JS states still styled",
  [
    /\.collapse:not\(details\):not\(\.show\)/,
    /\.collapsing \{/,
    /\.dropdown-menu\.show \{/,
    /\.tab-content > \.active \{/,
    /\.modal\.show:not\(\[popover\]\):not\(dialog\)/,
    /\.offcanvas\.showing/,
    /\.toast:not\(\.show\)/,
    /\.tooltip\.show/,
    /\.carousel-item\.active/,
  ].every((re) => re.test(css)),
);
check(
  "CSS carousel steps aside for upstream JS carousels",
  /\.carousel:not\(\[data-bs-ride\]\) \.carousel-inner \{/.test(css),
);
check(
  "CSS tooltip hands over to an attached JS tooltip",
  /\[data-bs-toggle=tooltip\]\[aria-describedby\^=tooltip\]::before/.test(css),
);

console.log("neutral defaults");
check("primary is black in light", /--bs-primary: #000;/.test(css));
check(
  "primary flips to off-white in dark",
  /\[data-bs-theme=dark\],[^{]*\{[^}]*--bs-primary: #e6e6e6;/.test(css),
);
check(
  "body is white on black text",
  /--bs-body-bg: #fff;/.test(css) && /--bs-body-color: #000;/.test(css),
);
check(
  "dark body is near-black with off-white text",
  /--bs-body-bg: #121212;/.test(css) && /--bs-body-color: #e6e6e6;/.test(css),
);
check(
  "square corners",
  /--bs-border-radius: 0;/.test(css) &&
    /--bs-border-radius-sm: 0;/.test(css) &&
    /--bs-border-radius-lg: 0;/.test(css),
);
check(
  "system font stack only",
  /--bs-font-sans-serif: system-ui/.test(css) &&
    !/@font-face/.test(css) &&
    !/@import url/.test(css),
);
check("no remote requests", !/url\(["']?https?:/.test(css));
check(
  "auto dark via prefers-color-scheme",
  /@media \(prefers-color-scheme: dark\) \{\n  :root:not\(\[data-bs-theme=light\]\)/.test(css),
);
check("no-JS color-mode toggle", /:root:has\(\.color-mode-check\[value=dark\]:checked\)/.test(css));
check(
  "token layer present",
  /--color-accent: var\(--bs-primary\);/.test(css) && /--space-5: 3rem;/.test(css),
);
check(
  "generic icons",
  /\.icon \{/.test(css) && /\.icon-search \{/.test(css) && /\.icon-x \{/.test(css),
);
check("icons do not shadow .icon-link", /\.icon-link \{\s*display: inline-flex;/.test(css));
check("no 'null' or 'undefined' literals", !/:\s*(null|undefined)\s*;/.test(css));

console.log("no-JS components");
check("no .fade:not(.show) opacity rule (JS-only)", !/\.fade:not\(\.show\)/.test(css));
check("details dropdown", /details\[open\] > \.dropdown-menu \{/.test(css));
check(
  "modal opens via :popover-open / [open] / :target",
  /\.modal:popover-open/.test(css) && /\.modal\[open\]/.test(css) && /\.modal:target/.test(css),
);
check("offcanvas opens via :popover-open", /\.offcanvas:popover-open/.test(css));
check("accordion uses <details>", /\.accordion-item\[open\] > \.accordion-button/.test(css));
check(
  "tabs pair by index",
  /\.tabs:has\(> \.nav > \.nav-item:nth-child\(12\) > \.nav-check:checked\)/.test(css),
);
check(
  "navbar collapse via checkbox",
  /\.navbar:has\(\.navbar-toggler-check:checked\) \.navbar-collapse/.test(css),
);
check("tooltip via attr()", /content: attr\(data-bs-title\);/.test(css));
check("carousel scroll-snap", /scroll-snap-type: x mandatory;/.test(css));
check("scrollspy via timeline-scope", /timeline-scope: --bl-spy-1/.test(css));
check(
  "closed popovers hidden",
  /\.popover\[popover\]:not\(:popover-open\) \{\s*display: none;/.test(css),
);
check("native validation :user-invalid", /\.form-control:user-invalid \{/.test(css));
check(
  "separate rule for :user-invalid (no selector-list poisoning)",
  !/\.is-invalid,\s*\n?\s*\.form-control:user-invalid/.test(css),
);

console.log("accessibility");
check("solid focus ring colour", /--bs-focus-ring-color: #000;/.test(css));
check("forced-colors focus outline", /@media \(forced-colors: active\)/.test(css));
check("reduced motion honoured", /@media \(prefers-reduced-motion: reduce\)/.test(css));

// WCAG contrast for every text-facing theme colour, both modes
const hex = (h) => {
  h = h.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
};
const lum = (h) =>
  hex(h)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const decl = (block, name) => block.match(new RegExp(`${name}: (#[0-9a-f]{3,6});`))?.[1];
const lightRoot = css.match(/:root,\n\[data-bs-theme=light\] \{[\s\S]*?\n\}/)[0];
const darkRoot = css.match(/\[data-bs-theme=dark\],\n:root:has[^{]*\{[\s\S]*?\n\}/)[0];
const low = [];
for (const [mode, block, bg] of [
  ["light", lightRoot, "#fff"],
  ["dark", darkRoot, "#121212"],
]) {
  for (const name of [
    "body-color",
    "secondary-color",
    "tertiary-color",
    "link-color",
    "primary-text-emphasis",
    "secondary-text-emphasis",
    "success-text-emphasis",
    "info-text-emphasis",
    "warning-text-emphasis",
    "danger-text-emphasis",
    "light-text-emphasis",
    "dark-text-emphasis",
  ]) {
    const v = decl(block, `--bs-${name}`);
    if (!v) continue;
    const r = ratio(v, bg);
    if (r < 4.5) low.push(`${mode} ${name} ${v} ${r.toFixed(2)}:1`);
  }
}
check("text tokens clear 4.5:1 on the page", low.length === 0, low.join("; "));
const fills = [];
for (const name of ["primary", "secondary", "success", "info", "danger"]) {
  const v = decl(lightRoot, `--bs-${name}`);
  if (ratio(v, "#fff") < 4.5) fills.push(`${name} ${v}`);
}
check("theme colours clear 4.5:1 as text on white", fills.length === 0, fills.join(", "));

console.log("named themes");
const themes = readFileSync(join(root, "dist/bitlariat-themes.css"), "utf8");
const names = ["kaiju", "desert", "lakehouse", "constructionzone", "spreadsheet", "pizzatime"];
// Everything declared on the element that carries data-bs-theme="…"
const region = (value) => {
  const vars = {};
  for (const [, sel, body] of (css + themes).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const hit = sel
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split(",")
      .map((x) => x.trim().match(/^\[data-bs-theme(\^?)="?([\w-]+)"?\]$/))
      .some((m) => m && (m[1] ? value.startsWith(m[2]) : value === m[2]));
    if (!hit) continue;
    for (const [, k, v] of body.matchAll(/(?:^|\n)\s*(--[\w-]+|color-scheme):([^\n]*);/g))
      vars[k] = v.trim();
  }
  return vars;
};
const regions = Object.fromEntries(
  ["light", "dark", ...names.flatMap((n) => [`${n}-light`, `${n}-dark`])].map((v) => [
    v,
    region(v),
  ]),
);
const themed = new Set(names.flatMap((n) => Object.keys(regions[`${n}-dark`])));
const leaks = Object.entries(regions).flatMap(([name, vars]) =>
  [...themed].filter((k) => !(k in vars)).map((k) => `${name} lacks ${k}`),
);
check(
  `every region sets all ${themed.size} themed variables`,
  themed.size > 150 && !leaks.length,
  leaks.slice(0, 8).join("; "),
);
const unswapped = [...new Set(Object.keys(regions.dark))].filter((k) => !themed.has(k));
check("themes cover everything dark mode changes", !unswapped.length, unswapped.join(", "));
const dim = [];
for (const n of names)
  for (const mode of ["light", "dark"]) {
    const v = regions[`${n}-${mode}`];
    // Sass writes mixed colours as rgb(12.3%, …) or rgb(31.4, …)
    const toHex = (c) => {
      if (c.startsWith("#")) return c;
      const parts = c.match(/[\d.]+%?/g).slice(0, 3);
      return `#${parts
        .map((x) => Math.round(x.endsWith("%") ? parseFloat(x) * 2.55 : +x))
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("")}`;
    };
    const pair = (fg, bg) => {
      const r = ratio(toHex(v[`--bs-${fg}`]), toHex(v[`--bs-${bg}`]));
      if (r < 4.5) dim.push(`${n}-${mode} ${fg} on ${bg} ${r.toFixed(2)}`);
    };
    const hues = ["primary", "secondary", "success", "info", "warning", "danger"];
    for (const bg of ["body-bg", "tertiary-bg", "secondary-bg"])
      for (const fg of [
        ...["body-color", "emphasis-color", "secondary-color", "link-color", "link-hover-color"],
        ...["code-color", "form-valid-color", "form-invalid-color"],
        ...hues.map((h) => `${h}-text`),
      ])
        pair(fg, bg);
    for (const h of [...hues, "light", "dark"]) {
      pair(`${h}-fg`, h);
      pair(`${h}-hover-fg`, `${h}-hover-bg`);
      pair(`${h}-active-fg`, `${h}-active-bg`);
      pair(`${h}-text-emphasis`, `${h}-bg-subtle`);
      pair(`table-${h}-color`, `table-${h}-bg`);
    }
  }
check("text clears 4.5:1 in all twelve modes", !dim.length, dim.slice(0, 12).join("; "));
const fontFiles = [...themes.matchAll(/url\("?(fonts\/[\w-]+\.woff2)/g)].map((m) => m[1]);
check(
  "theme fonts are local and present",
  fontFiles.length > 0 && fontFiles.every((f) => existsSync(join(root, "dist", f))),
);
check(
  "no component rule names a mode",
  !/\[data-bs-theme=[^\]]+\] \.|:checked\)[^,{]* \.(?!tab|navbar)/.test(css + themes),
);

console.log("performance");
const gzThemes = gzipSync(readFileSync(join(root, "dist/bitlariat-themes.min.css"), "utf8")).length;
check("themes gzipped under 30 kB", gzThemes < 30 * 1024, `${(gzThemes / 1024).toFixed(1)} kB`);
const gz = gzipSync(min).length;
check("minified + gzipped under 45 kB", gz < 45 * 1024, `${(gz / 1024).toFixed(1)} kB`);
check("no backdrop-filter", !/backdrop-filter/.test(css));
check("no web fonts", !/\.woff2?/.test(css));

console.log("trimmed builds");
const page = scan([
  [
    "index.html",
    `<!-- <p class="commented"> --><main class="card" data-bs-theme="kaiju-light"><h1>Hi</h1>
     <a class="btn btn-primary" title="a > b" href="#">Go</a><details></details></main>`,
  ],
  ["main.js", `el.className = "alert"; el.dataset.bsTheme = "dark";`],
]);
const trimmed = trim(
  { base: css + themes, kaiju: compileTheme("kaiju"), desert: compileTheme("desert") },
  page,
);
const has = (re, name = "base") => re.test(trimmed[name].replace(/\/\*[\s\S]*?\*\//g, ""));
check("keeps rules the content uses", has(/\.card \{/) && has(/\.btn-primary \{/));
check("keeps classes named in scripts", has(/\.alert \{/));
check("keeps states", has(/\.btn:hover \{/) && has(/\[data-bs-theme=dark\]/));
check(
  "drops everything else",
  !has(/(^|\n)\.(modal|carousel|col-|btn-danger|commented)/) && !has(/(^|\n)table \{/),
);
check(
  "keeps only the theme modes in use",
  has(/\[data-bs-theme=kaiju-light\]/, "kaiju") && !has(/kaiju-(dark|auto)/, "kaiju"),
);
check("drops a theme nobody uses", !has(/data-bs-theme|@font-face/, "desert"));
check("keeps only fonts in use", has(/Dela Gothic One/, "kaiju") && has(/@font-face/, "kaiju"));
const declared = new Set(Object.values(trimmed).flatMap((t) => t.match(/--[\w-]+(?=:)/g) ?? []));
const dangling = [
  ...new Set(Object.values(trimmed).flatMap((t) => t.match(/(?<=var\()--[\w-]+(?=\))/g) ?? [])),
].filter((v) => !declared.has(v) && new RegExp(`${v}:`).test(css + themes));
check("no variable is read but dropped", !dangling.length, dangling.slice(0, 8).join(", "));
const lone = compileTheme("kaiju");
check(
  "a single theme file sets every themed variable",
  [...themed].every((k) => lone.includes(`${k}:`)),
);

console.log("docs");
const site = join(root, "docs/site");
check("docs built", existsSync(join(site, "index.html")));
const walk = (d) =>
  readdirSync(d).flatMap((n) =>
    statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)],
  );
const htmlFiles = walk(site).filter((f) => f.endsWith(".html"));
check("at least 85 pages", htmlFiles.length >= 85, `${htmlFiles.length} pages`);

const broken = [];
const scripts = [];
const emptyExamples = [];
const branded = [];
for (const f of htmlFiles) {
  const html = readFileSync(f, "utf8");
  if (/<script[\s>]/i.test(html)) scripts.push(relative(site, f));
  if (/ropebreak|wrestl|\bgold\b|\bnavy\b|\bcream\b|rb-bootstrap|Big Shoulders/i.test(html))
    branded.push(relative(site, f));
  const hrefs = [...html.matchAll(/(?:href|src)="([^"#]+)(?:#[^"]*)?"/g)].map((m) => m[1]);
  for (const h of hrefs) {
    if (/^(https?:|mailto:|data:)/.test(h) || h === "#!") continue;
    const target = resolve(dirname(f), h);
    if (!existsSync(target)) broken.push(`${relative(site, f)} → ${h}`);
  }
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/<a\b[^>]*\shref="#([^"!][^"]*)"/g)) {
    if (!ids.has(m[1])) broken.push(`${relative(site, f)} → #${m[1]}`);
  }
  if (/<div class="docs-example-preview[^"]*">\s*<\/div>/.test(html))
    emptyExamples.push(relative(site, f));
}
check("no <script> tags anywhere", scripts.length === 0, scripts.slice(0, 5).join(", "));
check("no leftover RopeBreak branding", branded.length === 0, branded.slice(0, 10).join(", "));
check("no broken internal links or anchors", broken.length === 0, broken.slice(0, 8).join("; "));
check("no empty examples", emptyExamples.length === 0, emptyExamples.join(", "));

const pages = JSON.parse(readFileSync(join(site, "pages.json"), "utf8"));
const required = [
  "getting-started/introduction",
  "getting-started/no-javascript",
  "getting-started/compatibility",
  "getting-started/accessibility",
  "customize/theming",
  "customize/tokens",
  "customize/color-modes",
  "customize/trimmed-builds",
  "themes/overview",
  ...names.map((n) => `themes/${n}`),
  "layout/grid",
  "content/typography",
  "content/icons",
  "content/logo",
  "forms/overview",
  "forms/validation",
  "components/accordion",
  "components/alerts",
  "components/badge",
  "components/breadcrumb",
  "components/buttons",
  "components/button-group",
  "components/card",
  "components/carousel",
  "components/close-button",
  "components/collapse",
  "components/dropdowns",
  "components/list-group",
  "components/modal",
  "components/navbar",
  "components/navs-tabs",
  "components/offcanvas",
  "components/pagination",
  "components/placeholders",
  "components/popovers",
  "components/progress",
  "components/scrollspy",
  "components/spinners",
  "components/toasts",
  "components/tooltips",
  "utilities/api",
  "utilities/spacing",
  "utilities/colors",
];
check(
  "every page is built in every theme",
  pages.every((p) => names.every((n) => existsSync(join(site, n, p.url)))),
);
const slugs = new Set(pages.map((p) => p.slug));
const missing = required.filter((s) => !slugs.has(s));
check("required pages present", missing.length === 0, missing.join(", "));

console.log(failures ? `\n${failures} failure(s)` : "\nall checks passed");
process.exit(failures ? 1 : 0);
