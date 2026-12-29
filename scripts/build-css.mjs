// Compile scss/bitlariat.scss → dist/bitlariat.css and scss/bitlariat-themes.scss →
// dist/bitlariat-themes.css (+ .min.css, maps), and copy the theme fonts to dist/fonts/
import * as sass from "sass";
import { cpSync, mkdirSync, readFileSync, writeFileSync, watch } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "dist");

const silence = ["import", "global-builtin", "color-functions", "if-function"];

function build() {
  mkdirSync(outDir, { recursive: true });
  for (const [entry, name, style] of [
    ["bitlariat", "bitlariat.css", "expanded"],
    ["bitlariat", "bitlariat.min.css", "compressed"],
    ["bitlariat-themes", "bitlariat-themes.css", "expanded"],
    ["bitlariat-themes", "bitlariat-themes.min.css", "compressed"],
  ]) {
    const result = sass.compile(resolve(root, `scss/${entry}.scss`), {
      style,
      sourceMap: true,
      sourceMapIncludeSources: false,
      quietDeps: true,
      silenceDeprecations: silence,
      loadPaths: [resolve(root, "node_modules")],
    });
    const map = result.sourceMap;
    map.sources = map.sources.map((s) => s.replace(`file://${root}/`, "../"));
    writeFileSync(resolve(outDir, name), `${result.css}\n/*# sourceMappingURL=${name}.map */\n`);
    writeFileSync(resolve(outDir, `${name}.map`), JSON.stringify(map));
    const kb = (Buffer.byteLength(result.css) / 1024).toFixed(1);
    console.log(`dist/${name}  ${kb} kB`);
  }
  copyFonts();
}

// The stylesheet names each file; @fontsource supplies it with its OFL licence.
function copyFonts() {
  const fonts = resolve(outDir, "fonts");
  mkdirSync(fonts, { recursive: true });
  const css = readFileSync(resolve(outDir, "bitlariat-themes.css"), "utf8");
  for (const [, file] of css.matchAll(/url\("?fonts\/([\w-]+)\.woff2/g)) {
    const family = file.replace(/-latin-.*$/, "");
    const scope = file.includes("-wght-") ? "@fontsource-variable" : "@fontsource";
    const pkg = resolve(root, "node_modules", scope, family);
    cpSync(resolve(pkg, `files/${file}.woff2`), resolve(fonts, `${file}.woff2`));
    cpSync(resolve(pkg, "LICENSE"), resolve(fonts, `${family}.LICENSE.txt`));
  }
}

build();

if (process.argv.includes("--watch")) {
  console.log("watching scss/ …");
  watch(resolve(root, "scss"), { recursive: true }, () => {
    try {
      build();
    } catch (err) {
      console.error(err.message);
    }
  });
}
