import { chromium } from "playwright-core";
import fs from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { execFileSync } from "node:child_process";
import worker, { changes } from "./worker.js";
import { parse } from "./shared.js";
const c = JSON.parse(fs.readFileSync("_site/catalog.json"));
const origin = "http://localhost:4567",
  ticket = crypto.randomUUID();
const originalFetch = global.fetch;
let role = 1,
  token = true;
const env = {
  SITE: origin,
  OWNER_ID: "1",
  DB: {
    prepare: () => ({
      bind: () => ({
        first: () => (token ? { token: "fake" } : null),
        run: () => {
          token = false;
        },
      }),
    }),
  },
};
global.fetch = async () => Response.json({ id: role });
const req = (route, auth = true) =>
  worker.fetch(
    new Request(origin + route, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: auth ? "Bearer " + ticket : "",
        "Content-Type": "application/json",
      },
      body: "{}",
    }),
    env,
  );
assert.equal((await req("/commit", false)).status, 401);
assert.equal((await req("/session")).status, 200);
role = 2;
assert.equal((await req("/commit")).status, 403);
role = 1;
await req("/logout");
assert.equal((await req("/session")).status, 401);
global.fetch = originalFetch;
for (let p of c.posts) {
  const d = {
    ...p.meta,
    head: c.head,
    id: crypto.randomUUID(),
    path: p.path,
    type: "분석",
    category: p.category,
    body: p.body,
    action: "save",
    tags: (p.meta.tags || []).join(","),
  };
  if (p.meta.lockRev) {
    assert.throws(() => changes(c, d));
    assert.equal(p.body.trim(), "");
    Object.assign(d, {
      id: p.meta.id_archive,
      locked: true,
      lockRev: crypto.randomUUID(),
    });
  }
  const r = changes(c, d);
  const out = parse(Buffer.from(r.additions[0].contents, "base64").toString());
  assert.equal(out.body, p.body);
  assert.equal(out.meta.permalink, p.url);
  assert.throws(() => changes(c, { ...d, head: "stale" }));
}
console.log("auth mocks, conflict and source preservation OK", c.posts.length);
const b = await chromium.launch({ channel: "msedge" });
try {
  let failed = false,
    writes = 0;
  const p = await b.newPage({ viewport: { width: 1370, height: 930 } });
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => console.error("pageerror", e.message));
  p.on("dialog", async (d) => {
    console.log("dialog", d.message());
    await d.accept();
  });
  await p.route("**/*", async (r) => {
    const url = new URL(r.request().url()),
      u = decodeURIComponent(url.pathname);
    if (url.origin !== origin) return r.abort();
    if (u.startsWith("/mock/")) {
      const body = r.request().postDataJSON();
      if (u.endsWith("commit")) {
        if (!failed) {
          failed = true;
          return r.fulfill({ status: 409, json: { error: "모의 저장 실패" } });
        }
        const x = changes(c, body);
        writes++;
        fs.mkdirSync("_lab", { recursive: true });
        fs.writeFileSync("_lab/payload.json", JSON.stringify(x));
        return r.fulfill({ json: { sha: "a".repeat(40) } });
      }
      return r.fulfill({ json: { state: "success" } });
    }
    const file = "_site" + u + (u.endsWith("/") ? "index.html" : "");
    if (!fs.existsSync(file))
      return r.fulfill({ status: 404, body: "missing" });
    if (file.endsWith(".html"))
      return r.fulfill({
        contentType: "text/html",
        body: fs
          .readFileSync(file, "utf8")
          .replace(/data-api="[^"]*"/, 'data-api="/mock"'),
      });
    return r.fulfill({ path: file });
  });
  const click = async (a) =>
    p
      .locator('[data-act="' + a + '"]')
      .first()
      .click();
  const fill = (k, v) => p.locator('[data-key="' + k + '"]').fill(v);
  await p.goto(origin + "/");
  await p.waitForSelector(".card");
  assert.equal(await p.locator("#quick button").count(), 0);
  await p.screenshot({ path: "_studio/home.png" });
  await p.goto(origin + "/admin/");
  await p.waitForSelector(".signin");
  await p.evaluate((id) => (sessionStorage.ticket = id), ticket);
  await p.reload();
  await p.click("header .compose");
  await click("start:영화");
  await p.locator(".preferences summary").first().click();
  await fill("work", "달빛");
  await fill("publishedAt", "2025-09-27T21:35");
  await fill("line", "짧은 감상");
  await p.locator('[data-act="star:5"]').click({ position: { x: 4, y: 14 } });
  assert.equal(await p.locator("#score").innerText(), "4.5");
  await p.locator("#rich").fill("감상 본문");
  await p.locator("#rich").press("Control+a");
  await click("cmd:bold");
  await click("options");
  await click("mode");
  assert.match(await p.locator("#md").inputValue(), /<(b|strong)>/);
  await click("mode");
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const file = { name: "사진.png", mimeType: "image/png", buffer: png };
  await p.locator("#files").setInputFiles([file, file]);
  await p.waitForFunction(
    () => document.querySelectorAll("#rich img").length === 2,
  );
  for (const event of ["paste", "drop"]) {
    await p.evaluate(
      ({ event, bytes }) => {
        const dt = new DataTransfer();
        dt.items.add(
          new File([new Uint8Array(bytes)], "a.png", { type: "image/png" }),
        );
        document.querySelector("#rich").dispatchEvent(
          event === "paste"
            ? new ClipboardEvent(event, {
                clipboardData: dt,
                bubbles: true,
                cancelable: true,
              })
            : new DragEvent(event, {
                dataTransfer: dt,
                bubbles: true,
                cancelable: true,
              }),
        );
      },
      { event, bytes: [...png] },
    );
    await p.waitForFunction(
      (n) => document.querySelectorAll("#rich img").length === n,
      event === "paste" ? 3 : 4,
    );
  }
  await p
    .locator("#rich img")
    .first()
    .evaluate((i) => i.click());
  await p.locator("#width").fill("64");
  await p.locator("#caption").fill("캡션");
  await click("image:적용");
  await p
    .locator("#rich img")
    .first()
    .evaluate((i) => i.click());
  await click("image:대표 지정");
  assert.equal(await p.locator("#rich [data-is-cover]").count(), 1);
  await p
    .locator("#rich img")
    .first()
    .evaluate((i) => i.click());
  await click("image:뒤로");
  await p
    .locator("#rich img")
    .last()
    .evaluate((i) => i.click());
  await click("image:삭제");
  await fill("tags", "영화, 영화, 밤");
  await click("save");
  await p.reload();
  await click("draft");
  await p.locator('[data-act^="resume:"]').first().click();
  await p.waitForSelector("#rich img", { state: "attached" });
  assert.equal(await p.locator("#rich img").count(), 3);
  assert.equal(
    await p.locator("[data-key=publishedAt]").inputValue(),
    "2025-09-27T21:35",
  );
  assert.match(await p.locator("#rich").innerHTML(), /캡션/);
  await click("preview");
  await click("close");
  await click("publish");
  await click("confirm");
  await p.waitForTimeout(200);
  await click("publish");
  await click("confirm");
  await p.waitForSelector("#fresh");
  assert.equal(writes, 1);
  const savedPost = JSON.parse(
    fs.readFileSync("_lab/payload.json"),
  ).additions.find((x) => x.path.startsWith("_posts/"));
  assert(
    !Buffer.from(savedPost.contents, "base64")
      .toString()
      .includes("data-cover-label"),
  );
  await p.reload();
  await click("posts");
  await click("edit:0");
  assert.equal(
    await p.locator("#md").inputValue(),
    c.posts[0].body.replaceAll("\r\n", "\n"),
  );
  await fill("title", "수정 제목");
  await p.locator("#md").fill("변경 본문");
  await p.selectOption('[data-key="category"]', { label: "게임" });
  await click("save");
  await p.setViewportSize({ width: 390, height: 844 });
  await click("dash");
  await click("new");
  await click("start:한줄평");
  await p.locator(".preferences summary").first().click();
  await fill("work", "한줄평");
  await fill("line", "좋았다");
  await click("star:4");
  await click("jumpPrefs");
  await click("format");
  assert(await p.locator("#toolbar").isVisible());
  await click("format");
  await p.locator("#files").setInputFiles(file);
  await p.waitForFunction(() => document.querySelector("#rich img"));
  await click("save");
  await p.screenshot({ path: "_studio/mobile.png" });
  assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  await click("dash");
  await click("new");
  await click("start:분석");
  await fill("title", "게임 분석");
  await click("save");
  console.log("browser flows OK");
} finally {
  await b.close();
}
