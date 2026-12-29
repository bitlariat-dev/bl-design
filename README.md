# Bitlariat

A neutral baseline design system built on Bootstrap 5.3. It ships CSS only.

- Black and white, plain hues, square corners, system fonts, generic mask icons.
- No JavaScript. Bootstrap's JS components are rebuilt on native HTML: `<details>`, `<dialog>`, the Popover API, radios, `:target`, `:has()` and scroll snap.
- Upstream compatible. Every Bootstrap class and `--bs-*` custom property exists, the prefix is still `bs-`, and Bootstrap's own JS still works if a theme loads it.
- Built for themes. Every variable is `!default`. Themes add colours, fonts, icons, scripts, frameworks or canvas/WebGL on top.
- Accessible defaults: solid two-ring focus, forced-colors support, reduced motion, 4.5:1 text tokens in both colour modes (tested).
- Light on low-end devices: one stylesheet, about 42 kB gzipped, no font files, no remote requests, no `backdrop-filter`.

Target browsers are current evergreen releases (last two versions of Chrome, Edge, Firefox, Safari).

## Use

```bash
npm install @bitlariat/bootstrap bootstrap@5.3.9
```

```html
<link rel="stylesheet" href="node_modules/@bitlariat/bootstrap/dist/bitlariat.min.css">
```

Theme on top of it with Sass. Put `node_modules` on the load path.

```scss
$primary: #e10600;
$bl-radius: 0.375rem;
$bl-theme-colors: ("brand": #e10600);
@import "@bitlariat/bootstrap/scss/bitlariat";
```

See `docs/src/pages/customize/theming.html` for the full list of switches.

## Named themes

`dist/bitlariat-themes.css` adds `kaiju`, `desert`, `lakehouse`, `constructionzone`, `spreadsheet` and `pizzatime`. Load it after the baseline, then set `data-bs-theme="kaiju-light"`, `-dark` or `-auto` on any element. Regions nest in any order. Theme fonts (OFL) are in `dist/fonts/` and load only when used.

## Trimmed builds

`bl-build` ships only the CSS your pages use, and each named theme as its own small file to load on demand.

```bash
npx bl-build --entry=scss/site.scss --out=public/site.min.css --content=public --themes=kaiju,desert
```

See `docs/src/pages/customize/trimmed-builds.html`.

## Develop

```bash
npm install
npm run build      # dist/bitlariat.css, .min.css, and docs/site/
npm run serve      # docs (one copy per theme) at http://localhost:4173/
npm test           # CSS, contrast, upstream-compat and docs checks
npm run e2e        # clicks every no-JS component in headless Chrome, plus Bootstrap JS compat
npm run check      # format, lint, build, test, e2e
```

## Deploy

A push to `master` runs `cloudbuild.yaml` through the Cloud Build trigger `deploy-design` (Google project `midyear-lattice-517806-d9`). It builds, tests and publishes `docs/site/` to the Firebase Hosting site `bitlariat-design` in the project `bitlariat-site`.

## Layout

- `scss/bitlariat.scss` is the entry. It imports upstream Bootstrap Sass from `node_modules/bootstrap` and layers Bitlariat's files around it.
- `scss/_palette.scss`, `_variables.scss`, `_variables-dark.scss` hold the defaults.
- `scss/_maps.scss` is the `$bl-theme-colors` extension point.
- `scss/_tokens.scss` emits the `--color-*`, `--space-*`, `--radius-*` token layer and the dark-mode primary flip.
- `scss/_schemes.scss` and `scss/components/_themed.scss` move component colours into variables, so nested `data-bs-theme` regions work.
- `scss/bitlariat-themes.scss` and `scss/themes/` are the named themes.
- `build/` is the trimming build, used by `bl-build`.
- `scss/components/` replaces each Bootstrap JS plugin with CSS.
- `scss/_icons.scss` and `scss/_a11y.scss` are the generic icon set and the accessibility layer.
- `docs/src/` is the docs source. `docs/src/README.md` explains the page format.
- `test/compat.html` is upstream markup with Bootstrap's bundle, used by the e2e suite.
