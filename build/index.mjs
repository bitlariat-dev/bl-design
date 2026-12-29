// Builds that ship only the CSS a site uses.
//
//   import { build } from "@bitlariat/bootstrap/build";
//   build({ entry: "scss/site.scss", content: ["public"], out: "public/site.min.css",
//           themes: ["kaiju", "desert"], themesDir: "public/themes" });
//
// The entry compiles to one stylesheet and each theme to its own small file, so a
// page can load themes when it needs them. A rule is kept when its selector could
// match the content. A custom property or font is kept when a kept rule reads it.
import postcss from "postcss";
import parseSelector from "postcss-selector-parser";
import * as sass from "sass";
import { cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const modules = resolve(dirname(require.resolve("bootstrap/package.json")), "..");
const fontsource = (path) => resolve(root, "node_modules", path);

const sassOptions = {
  style: "compressed",
  quietDeps: true,
  silenceDeprecations: ["import", "global-builtin", "color-functions", "if-function"],
};

// --- What the content uses ---------------------------------------------------

const walk = (path) =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) =>
        name === "node_modules" || name.startsWith(".") ? [] : walk(join(path, name)),
      )
    : [path];

// HTML is read exactly: tags, attributes and their values. Scripts can build any
// name from strings, so every word in one counts as a class, tag, id or value.
export function scan(files) {
  const used = { tags: new Set(["html", "body"]), attrs: new Map(), words: new Set(), text: "" };

  for (const [name, source] of files) {
    if (!/\.html?$/.test(name)) {
      addWords(used, source);
      continue;
    }
    const markup = source
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi, (_, tag, code) => {
        addWords(used, code);
        return tag;
      });
    for (const [, tag, attrs] of markup.matchAll(
      /<([a-z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?|\s*\/)*)\s*>/gi,
    )) {
      used.tags.add(tag.toLowerCase());
      for (const [, key, a, b, c] of attrs.matchAll(
        /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g,
      )) {
        const value = a ?? b ?? c ?? "";
        if (!used.attrs.has(key.toLowerCase())) used.attrs.set(key.toLowerCase(), new Set());
        used.attrs.get(key.toLowerCase()).add(value);
        if (key === "style") used.text += `${value};`;
        // Inline handlers are scripts too
        if (/^on/i.test(key)) addWords(used, value);
      }
    }
  }
  if (used.tags.has("table")) used.tags.add("tbody");
  used.classes = new Set(
    [...(used.attrs.get("class") ?? [])].flatMap((v) => v.split(/\s+/)).filter(Boolean),
  );
  used.ids = used.attrs.get("id") ?? new Set();
  return used;
}

function addWords(used, source) {
  used.text += source;
  for (const [word] of source.matchAll(/[\w-]+/g)) used.words.add(word);
}

// Attributes that people and browsers change while the page is open
const LIVE = /^(aria-.*|open|hidden|disabled|readonly|required|checked|selected|popover)$/;

const attrTests = {
  "=": (value, want) => value === want,
  "^=": (value, want) => value.startsWith(want),
  "$=": (value, want) => value.endsWith(want),
  "*=": (value, want) => value.includes(want),
  "~=": (value, want) => value.split(/\s+/).includes(want),
  "|=": (value, want) => value === want || value.startsWith(`${want}-`),
};

function matcher(used, safelist) {
  const safe = (name) => safelist.some((s) => (s instanceof RegExp ? s.test(name) : s === name));

  const attribute = (node) => {
    const name = node.attribute.toLowerCase();
    if (LIVE.test(name)) return true;
    const values = used.attrs.get(name);
    const camel = name.replace(/^data-/, "").replace(/-(\w)/g, (_, c) => c.toUpperCase());
    const scripted = used.words.has(name) || (name.startsWith("data-") && used.words.has(camel));
    if (!values && !scripted) return false;
    if (!node.operator) return true;
    const insensitive = node.insensitive || name === "type";
    const fold = (s) => (insensitive ? s.toLowerCase() : s);
    const test = attrTests[node.operator];
    const candidates = [...(values ?? []), ...(scripted ? used.words : [])];
    return candidates.some((v) => test(fold(v), fold(node.value)));
  };

  // Could this selector match something in the content?
  const possible = (selector) =>
    selector.nodes.every((node) => {
      switch (node.type) {
        case "class":
          return used.classes.has(node.value) || used.words.has(node.value) || safe(node.value);
        case "id":
          return used.ids.has(node.value) || used.words.has(node.value) || safe(node.value);
        case "tag": {
          const tag = node.value.toLowerCase();
          return /^[\d.]+%$|^(from|to)$/.test(tag) || used.tags.has(tag) || used.words.has(tag);
        }
        case "attribute":
          return attribute(node);
        case "pseudo":
          // `:not()` never rules a match out here
          return /^:(is|where|has|matches|-webkit-any|-moz-any)$/.test(node.value)
            ? node.nodes.some(possible)
            : true;
        default:
          return true;
      }
    });
  return possible;
}

// --- Trimming ----------------------------------------------------------------

const VAR = /--[\w-]+/g;

