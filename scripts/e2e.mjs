// Interaction checks against the built docs, driven through the locally
// installed Google Chrome (no bundled browser). `npm run e2e`.
// Every check proves a no-JS component works by clicking it, with the page's
// own JavaScript disabled, so nothing can cheat.
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = `file://${root}/docs/site`;
const chrome = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find(existsSync);
if (!chrome) {
  console.log("no Chrome found — skipping e2e");
  process.exit(0);
}

mkdirSync("/tmp/blshots", { recursive: true });
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const ctx = await browser.newContext({
  javaScriptEnabled: false,
  viewport: { width: 1280, height: 900 },
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const overflow = async () =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const isOpen = (sel) =>
  page.evaluate((s) => document.querySelector(s)?.matches(":popover-open"), sel);
const visible = (sel) => page.locator(sel).first().isVisible();

console.log("layout");
for (const [w, url] of [
  [1280, "/index.html"],
  [420, "/index.html"],
  [420, "/components/modal.html"],
  [420, "/components/navbar.html"],
  [820, "/utilities/spacing.html"],
  [390, "/content/icons.html"],
  [420, "/customize/theming.html"],
]) {
  await page.setViewportSize({ width: w, height: 900 });
  await page.goto(`${site}${url}`);
  check(
    `no horizontal overflow at ${w}px: ${url}`,
    (await overflow()) <= 0,
    `${await overflow()}px`,
  );
}
await page.setViewportSize({ width: 1280, height: 900 });

console.log("color mode toggle");
// The docs fade between modes; reduced motion turns that off so colors can be read at once.
await page.emulateMedia({ reducedMotion: "reduce" });
await page.goto(`${site}/customize/color-modes.html`);
const bodyBg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
await page.click('label[for="docs-cm-dark"]');
check("dark radio forces dark", (await bodyBg()) === "rgb(18, 18, 18)", await bodyBg());
await page.click('label[for="docs-cm-light"]');
check("light radio forces light", (await bodyBg()) === "rgb(255, 255, 255)", await bodyBg());
await page.emulateMedia({ colorScheme: "dark" });
check("light radio overrides OS dark", (await bodyBg()) === "rgb(255, 255, 255)", await bodyBg());
await page.click('label[for="docs-cm-auto"]');
check("auto follows OS dark", (await bodyBg()) === "rgb(18, 18, 18)", await bodyBg());
await page.emulateMedia({ colorScheme: "light" });
check("auto follows OS light", (await bodyBg()) === "rgb(255, 255, 255)", await bodyBg());
await page.emulateMedia({ reducedMotion: "no-preference" });

console.log("modal");
await page.goto(`${site}/components/modal.html`);
await page.click('button[popovertarget="modal-demo"]');
await page.waitForTimeout(300);
await page.screenshot({ path: "/tmp/blshots/e2e-modal.png" });
check("popover modal opens", await isOpen("#modal-demo"));
check("modal dialog visible", await visible("#modal-demo .modal-content"));
await page.keyboard.press("Escape");
check("Escape closes modal", !(await isOpen("#modal-demo")));
await page.click('button[popovertarget="modal-demo"]');
await page.mouse.click(5, 5);
check("light-dismiss closes modal", !(await isOpen("#modal-demo")));
await page.goto(`${site}/components/modal.html#modal-target`);
check(":target modal visible", await visible("#modal-target .modal-content"));

console.log("dropdown");
await page.goto(`${site}/components/dropdowns.html`);
const dd = page.locator("details.dropdown").first();
await dd.locator("summary").click();
check("<details> dropdown opens", await dd.evaluate((d) => d.open));
check("menu visible", await dd.locator(".dropdown-menu").isVisible());
await dd.locator("summary").click();
check("<details> dropdown closes", !(await dd.evaluate((d) => d.open)));
const popTrigger = page.locator("button.dropdown-toggle[popovertarget]").first();
if (await popTrigger.count()) {
  const id = await popTrigger.getAttribute("popovertarget");
  await popTrigger.click();
  check("popover dropdown opens", await isOpen(`#${id}`));
  await page.mouse.click(5, 5);
  check("popover dropdown light-dismisses", !(await isOpen(`#${id}`)));
}

console.log("tabs");
await page.goto(`${site}/components/navs-tabs.html`);
const tabs = page.locator(".tabs").first();
const panes = tabs.locator(":scope > .tab-content > .tab-pane");
const labels = tabs.locator(":scope > .nav > .nav-item > label.nav-link");
check("first pane shown initially", await panes.nth(0).isVisible());
check("second pane hidden initially", !(await panes.nth(1).isVisible()));
await labels.nth(1).click();
check("clicking second tab shows second pane", await panes.nth(1).isVisible());
check("first pane hidden after switch", !(await panes.nth(0).isVisible()));
await labels.nth(1).focus();
await page.keyboard.press("ArrowRight");
check("arrow key moves to third pane", await panes.nth(2).isVisible());

console.log("accordion");
await page.goto(`${site}/components/accordion.html`);
const acc = page.locator(".accordion").first();
const items = acc.locator("details.accordion-item");
const openCount = async () => items.evaluateAll((els) => els.filter((e) => e.open).length);
await items.nth(1).locator("summary").click();
check(
  "exclusive accordion keeps exactly one open",
  (await openCount()) === 1,
  `${await openCount()} open`,
);
check("second item is the open one", await items.nth(1).evaluate((d) => d.open));

console.log("offcanvas");
await page.goto(`${site}/components/offcanvas.html`);
const ocBtn = page.locator(".docs-content button[popovertarget^='offcanvas']").first();
const ocId = await ocBtn.getAttribute("popovertarget");
await ocBtn.click();
await page.waitForTimeout(400);
check("offcanvas opens", await isOpen(`#${ocId}`));
check("offcanvas visible", await visible(`#${ocId} .offcanvas-body`));
await page.screenshot({ path: "/tmp/blshots/e2e-offcanvas.png" });
const ocBox = await page.locator(`#${ocId}`).boundingBox();
check(
  "offcanvas panel on screen",
  ocBox && ocBox.x >= 0 && ocBox.x < 1280 && ocBox.width > 100,
  JSON.stringify(ocBox),
);
await page.keyboard.press("Escape");
check("Escape closes offcanvas", !(await isOpen(`#${ocId}`)));

console.log("navbar");
await page.setViewportSize({ width: 420, height: 900 });
await page.goto(`${site}/components/navbar.html`);
const nav = page
  .locator("nav.navbar")
  .filter({ has: page.locator(".navbar-toggler-check") })
  .first();
const collapse = nav.locator(".navbar-collapse").first();
check("navbar collapsed on phone", !(await collapse.isVisible()));
await nav.locator("label.navbar-toggler").first().click();
check("toggler expands navbar", await collapse.isVisible());
await page.setViewportSize({ width: 1280, height: 900 });

console.log("alert");
await page.goto(`${site}/components/alerts.html`);
const alert = page.locator("dialog.alert").first();
check("dismissible alert visible", await alert.isVisible());
await alert.locator("form[method=dialog] button").click();
check("form method=dialog dismisses alert", !(await alert.isVisible()));

console.log("toast");
await page.goto(`${site}/components/toasts.html`);
const toastBtn = page.locator('.docs-content button[popovertargetaction="show"]').first();
const toastId = await toastBtn.getAttribute("popovertarget");
await toastBtn.click();
check("toast shows", await isOpen(`#${toastId}`));
await page.locator(`#${toastId} [popovertargetaction="hide"]`).first().click();
check("toast close button hides", !(await isOpen(`#${toastId}`)));

console.log("tooltip");
await page.goto(`${site}/components/tooltips.html`);
const tip = page.locator('[data-bs-toggle="tooltip"]').first();
const tipOpacity = () => tip.evaluate((el) => getComputedStyle(el, "::after").opacity);
check("tooltip hidden at rest", (await tipOpacity()) === "0");
await tip.hover();
await page.waitForTimeout(250);
check("tooltip shows on hover", (await tipOpacity()) !== "0");

console.log("popover");
await page.goto(`${site}/components/popovers.html`);
const popId = await page.evaluate(() => {
  for (const b of document.querySelectorAll(".docs-content button[popovertarget]")) {
    const t = document.getElementById(b.getAttribute("popovertarget"));
    if (t && t.classList.contains("popover") && (t.dataset.bsPlacement ?? "top") === "top")
      return t.id;
  }
  return null;
});
const popTrig = page.locator(`button[popovertarget="${popId}"]`).first();
await popTrig.click();
await page.waitForTimeout(200);
check("popover opens", await isOpen(`#${popId}`));
await page.screenshot({ path: "/tmp/blshots/e2e-popover.png" });
const near = await page.evaluate(
  ([b, p]) => {
    const r1 = document.querySelector(b).getBoundingClientRect();
    const r2 = document.getElementById(p).getBoundingClientRect();
    const dx = Math.abs(r1.x + r1.width / 2 - (r2.x + r2.width / 2));
    const dy = Math.min(Math.abs(r1.top - r2.bottom), Math.abs(r2.top - r1.bottom));
    return { dx, dy, supportsAnchor: CSS.supports("position-area: top") };
  },
  [`button[popovertarget="${popId}"]`, popId],
);
check(
  "popover anchored to its button (where anchor positioning exists)",
  !near.supportsAnchor || (near.dx < 40 && near.dy < 24),
  JSON.stringify(near),
);

console.log("validation");
await page.goto(`${site}/forms/validation.html`);
const req = page.locator("form input[required]").first();
await req.fill("x");
await req.fill("");
await req.blur();
const invalidColor = await req.evaluate((el) => el.matches(":user-invalid"));
check(":user-invalid fires after interaction", invalidColor);

console.log("carousel");
await page.goto(`${site}/components/carousel.html`);
const track = page.locator(".carousel-inner").first();
const snap = await track.evaluate((el) => getComputedStyle(el).scrollSnapType);
check("carousel track snaps", /mandatory/.test(snap), snap);

console.log("dark mode primary");
await page.goto(`${site}/components/buttons.html`);
await page.emulateMedia({ colorScheme: "dark" });
await page.waitForTimeout(300);
const btn = await page
  .locator(".docs-content .btn-primary")
  .first()
  .evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
check(
  "dark .btn-primary is off-white with black text",
  btn[0] === "rgb(230, 230, 230)" && btn[1] === "rgb(0, 0, 0)",
  btn.join(),
);
await page.emulateMedia({ colorScheme: "light" });

console.log("named themes");
// Put one sample of the components in every region, in every other region, and
// compare each computed colour, font and corner with the same region on its own.
await page.emulateMedia({ reducedMotion: "reduce" });
await page.goto(`${site}/themes/overview.html`);
const nesting = () =>
  page.evaluate(() => {
    const hues = ["primary", "secondary", "success", "danger", "warning", "info", "light", "dark"];
    const each = (f) => hues.map(f).join("");
    const sample = `<h3>H</h3><p>Text <a href="#">link</a> <code>c</code> <kbd>k</kbd> <mark>m</mark> <small class="text-body-secondary">s</small></p>
      ${each((h) => `<button class="btn btn-${h}">b</button><button class="btn btn-outline-${h}">b</button><span class="badge text-bg-${h}">b</span><a href="#" class="link-${h}">l</a><p class="text-${h} border border-${h} bg-${h}-subtle">t</p><p class="text-${h}-emphasis bg-${h}">t</p><div class="alert alert-${h}">a <a class="alert-link" href="#">l</a><button class="btn-close"></button></div><table class="table table-striped"><tr class="table-${h}"><td>1</td></tr><tr><td>1</td></tr></table><a href="#" class="list-group-item list-group-item-${h}">i</a>`)}
      <button class="btn btn-link">b</button><input class="btn-check" type="checkbox" checked><label class="btn btn-outline-primary">b</label>
      <input class="form-control" placeholder="p"><input class="form-control is-valid"><input class="form-control is-invalid"><div class="invalid-tooltip">t</div><div class="valid-feedback">f</div>
      <select class="form-select"><option>o</option></select><select class="form-select is-invalid"><option>o</option></select>
      <input class="form-check-input" type="checkbox" checked><input class="form-check-input" type="checkbox"><input class="form-check-input" type="radio" checked>
      <div class="form-switch"><input class="form-check-input" type="checkbox" checked><input class="form-check-input" type="checkbox"></div><input type="range" class="form-range"><span class="input-group-text">x</span>
      <ul class="nav nav-pills"><li><a class="nav-link active">a</a></li><li><a class="nav-link">a</a></li></ul><ul class="nav nav-tabs"><li><a class="nav-link active">a</a></li></ul>
      <nav class="navbar"><a class="navbar-brand">b</a><button class="navbar-toggler"><span class="navbar-toggler-icon"></span></button></nav>
      <ul class="pagination"><li class="page-item active"><a class="page-link">1</a></li><li class="page-item disabled"><a class="page-link">1</a></li></ul>
      <div class="accordion"><details class="accordion-item" open><summary class="accordion-button">s</summary></details><details class="accordion-item"><summary class="accordion-button">s</summary></details></div>
      <ul class="list-group"><li class="list-group-item active">a</li><li class="list-group-item">a</li></ul><div class="progress"><div class="progress-bar">1</div></div>
      <div class="card shadow"><div class="card-header">h</div><div class="card-body"><h5 class="card-title">t</h5></div></div>
      <ul class="dropdown-menu show position-static"><li><h6 class="dropdown-header">h</h6></li><li><a class="dropdown-item active">a</a></li></ul>
      <div class="toast show"><div class="toast-header">t</div></div><div class="popover position-static"><h3 class="popover-header">h</h3></div><button data-bs-toggle="tooltip" data-bs-title="t">t</button>
      <div class="theme-edge"></div><div class="theme-pattern">p</div><i style="color:var(--color-accent-fg);background:var(--color-accent);border-radius:var(--radius-lg)">t</i>`;
    const props =
      "color backgroundColor backgroundImage borderTopColor borderTopWidth borderLeftWidth borderTopLeftRadius boxShadow fontFamily fontSize fontWeight textTransform letterSpacing fontVariantNumeric textDecorationColor filter colorScheme".split(
        " ",
      );
    const names = ["kaiju", "desert", "lakehouse", "constructionzone", "spreadsheet", "lunchtime"];
    const all = names.flatMap((n) => [`${n}-light`, `${n}-dark`, `${n}-auto`]);
    // The baseline does not paint its own box, so it carries Bootstrap's classes
    const open = (t) => `<div data-bs-theme="${t}" class="bg-body text-body">`;
    const host = document.querySelector("#docs-main");
    const read = (chain) => {
      host.innerHTML = `${chain.map(open).join("")}<div id="probe">${sample}</div>`;
      return [...document.querySelectorAll("#probe, #probe *")].flatMap((el) =>
        [null, "::before", "::after"].flatMap((pseudo) => {
          const cs = getComputedStyle(el, pseudo);
          if (pseudo && cs.content === "none") return [];
          return props.map((p) => `${el.tagName}.${el.className}${pseudo || ""} ${p}: ${cs[p]}`);
        }),
      );
    };
    const wrong = new Map();
    let regions = 0;
    const distinct = new Set();
    for (const inner of [...all, "light", "dark"]) {
      const alone = read([inner]);
      distinct.add(alone.join());
      const outers = [...all.map((o) => [o]), ["light"], ["dark"]];
      outers.push(["dark", "desert-dark", "light", "spreadsheet-light", "kaiju-dark"]);
      for (const outer of outers) {
        regions++;
        const nested = read([...outer, inner]);
        nested.forEach((v, i) => {
          if (v !== alone[i])
            wrong.set(`${outer.join(" > ")} > ${inner}: ${v} (alone: ${alone[i]})`, 1);
        });
      }
    }
    return {
      regions,
      distinct: distinct.size,
      probes: read(["light"]).length,
      wrong: [...wrong.keys()],
    };
  });
for (const colorScheme of ["light", "dark"]) {
  await page.emulateMedia({ colorScheme });
  const { regions, distinct, probes, wrong } = await nesting();
  check(
    `${regions} nestings match the region on its own, ${probes} values each (OS ${colorScheme})`,
    wrong.length === 0,
    `${wrong.length} differ, e.g. ${wrong.slice(0, 6).join(" | ")}`,
  );
  // 12 pinned modes and 2 baseline ones; each -auto equals one of its pair
  check(`every mode looks different (OS ${colorScheme})`, distinct === 14, `${distinct}`);
}
await page.emulateMedia({ colorScheme: "light" });
await page.goto(`${site}/kaiju/components/buttons.html`);
check("themed docs page uses the theme", (await bodyBg()) === "rgb(223, 233, 230)", await bodyBg());
await page.click('label[for="docs-cm-dark"]');
check("toggle darkens an -auto root", (await bodyBg()) === "rgb(7, 20, 23)", await bodyBg());
await page.emulateMedia({ colorScheme: "dark" });
await page.click('label[for="docs-cm-light"]');
check("toggle lightens it on a dark OS", (await bodyBg()) === "rgb(223, 233, 230)", await bodyBg());
await page.emulateMedia({ colorScheme: "light" });
await page.click('button[popovertarget="docs-theme-menu"]');
await page.click("#docs-theme-menu >> text=Desert");
check("theme menu keeps the page", page.url().endsWith("/desert/components/buttons.html"));
await page.click(".docs-content a[href$='.html'] >> nth=0");
check("theme survives navigation", page.url().includes("/desert/"), page.url());
for (const name of [
  "kaiju",
  "desert",
  "lakehouse",
  "constructionzone",
  "spreadsheet",
  "lunchtime",
]) {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${site}/${name}/themes/${name}.html`);
  check(
    `no horizontal overflow at 390px: ${name}`,
    (await overflow()) <= 0,
    `${await overflow()}px`,
  );
}
await page.setViewportSize({ width: 1280, height: 900 });
await page.emulateMedia({ reducedMotion: "no-preference" });

console.log("theme pages");
await page.emulateMedia({ reducedMotion: "reduce" });
{
  const names = ["kaiju", "desert", "lakehouse", "constructionzone", "spreadsheet", "lunchtime"];
  const paint = (sel) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => {
        const cs = getComputedStyle(el);
        return [cs.backgroundColor, cs.color, cs.fontFamily].join(" ");
      });
  const wrong = [];
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    const chrome = {};
    const own = {};
    for (const t of ["", ...names]) {
      await page.goto(`${site}/${t && `${t}/`}index.html`);
      chrome[t] = await paint(".docs-navbar");
      own[t] = await paint("body");
    }
    for (const t of ["", ...names])
      for (const n of names) {
        await page.goto(`${site}/${t && `${t}/`}themes/${n}.html`);
        if ((await paint(".docs-navbar")) !== chrome[t]) wrong.push(`${t} chrome on ${n}`);
        if ((await paint(".docs-page")) !== own[n]) wrong.push(`${n} content in ${t}`);
      }
  }
  check(
    "content keeps its theme, chrome keeps the reader's, all pairs",
    !wrong.length,
    wrong.slice(0, 6).join("; "),
  );
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
}

console.log("focus");
await page.goto(`${site}/components/buttons.html`);
await page.keyboard.press("Tab");
await page.keyboard.press("Tab");
const ring = await page.evaluate(() => {
  const el = document.activeElement;
  const cs = getComputedStyle(el);
  return cs.boxShadow !== "none" || (cs.outlineStyle !== "none" && cs.outlineWidth !== "0px");
});
check("keyboard focus is visible", ring);

console.log("bootstrap js compatibility");
const jsCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const jp = await jsCtx.newPage();
jp.on("pageerror", (e) => errors.push(`compat: ${e.message}`));
await jp.goto(`file://${root}/test/compat.html`);
await jp.click('[data-bs-target="#c1"]');
await jp.waitForTimeout(450);
check("JS collapse opens", await jp.locator("#c1").isVisible());
await jp.click("#dd1");
check("JS dropdown opens", await jp.locator("#dd1 + .dropdown-menu").isVisible());
await jp.keyboard.press("Escape");
await jp.click("#m1-open");
await jp.waitForTimeout(450);
check("JS modal opens", await jp.locator("#m1 .modal-content").isVisible());
const mOpacity = await jp.locator("#m1").evaluate((el) => getComputedStyle(el).opacity);
check("JS modal fully opaque", mOpacity === "1", mOpacity);
await jp.mouse.click(5, 450);
await jp.waitForTimeout(450);
check("JS modal closes on backdrop click", !(await jp.locator("#m1 .modal-content").isVisible()));
await jp.click("#t2");
await jp.waitForTimeout(250);
check(
  "JS tabs switch",
  (await jp.locator("#p2").isVisible()) && !(await jp.locator("#p1").isVisible()),
);
await jp.hover("#tip1");
await jp.waitForTimeout(300);
check("JS tooltip shows", (await jp.locator(".tooltip").count()) === 1);
const cssTip = await jp.locator("#tip1").evaluate((el) => getComputedStyle(el, "::after").display);
check("CSS tooltip steps aside for JS tooltip", cssTip === "none", cssTip);
await jp.mouse.move(1200, 880);
await jp.click("#oc1-open");
await jp.waitForTimeout(450);
const ocx = await jp.locator("#oc1").boundingBox();
check("JS offcanvas slides in", ocx && ocx.x === 0, JSON.stringify(ocx));
await jp.keyboard.press("Escape");
await jp.waitForTimeout(450);
const before = await jp.locator("#car1 .carousel-item.active").innerText();
await jp.click("#car1 .carousel-control-next");
await jp.waitForTimeout(900);
const after = await jp.locator("#car1 .carousel-item.active").innerText();
check(
  "JS carousel slides",
  before !== after && (await jp.locator("#car1 .carousel-item.active").isVisible()),
  `${before} -> ${after}`,
);
await jsCtx.close();

console.log("theme fade");
{
  // Transitions between documents need a real origin, so serve the docs
  const port = 4197;
  const server = spawn(process.execPath, [resolve(root, "scripts/serve-docs.mjs")], {
    env: { ...process.env, PORT: port },
  });
  await new Promise((done) => server.stdout.once("data", done));
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const fade = await browser.newContext({ reducedMotion });
    await fade.addInitScript(() =>
      addEventListener("pagereveal", (e) => (window.faded = Boolean(e.viewTransition))),
    );
    const fp = await fade.newPage();
    await fp.goto(`http://localhost:${port}/kaiju/components/buttons.html`);
    await fp.click('button[popovertarget="docs-theme-menu"]');
    await fp.click("#docs-theme-menu >> text=Lunchtime");
    await fp.waitForURL("**/lunchtime/components/buttons.html");
    await fp.waitForFunction(() => "faded" in window);
    const faded = await fp.evaluate(() => window.faded);
    if (reducedMotion === "reduce") check("no fade with reduced motion", !faded);
    else check("theme menu cross-fades", faded);
    await fade.close();
  }
  server.kill();
}

console.log("popover hygiene");
await page.goto(`${site}/components/popovers.html`);
check("closed popovers are display:none", !(await page.locator("#popovers-demo").isVisible()));

check("no page errors", errors.length === 0, errors.join("; "));
await browser.close();
console.log(failures ? `\n${failures} failure(s)` : "\nall e2e checks passed");
process.exit(failures ? 1 : 0);
