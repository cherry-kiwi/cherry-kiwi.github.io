// Run after the site build. All requests, including publishing, stay local.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const root = path.resolve("_site");
const origin = "http://localhost:4567";
const catalog = JSON.parse(fs.readFileSync("_site/catalog.json", "utf8"));
const post = catalog.posts.find(p => p.category === "내생각" && p.meta.id_archive && !p.meta.lockRev);
const category = "영상 › 다큐", sha = "a".repeat(40);
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ baseURL: origin, viewport: {width: 1440, height: 900} });
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on("pageerror", e => errors.push(e.message));
  let saved, drift = false;
  const prepared = [], removed = [];
  const originalId = post.meta.id_archive;
  const oldDraft = {id: originalId, rev: "other-revision", title: "기존 동기화 초안", saved: 1};
  p.on("dialog", async dialog => { errors.push(dialog.message()); await dialog.dismiss(); });
  await p.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/sync/commit") {
      saved = request.postDataJSON();
      if (drift) {
        drift = false;
        catalog.head = "b".repeat(40);
        return route.fulfill({status:409, json:{error:"다른 변경이 있습니다."}});
      }
      return route.fulfill({ json: {sha,instant:!saved.path && saved.instant} });
    }
    if (url.pathname === "/sync/drafts/list") return route.fulfill({json:{items:[oldDraft]}});
    if (url.pathname === "/sync/drafts/prepare") {
      const {id} = request.postDataJSON();
      prepared.push(id);
      if (id === originalId) return route.fulfill({status:409, json:{error:"draft conflict"}});
      return route.fulfill({json:{present:[]}});
    }
    if (url.pathname === "/sync/drafts/save")
      return route.fulfill({json:{rev:request.postDataJSON().next}});
    if (url.pathname === "/sync/drafts/remove") removed.push(request.postDataJSON());
    if (url.pathname.startsWith("/sync/"))
      return route.fulfill({ json: {expires: Date.now()+3600000, state: "queued", drafts: []} });
    if (url.pathname === "/catalog.json") return route.fulfill({json: catalog});
    if (url.pathname === "/archive-head.json") return route.fulfill({json: {head: catalog.head}});
    const file = path.resolve(root, "." + decodeURIComponent(url.pathname) +
      (url.pathname.endsWith("/") ? "index.html" : ""));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
    if (file.endsWith(".html")) return route.fulfill({
      contentType: "text/html",
      body: fs.readFileSync(file, "utf8").replace(/data-api="[^"]*"/, 'data-api="/sync"'),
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
  await p.waitForFunction(() => document.querySelector("#saved").textContent.includes("동기화 완료"));
  assert.equal(prepared.length, 1);
  assert.notEqual(prepared[0], originalId);
  assert.equal(await p.locator("#md").inputValue(), body);
  const select = p.locator('[data-key="category"]');
  await select.selectOption(category);
  await p.locator('[data-act="publish"]').click();
  assert.equal(await p.locator("#pubcat").count(), 0);
  await p.waitForSelector("#deploy");
  assert.equal(saved.category, category);
  assert.equal(saved.id, originalId);
  assert.equal(saved.path, post.path);
  assert.equal(saved.cloudRev, undefined);
  assert.equal(prepared.length, 1);
  assert.equal(removed[0].id, prepared[0]);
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
  // An older app left a device-only edit under the same ID as a cloud draft.
  const recovery = {id:originalId, head:"old-build", path:post.path, url:post.url,
    baseBody:post.body, baseUpdated:post.meta.updated, body:"복구할 내용",
    title:"충돌한 기기 사본", category, type:"다큐", unsynced:true, source:true,
    files:{}, saved:Date.now()};
  await p.evaluate(d => new Promise((resolve,reject) => {
    const db = indexedDB.open("taste-archive",1);
    db.onsuccess = () => {
      const tx = db.result.transaction("drafts","readwrite");
      tx.objectStore("drafts").put(d);
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => reject(tx.error);
    };
  }), recovery);
  await p.goto("/admin/#draft");
  await p.locator('[data-act="resume:' + originalId + '"]').click();
  assert.equal(await p.locator("#md").inputValue(), recovery.body);
  drift = true;
  await p.locator('[data-act="publish"]').click();
  await p.waitForSelector("dialog #deploy");
  assert.equal(saved.path, post.path);
  assert.equal(saved.id, originalId);
  assert.equal(saved.body, recovery.body);
  assert.equal(saved.head, "b".repeat(40));
  assert.equal(removed.length, 1);
  assert.equal(prepared.length, 1);
  for (const locked of [false,true]) {
    await p.goto("/admin/?compose="+Number(locked)+"#new");
    await p.locator('[data-act="start:내생각"]').click();
    await p.locator('[data-key="title"]').fill("새 글");
    await p.locator("#rich").fill("작성 중인 본문");
    await p.locator('[data-act="publish"]').click();
    if (locked) {
      await p.check("#protectedMode");
      await p.fill("#lockPass","example-test");
      await p.fill("#lockCheck","example-test");
    }
    await p.locator('[data-act="confirm"]').click();
    await p.waitForSelector('dialog #fresh:not([hidden])');
    assert.equal(await p.locator("#fresh").getAttribute("href"),"/record/?id="+saved.id);
    assert.equal(saved.instant,true);
    assert.equal(!!saved.locked,locked);
    assert.equal(!!saved.proof,locked);
    assert.equal(await p.locator("dialog h2").innerText(),"발행 완료");
  }
  assert.deepEqual(errors, []);
  console.log("Cover drop, unchanged body, category save and catalog refresh passed");
} finally {
  await browser.close();
}
