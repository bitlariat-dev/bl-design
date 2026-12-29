#!/usr/bin/env node
// bl-build --entry=scss/site.scss --out=public/site.min.css --content=public --themes=kaiju,desert
import { parseArgs } from "node:util";
import { build } from "./index.mjs";

const { values } = parseArgs({
  options: {
    entry: { type: "string" },
    out: { type: "string" },
    content: { type: "string", multiple: true },
    themes: { type: "string" },
    "themes-dir": { type: "string" },
    safelist: { type: "string" },
    "load-path": { type: "string", multiple: true },
  },
});
if (!values.entry || !values.out || !values.content) {
  console.error("Usage: bl-build --entry=site.scss --out=site.css --content=public [--themes=a,b]");
  console.error("       [--themes-dir=public/themes] [--safelist=class,class] [--load-path=dir]");
  process.exit(1);
}

const list = (value) => value?.split(",").filter(Boolean) ?? [];
const report = build({
  entry: values.entry,
  out: values.out,
  content: values.content,
  themes: list(values.themes),
  themesDir: values["themes-dir"],
  safelist: list(values.safelist),
  loadPaths: values["load-path"],
});
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
for (const { file, from, to } of report) console.log(`${file}  ${kb(to)} gzipped, was ${kb(from)}`);
