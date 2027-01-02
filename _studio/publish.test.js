// Run after the site build. All requests, including publishing, stay local.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const root = path.resolve("_site");
const origin = "http://localhost:4567";
const catalog = JSON.parse(fs.readFileSync("_site/catalog.json", "utf8"));
const post = catalog.posts.find(p => p.category === "내생각" && !p.meta.lockRev);
const category = "영상 › 다큐", sha = "a".repeat(40);
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ baseURL: origin, viewport: {width: 1440, height: 900} });
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  let saved;
  await p.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/mock/commit") {
      saved = request.postDataJSON();
      return route.fulfill({ json: {sha} });
    }
    if (url.pathname.startsWith("/mock/"))
      return route.fulfill({ json: {expires: Date.now()+3600000, state: "queued", drafts: []} });
    if (url.pathname === "/catalog.json") return route.fulfill({json: catalog});
    if (url.pathname === "/archive-head.json") return route.fulfill({json: {head: catalog.head}});
    const file = path.resolve(root, "." + decodeURIComponent(url.pathname) +
      (url.pathname.endsWith("/") ? "index.html" : ""));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
    if (file.endsWith(".html")) return route.fulfill({
      contentType: "text/html",
      body: fs.readFileSync(file, "utf8").replace(/data-api="[^"]*"/, 'data-api="/mock"'),
    });
    return route.fulfill({path: file});
  });
  await p.addInitScript(() => sessionStorage.ticket = "mock");
  await p.goto("/admin/#edit:" + encodeURIComponent(post.path));
  await p.locator(".coverRow").waitFor();
  const body = await p.locator("#md").inputValue();
  const transfer = await p.evaluateHandle(async () => {
    const canvas = document.createElement("canvas");
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([blob], "photo.png", {type:"image/png"}));
    return data;
  });
  const target = p.locator(".coverRow .coverHint");
  await target.dispatchEvent("dragover", {dataTransfer:transfer});
  assert.equal(await p.locator(".coverRow.dragging").count(), 1);
  await target.dispatchEvent("drop", {dataTransfer:transfer});
  await p.waitForSelector('#cover[src^="data:"]');
  assert.equal(await p.locator("#md").inputValue(), body);
  const select = p.locator('[data-key="category"]');
  await select.selectOption(category);
  await p.locator('[data-act="publish"]').click();
  assert.equal(await p.locator("#pubcat").inputValue(), category);
  await p.locator('[data-act="confirm"]').click();
  await p.waitForSelector("#deploy");
  assert.equal(saved.category, category);
  assert.equal(saved.body, post.body);
  assert.ok(saved.files[saved.cover.slice(1)]);
  await p.locator('dialog a[href="/admin/"]').click();
  await p.locator('[data-act="posts"]').first().click();
  const row = p.locator(".entry").filter({hasText:post.meta.title}).first();
  assert.ok((await row.innerText()).includes(category));
  await p.locator("#find").fill(post.meta.title);
  catalog.head = sha;
  post.category = "게임 › 후기"; // A newer server value wins over the pending edit.
  await p.waitForEvent("domcontentloaded", {timeout:15000});
  assert.equal(await p.locator("#find").inputValue(), post.meta.title);
  assert.ok((await row.innerText()).includes(post.category));
  assert.deepEqual(errors, []);
  console.log("Cover drop, unchanged body, category save and catalog refresh passed");
} finally {
  await browser.close();
}
