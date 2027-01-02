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
    if (url.origin === "https://github.com" && url.pathname === "/login/oauth/authorize")
      return route.fulfill({contentType:"text/html",body:"mock sign-in"});
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/mock/config") return route.fulfill({json:{client:"test"}});
    if (url.pathname === "/mock/exchange")
      return route.fulfill({json:{id:"test",expires:Date.now()+3600000}});
    if (url.pathname === "/mock/locked/owner")
      return route.fulfill({json:{token:"mock",pieces:1}});
    if (url.pathname === "/mock/locked/part")
      return route.fulfill({json:{data:JSON.stringify({body:"Temporary private text"})}});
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
  const signIn = p.getByRole("button", {name:"관리자 로그인"});
  await signIn.waitFor();
  for (const width of [320, 390, 780, 781, 1366]) {
    await layout("home", width);
    const box = await signIn.boundingBox();
    const brand = await p.locator("header .brand").boundingBox();
    assert(box && box.x >= brand.x + brand.width && box.x + box.width <= width, "login "+width);
    assert.equal(await p.locator("#login").isVisible(),false);
    assert.equal(await p.locator('nav a[href^="/admin/"]:visible').count(),0);
  }
  await p.setViewportSize({width:390,height:850});
  await p.locator("#openMenu").click();
  assert.equal(await p.locator('.menuLinks a[href^="/admin/"]:visible').count(),0);
  await p.keyboard.press("Escape");
  await p.setViewportSize({width:1366,height:850});
  const loginTab = await context.newPage();
  await loginTab.goto("/");
  await loginTab.locator("a.card").first().click();
  await loginTab.waitForSelector('body[data-layout="post"]');
  await loginTab.locator("#homeLogin").click();
  await loginTab.waitForURL("https://github.com/login/oauth/authorize?**");
  assert.equal(new URL(loginTab.url()).searchParams.get("redirect_uri"),origin+"/admin/");
  await loginTab.close();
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
    if (key === "post" || key === "review") await signIn.waitFor();
  }
  await p.waitForSelector(".signin");
  await p.evaluate(() => sessionStorage.ticket = "test");
  await p.goto("/");
  const signOut = p.locator('#homeLogin[data-act="logout"]');
  await signOut.waitFor();
  assert.equal(await signIn.count(),0);
  for (const width of [320,390,780,781,1366]) {
    await p.setViewportSize({width,height:850});
    assert.equal(await p.getByRole("button",{name:"로그아웃"}).count(),1);
    const box = await signOut.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= width);
  }
  await p.setViewportSize({width:1366,height:850});
  assert.equal(await p.locator('header nav a[href^="/admin/"]:visible').count(),2);
  await p.setViewportSize({width:390,height:850});
  assert.equal(await p.locator('.dock a[href^="/admin/"]:visible').count(),3);
  await p.locator("#openMenu").click();
  assert.equal(await p.locator('.menuLinks a[href^="/admin/"]:visible').count(),2);
  await p.keyboard.press("Escape");
  await p.locator("a.card").first().click();
  await p.waitForSelector('body[data-layout="post"]');
  await signOut.waitFor();
  for (const width of [1366,320,390]) {
    await p.setViewportSize({width,height:850});
    assert.equal(await p.getByRole("button",{name:"로그아웃"}).count(),1);
    const box = await signOut.boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= width);
  }
  const articleUrl = p.url();
  await Promise.all([p.waitForResponse("**/mock/logout"), signOut.click()]);
  await signIn.waitFor();
  assert.equal(p.url(), articleUrl);
  assert.equal(await p.locator('.dock a[href^="/admin/"]:visible').count(),0);
  const expandable = posts.find(post => post.url.startsWith("/record/") &&
    fs.readFileSync(path.join(root, post.url, "index.html"), "utf8").includes("<details"));
  await p.goto(expandable.url + "?from=test#reading");
  await signIn.waitFor();
  const readingUrl = p.url();
  const y = await p.evaluate(() => {
    document.querySelector(".shelves article details").open = true;
    scrollTo({top:180,behavior:"instant"});
    return scrollY;
  });
  assert(y > 0);
  await signIn.evaluate(el => el.click());
  await p.waitForURL("https://github.com/login/oauth/authorize?**");
  const state = new URL(p.url()).searchParams.get("state");
  await p.goto("/admin/?code=mock&state="+encodeURIComponent(state));
  await p.waitForURL(readingUrl);
  await signOut.waitFor();
  await p.waitForFunction(top => scrollY === top, y);
  assert(await p.locator(".shelves article details").first().evaluate(el => el.open));
  const locked = posts.find(post => post.meta.lockRev);
  if (locked) {
    await p.goto(locked.url);
    await p.locator(".ownerOpen").click();
    await p.getByText("Temporary private text").waitFor();
    await signOut.click();
    await signIn.waitFor();
    await p.locator(".lockedForm").waitFor();
    assert.equal(p.url(), new URL(locked.url,origin).href);
    assert.equal(await p.getByText("Temporary private text").count(),0);
    await p.evaluate(() => sessionStorage.ticket = "test");
  }
  await p.goto("/admin/");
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
  // Use an in-memory clipboard so the check cannot touch the user's clipboard or ChatGPT.
  await p.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async value => { window.copied = value; } },
  }));
  const thoughts = p.locator(".thoughtTrigger"), dialog = p.locator(".thoughtDialog");
  assert.equal(await thoughts.isVisible(), false);
  await p.locator('[data-key=category]').selectOption({ label: "내생각" });
  await thoughts.click();
  assert.equal(await dialog.locator('[aria-label="내 메모"]').inputValue(), "모드를 바꿔도 유지되는 본문");
  await dialog.locator("select").selectOption("short");
  await dialog.getByText("요청 복사", { exact: true }).click();
  assert.match(await p.evaluate(() => window.copied), /짧게[\s\S]*유지되는 본문/);
  assert.equal(await dialog.locator("a").getAttribute("href"), "https://chatgpt.com/");
  if (process.env.THEME_SHOTS) await p.screenshot({ path: "_lab/theme/thoughtLight.png" });
  await dialog.getByRole("button", { name: /답변 넣기/ }).click();
  await dialog.locator("textarea:visible").evaluate(el => {
    const data = new DataTransfer();
    data.setData("text/plain", "**제목: 산책**\n\n본문: 가끔은 천천히.\n\n<img src=x>");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  assert.equal(await dialog.locator("input").inputValue(), "산책");
  assert.equal(await p.locator(".paper .title").inputValue(), "");
  await dialog.getByText("본문 바꾸기").click();
  assert.equal(await p.locator(".paper .title").inputValue(), "산책");
  assert.equal(await p.locator("#rich img").count(), 0);
  assert.match(await p.locator("#rich").innerText(), /천천히[\s\S]*<img src=x>/);
  await p.locator(".thoughtUndo").click();
  assert.equal(await p.locator("#rich").innerText(), "모드를 바꿔도 유지되는 본문");
  await toggle.click();
  await layout("think", 390);
  await p.locator("#rich").evaluate(el => {
    el.innerHTML = "<p>기존 글</p><figure><figcaption>사진 설명</figcaption></figure>";
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await thoughts.click();
  if (process.env.THEME_SHOTS) await p.screenshot({ path: "_lab/theme/thoughtDark.png" });
  await dialog.getByRole("button", { name: /답변 넣기/ }).click();
  assert.equal(await dialog.getByText("본문 바꾸기").isVisible(), false);
  await dialog.locator("textarea:visible").fill("가끔은 천천히 걷고 싶다.");
  if (process.env.THEME_SHOTS) await p.screenshot({ path: "_lab/theme/thoughtResult.png" });
  await dialog.getByRole("button", { name: "맨 아래에 추가" }).click();
  assert.equal(await p.locator("#rich figcaption").innerText(), "사진 설명");
  assert.match(await p.locator("#rich").innerText(), /천천히/);
  await p.locator('[data-key=category]').selectOption({ label: "게임" });
  assert.equal(await thoughts.isVisible(), false);
  await p.locator("#rich").fill("");
  await p.locator(".paper .title").fill("");
  await p.locator('[data-key=category]').selectOption({ label: "내생각" });
  await p.setViewportSize({ width: 320, height: 568 });
  await thoughts.click();
  await p.evaluate(() => { navigator.clipboard.writeText = async () => { throw Error("denied"); }; });
  await dialog.locator('[aria-label="내 메모"]').fill("어제 밤 산책");
  await dialog.getByRole("button", { name: "요청 복사" }).click();
  assert.match(await dialog.locator("textarea[readonly]").inputValue(), /어제 밤 산책/);
  await dialog.getByRole("button", { name: /답변 넣기/ }).click();
  await dialog.locator("textarea:visible").fill("산책을 다녀왔다.");
  await dialog.locator("input").fill("걷다");
  await dialog.getByRole("button", { name: "글에 적용" }).click();
  assert.equal(await p.locator("#rich").innerText(), "산책을 다녀왔다.");
  assert.equal(await p.locator(".paper .title").inputValue(), "걷다");
  assert.deepEqual(errors, []);
  console.log("Theme, navigation, editor and manual thought handoff OK");
} finally {
  await browser.close();
}
