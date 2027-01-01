// Run from the blog root after node _studio/build.js. No live account or network.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const root = path.resolve("_site");
const origin = "http://localhost:4567";
const { posts } = JSON.parse(fs.readFileSync("_site/catalog.json", "utf8"));
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
try {
  const context = await browser.newContext({ baseURL: origin, colorScheme: "light" });
  context.on("page", page => {
    page.setDefaultTimeout(7500);
    page.on("pageerror", error => errors.push(error.message));
  });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/mock/")) {
      return route.fulfill({ json: { expires: Date.now() + 3600000, drafts: [], items: [] } });
    }
    const file = path.resolve(root, "." + decodeURIComponent(url.pathname) +
      (url.pathname.endsWith("/") ? "index.html" : ""));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file))
      return route.fulfill({ status: 404, body: "missing" });
    if (file.endsWith(".html")) return route.fulfill({
      contentType: "text/html",
      body: fs.readFileSync(file, "utf8").replace(/data-api="[^"]*"/, 'data-api="/mock"'),
    });
    return route.fulfill({ path: file });
  });
  const p = await context.newPage();
  const toggle = p.locator(".themeToggle:visible");
  async function verify(page, mode) {
    await page.waitForSelector('html[data-theme="' + mode + '"]');
    const button = page.locator(".themeToggle:visible");
    await button.waitFor();
    assert.equal(await button.getAttribute("aria-pressed"), String(mode === "dark"));
    assert.equal(await page.locator("#top").evaluate(el => getComputedStyle(el).backgroundColor),
      mode === "dark" ? "rgb(27, 25, 31)" : "rgb(255, 254, 253)");
  }
  async function layout(key, width) {
    await p.setViewportSize({ width, height: 850 });
    await p.evaluate(() => document.fonts.ready);
    if (process.env.THEME_SHOTS) {
      fs.mkdirSync("_lab/theme", { recursive: true });
      await p.screenshot({ path: "_lab/theme/" + key + width + ".png" });
    }
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "Horizontal overflow at " + key + width);
    const box = await toggle.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= width, key + width);
  }

  await p.goto("/");
  await p.waitForSelector(".card");
  await verify(p, "light");
  await layout("light", 390);
  await p.emulateMedia({ colorScheme: "dark" });
  await verify(p, "dark");
  await toggle.click();
  await verify(p, "light");
  await p.reload();
  await verify(p, "light");
  await toggle.focus();
  await p.keyboard.press("Enter");
  await verify(p, "dark");
  await p.emulateMedia({ colorScheme: "light" });
  await p.waitForSelector(".card");
  for (const width of [320, 390, 780, 781, 1366]) await layout("home", width);
  const tab = await context.newPage();
  await tab.goto("/tags/");
  await verify(tab, "dark");
  await tab.locator(".themeToggle:visible").click();
  await verify(p, "light");
  await toggle.click();
  await verify(tab, "dark");
  await tab.close();
  async function pinnedShelf(width, height, bottom = false) {
    await p.setViewportSize({ width, height });
    await p.evaluate(bottom => scrollTo(0, bottom ? document.documentElement.scrollHeight : 700), bottom);
    await p.waitForFunction(() => scrollY > 200);
    const cover = await p.locator(".homeBanner").boundingBox();
    const folders = await p.locator(".folders").boundingBox();
    assert.equal(cover.y, 0);
    assert(cover.height > 60 && cover.height <= height * .31 + 8);
    assert(Math.abs(folders.y - cover.height) < 1, "Folders must pin directly under the banner");
    if (process.env.THEME_SHOTS)
      await p.screenshot({ path: "_lab/theme/" + (bottom ? "bottom" : "pinned") + width + ".png" });
  }
  for (const [width, height] of [[1366, 850], [781, 650], [667, 375], [632, 750], [390, 844], [320, 568]])
    await pinnedShelf(width, height);
  await p.locator("#pages [data-act='pg:2']").first().click();
  assert((await p.locator("#heading").boundingBox()).y >= (await p.locator(".folders").boundingBox()).y +
    (await p.locator(".folders").boundingBox()).height);
  await p.goto("/tags/");
  await p.locator("#cats .group > a").first().click();
  await pinnedShelf(390, 844);
  await pinnedShelf(1366, 850, true);
  await pinnedShelf(667, 375, true);
  await p.goBack();
  await p.waitForSelector("body[data-layout=tags]");
  assert.equal(await p.locator(".homeBanner").count(), 0);
  assert.equal(await p.locator("#top > footer").count(), 1);
  for (const [key, url] of [
    ["tags", "/tags/"], ["guest", "/guestbook/"], ["about", "/about/"],
    ["post", posts.find(post => post.meta.series === "Game Insight Night").url],
    ["review", posts.find(post => post.category === "영상 › 영화").url],
    ["login", "/admin/"],
  ]) {
    await p.goto(url);
    await verify(p, "dark");
    await layout(key, 390);
  }
  await p.waitForSelector(".signin");
  await p.evaluate(() => sessionStorage.ticket = "test");
  await p.reload();
  await p.waitForSelector(".dashboard");
  await layout("admin", 1280);
  await p.goto("/admin/#new");
  await p.waitForSelector("#pickCats");
  await layout("pick", 390);
  await p.locator("#pickCats summary").first().click();
  await p.locator("#pickCats details[open] button").first().click();
  await p.waitForSelector("#rich");
  await verify(p, "dark");
  for (const width of [320, 390, 1280]) await layout("editor", width);
  await p.locator("#rich").fill("모드를 바꿔도 유지되는 본문");
  await toggle.click();
  await verify(p, "light");
  assert.equal(await p.locator("#rich").innerText(), "모드를 바꿔도 유지되는 본문");
  assert.deepEqual(errors, []);
  console.log("Theme, system preference, saved choice, tab sync, navigation and editor OK");
} finally {
  await browser.close();
}