// Trims several stylesheets as one page: a property set in a theme file stays when
// the main stylesheet reads it. Returns the trimmed CSS under the same names.
export function trim(stylesheets, used, { safelist = [] } = {}) {
  const possible = matcher(used, safelist);
  const roots = Object.entries(stylesheets).map(([name, css]) => [name, postcss.parse(css)]);

  for (const [, sheet] of roots) {
    sheet.walkRules((rule) => {
      if (/keyframes$/.test(rule.parent.name ?? "")) return;
      const list = parseSelector().astSync(rule.selector);
      const keep = list.nodes.filter(possible);
      if (!keep.length) rule.remove();
      else if (keep.length < list.nodes.length) {
        rule.selector = keep.map((s) => s.toString().trim()).join(",");
      }
    });
  }

  // Custom properties: start from what ordinary declarations read, then follow
  // the properties those properties read.
  const readers = new Map();
  const live = new Set(used.text.match(VAR));
  const queue = [...live];
  const read = (value) => {
    for (const name of value.match(VAR) ?? []) {
      if (!live.has(name)) {
        live.add(name);
        queue.push(name);
      }
    }
  };
  for (const [, sheet] of roots) {
    sheet.walkDecls((decl) => {
      if (!decl.prop.startsWith("--")) read(decl.value);
      else if (decl.value.includes("--")) {
        if (!readers.has(decl.prop)) readers.set(decl.prop, []);
        readers.get(decl.prop).push(decl.value);
      }
    });
    // Container style queries and registered properties
    sheet.walkAtRules((rule) => read(rule.params));
  }
  while (queue.length) for (const value of readers.get(queue.pop()) ?? []) read(value);

  let values = used.text;
  for (const [, sheet] of roots) {
    sheet.walkDecls(/^--/, (decl) => {
      if (!live.has(decl.prop)) decl.remove();
    });
    sheet.walkDecls((decl) => {
      if (decl.parent.name !== "font-face") values += ` ${decl.value}`;
    });
  }
  for (const [, sheet] of roots) {
    sheet.walkAtRules(/^(-webkit-)?keyframes$/, (rule) => {
      if (!new RegExp(`(^|[^\\w-])${rule.params}(?![\\w-])`).test(values)) rule.remove();
    });
    sheet.walkAtRules("font-face", (rule) => {
      const family = rule.nodes.find((d) => d.prop === "font-family").value;
      if (!values.includes(family.replace(/["']/g, ""))) rule.remove();
    });
    let empty;
    do {
      empty = 0;
      sheet.walk((node) => {
        if (node.nodes && !node.nodes.length && node.type !== "root") {
          node.remove();
          empty++;
        }
      });
    } while (empty);
  }
  return Object.fromEntries(roots.map(([name, sheet]) => [name, sheet.toString()]));
}

// --- Building ----------------------------------------------------------------

export function compileTheme(name, fontPath = "fonts") {
  const source = `$bl-themes: ("${name}",);
$bl-theme-part: "regions";
$bl-font-path: "${fontPath}";
@import "bitlariat-themes";`;
  return sass.compileString(source, {
    ...sassOptions,
    loadPaths: [resolve(root, "scss"), modules],
  }).css;
}

function copyFonts(css, dir) {
  for (const [, file] of css.matchAll(/fonts\/([\w-]+)\.woff2/g)) {
    const family = file.replace(/-latin-.*$/, "");
    const scope = file.includes("-wght-") ? "@fontsource-variable" : "@fontsource";
    mkdirSync(dir, { recursive: true });
    cpSync(fontsource(`${scope}/${family}/files/${file}.woff2`), join(dir, `${file}.woff2`));
    cpSync(fontsource(`${scope}/${family}/LICENSE`), join(dir, `${family}.LICENSE.txt`));
  }
}

/**
 * @param {object} options
 * @param {string} options.entry      Sass file that imports bl-design
 * @param {string} options.out        where the main stylesheet goes
 * @param {string[]} options.content  HTML and JS files, or folders of them
 * @param {string[]} [options.themes]     named themes, each built to its own file
 * @param {string} [options.themesDir]    folder for the theme files and fonts
 * @param {(string|RegExp)[]} [options.safelist]  classes and ids to keep regardless
 * @param {string[]} [options.loadPaths]  extra Sass load paths
 */
export function build({
  entry,
  out,
  content,
  themes = [],
  themesDir = join(dirname(out), "themes"),
  safelist = [],
  loadPaths = [],
}) {
  const files = content.flatMap(walk).filter((f) => /\.(html?|m?js|jsx|tsx?|vue|svelte)$/.test(f));
  if (!files.length) throw new Error(`No HTML or JS in ${content.join(", ")}`);
  const used = scan(files.map((f) => [f, readFileSync(f, "utf8")]));

  const { css } = sass.compile(entry, { ...sassOptions, loadPaths: [...loadPaths, modules] });
  const compiled = { [out]: css };
  for (const name of themes) compiled[join(themesDir, `${name}.css`)] = compileTheme(name);

  const trimmed = trim(compiled, used, { safelist });
  const report = [];
  for (const [file, text] of Object.entries(trimmed)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${text}\n`);
    report.push({ file, from: gzipSync(compiled[file]).length, to: gzipSync(text).length });
  }
  if (themes.length) copyFonts(Object.values(trimmed).join(""), join(themesDir, "fonts"));
  return report;
}
