import { uploadDraft, downloadDraft } from "./draft-codec.js";
import worker, { changes } from "./worker.js";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { parse } from "./shared.js";
const site = "https://cherry-kiwi.github.io";
const c = JSON.parse(fs.readFileSync("_site/catalog.json"));
const db = new DatabaseSync(":memory:");
db.exec(fs.readFileSync("_studio/schema.sql", "utf8"));
db.exec(fs.readFileSync("_studio/drafts.sql", "utf8"));
const env = {
  CLIENT_ID: "local-id",
  CLIENT_SECRET: "local-only",
  SITE: site,
  OWNER_ID: "86244674",
  REPO: "cherry-kiwi/cherry-kiwi.github.io",
  DB: {
    batch: async (statements) => statements.map((stmt) => stmt.run()),
    prepare: (sql) => ({
      bind: (...args) => ({
        all: () => ({ results: db.prepare(sql).all(...args) }),
        first: () => db.prepare(sql).get(...args),
        run: () => {
          const meta = db.prepare(sql).run(...args);
          return { ...meta, meta };
        },
      }),
    }),
  },
};
let role = 86244674,
  commits = 0,
  id = "";
global.fetch = async (url, init) => {
  if (url.endsWith("access_token")) {
    assert.equal(
      init.headers["Content-Type"],
      "application/x-www-form-urlencoded",
    );
    const params = new URLSearchParams(init.body);
    assert.equal(params.get("redirect_uri"), site + "/admin/");
    assert.equal(params.get("client_secret"), env.CLIENT_SECRET);
    assert.equal(params.get("code_verifier"), "test");
    if (params.get("code") === "limited")
      return new Response("limited", {
        status: 429,
        headers: { "Retry-After": "91" },
      });
    if (params.get("code") === "expired")
      return Response.json({
        error: "bad_verification_code",
        error_description: "must not leak",
      });
    return Response.json({ access_token: "server-only" });
  }
  if (url.startsWith(site + "/catalog.json")) return Response.json(c);
  assert.equal(init.headers.Authorization, "Bearer server-only");
  if (url.endsWith("/user")) return Response.json({ id: role });
  const repoURL = "https://api.github.com/repos/" + env.REPO;
  if (url === repoURL + "/git/ref/heads/main")
    return Response.json({ object: { sha: c.head } });
  if (
    url ===
    repoURL + "/actions/workflows/pages.yml/runs?per_page=1&branch=main"
  )
    return Response.json({ workflow_runs: [{ conclusion: "success" }] });
  if (url.endsWith("/graphql")) {
    const input = JSON.parse(init.body).variables.input;
    assert.equal(input.expectedHeadOid, c.head);
    assert.equal(input.fileChanges.additions.length, 1);
    commits++;
    return Response.json({
      data: { createCommitOnBranch: { commit: { oid: "a".repeat(40) } } },
    });
  }
  if (url === repoURL) return Response.json({ permissions: { push: true } });
  return Response.json({ message: "Not Found" }, { status: 404 });
};
async function api(path, data = {}, origin = site) {
  return worker.fetch(
    new Request("https://example.org/" + path, {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + id,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    }),
    env,
  );
}
const login = async () => {
  const val = await (
    await api("exchange", { code: "test", verifier: "test" })
  ).json();
  assert.deepEqual(Object.keys(val), ["id", "expires"]);
  assert(val.expires > Date.now() + 399 * 86400000 && val.expires <= Date.now() + 400 * 86400000);
  id = val.id;
};
const limited = await api("exchange", { code: "limited", verifier: "test" });
assert.equal(limited.status, 429);
const throttle = await limited.json();
assert.equal(throttle.retryAfter, 91);
assert.equal(throttle.exchangePending, true);
const rejected = await api("exchange", { code: "expired", verifier: "test" });
assert.equal(rejected.status, 401);
const reason = (await rejected.json()).error;
assert.match(reason, /승인 코드/);
assert.doesNotMatch(reason, /세션|must not leak/);
assert.equal(db.prepare("SELECT count(*) AS n FROM sessions").get().n, 0);
db.exec(fs.readFileSync("_studio/locked.sql", "utf8"));
db.exec(fs.readFileSync("_studio/guestbook.sql", "utf8"));
const note = { nickname: "테스트", message: "<test>" };
assert.equal((await api("guestbook/admin")).status, 401);
assert.equal((await api("guestbook/moderate")).status, 401);
assert.equal((await api("guestbook/write", note)).status, 200);
assert.equal((await api("guestbook/write", note)).status, 429);
assert.equal((await call("/guestbook/list")).items.length, 0);
await login();
const cookieSession = (path, origin = site) => worker.fetch(
  new Request("https://example.org/" + path, {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: "other=unused; __Host-taste-owner=" + id,
      "Content-Type": "application/json",
    },
    body: "{}",
  }), env,
);
const migrated = await api("session");
assert.match(migrated.headers.get("set-cookie"), /^__Host-taste-owner=[a-f0-9-]{36}; Path=\/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=\d+$/);
const shared = await cookieSession("session");
assert.equal(shared.status, 200);
assert.equal(shared.headers.get("Access-Control-Allow-Origin"), site);
assert.equal(shared.headers.get("Access-Control-Allow-Credentials"), "true");
assert.equal(shared.headers.get("Set-Cookie"), null);
assert.equal((await migrated.json()).expires, (await shared.json()).expires);
assert.equal((await cookieSession("logout", "https://wrong.invalid")).status, 403);
assert.equal((await cookieSession("session")).status, 200);
role = 2;
assert.equal((await cookieSession("session")).status, 403);
role = 86244674;
const signedOut = await cookieSession("logout");
assert.match(signedOut.headers.get("Set-Cookie"), /Max-Age=0$/);
assert.equal((await cookieSession("session")).status, 401);
assert.equal((await api("session")).status, 401);
console.log("PASS shared cookie, owner, origin, expiry and revocation");
await login();
const entry = (await call("/guestbook/admin")).items[0];
await call("/guestbook/moderate", { id: entry.id, action: "approve" });
assert.equal((await call("/guestbook/list")).items[0].message, note.message);
await call("/guestbook/moderate", { id: entry.id, action: "delete" });
assert.equal((await call("/guestbook/list")).items.length, 0);
console.log("PASS guestbook moderation");
assert.equal((await api("session")).status, 200);
assert.equal((await (await api("status")).json()).state, "success");
assert.equal((await api("session", {}, "https://wrong.invalid")).status, 403);
role = 2;
assert.equal((await api("drafts/list")).status, 403);
assert.equal((await api("commit")).status, 403);
role = 86244674;
{
  const locked = {
    id: crypto.randomUUID(),
    locked: true,
    proof: "a".repeat(64),
    action: "save",
    category: "게임",
    type: "게임",
    title: "잠긴 글",
    body: "hidden-body",
    tags: "hidden-tag",
    files: { "private.gif": "hidden-file" },
    head: c.head,
  };
  const out = changes(c, { ...locked, lockRev: crypto.randomUUID() });
  assert.equal(out.additions.length, 1);
  const raw = Buffer.from(out.additions[0].contents, "base64").toString();
  assert.doesNotMatch(raw, /hidden-|private.gif|aaaaaa/);
  assert.equal((await api("commit", locked)).status, 200);
  const { rev } = db.prepare("SELECT rev FROM locked_posts").get();
  const old = id;
  id = "";
  assert.equal((await api("locked/owner", { rev })).status, 401);
  assert.equal(
    (await api("locked/part", { seq: 0, token: "wrong" })).status,
    400,
  );
  assert.equal(
    (await api("locked/part", { seq: 0, token: crypto.randomUUID() })).status,
    404,
  );
  assert.equal(
    (await api("locked/open", { rev, proof: "b".repeat(64) })).status,
    400,
  );
  const opened = await call("/locked/open", { rev, proof: locked.proof });
  assert.equal(
    JSON.parse(
      (await call("/locked/part", { token: opened.token, seq: 0 })).data,
    ).body,
    locked.body,
  );
  id = old;
  assert.equal((await api("locked/owner", { rev })).status, 200);
  commits--;
  console.log(
    "PASS protected publish, private media, visitor and owner access",
  );
}
const draft = {
  id: crypto.randomUUID(),
  action: "save",
  head: c.head,
  type: "영화",
  work: "작품",
  body: "한줄평",
};
async function call(path, data) {
  const res = await api(path.slice(1), data),
    r = await res.json();
  if (!res.ok) throw Error(res.status + " " + r.error);
  return r;
}
const mobile = {
  ...draft,
  files: { photo: "a".repeat(399980) + "🍒".repeat(400010), second: "image2" },
  cover: "photo",
  body: "사진 설명 🌸",
};
const rev = await uploadDraft(call, mobile);
await login();
const desktop = await downloadDraft(call, draft.id);
assert.deepEqual(desktop, { ...mobile, unsynced: false, cloudRev: rev });
desktop.body += " 수정";
const next = await uploadDraft(call, desktop);
await assert.rejects(uploadDraft(call, desktop), /409/);
await assert.rejects(call("/drafts/remove", { id: draft.id, rev }), /409/);
assert.equal((await downloadDraft(call, draft.id)).body, desktop.body);
assert.equal((await api("commit", { ...draft, cloudRev: rev })).status, 409);
assert.equal((await api("commit", { ...draft, cloudRev: next })).status, 200);
assert.deepEqual((await call("/drafts/list")).items, []);
await call("/drafts/remove", {
  id: draft.id,
  rev: await uploadDraft(call, mobile),
});
assert.equal(db.prepare("SELECT count(*) AS n FROM draft_parts").get().n, 0);
console.log("PASS cross-session drafts, conflict, cleanup");
assert.equal((await api("commit", { ...draft, head: "old" })).status, 409);
assert.equal(commits, 1);
assert.equal((await api("logout")).status, 200);
assert.equal((await api("session")).status, 401);
await login();
db.exec("UPDATE sessions SET expires=0");
assert.equal((await api("commit", draft)).status, 401);
const move = changes(c, {
  action: "classify",
  head: c.head,
  key: "categories",
  old: c.posts[0].category,
  dest: "게임",
});
assert(move.additions.length >= 2);
const meta = parse(
  Buffer.from(move.additions[0].contents, "base64").toString(),
).meta;
assert.equal(meta.permalink, c.posts[0].url);
assert.deepEqual(meta.categories, ["게임"]);
const asset =
  "assets/images/posts/2026/" +
  crypto.randomUUID() +
  "/" +
  crypto.randomUUID() +
  ".png";
assert.throws(() =>
  changes(
    { ...c, images: ["/" + asset], posts: [{ body: "/" + asset }] },
    { action: "removeImage", head: c.head, path: asset },
  ),
);
assert.throws(() =>
  changes(c, { ...draft, files: { [asset]: btoa("<svg onload=alert(1)>") } }),
);
assert.throws(() => changes(c, { ...draft, files: { "../test.png": "xyz" } }));
console.log(
  "PASS mocked OAuth, SQLite sessions, revocation, expiry, GitHub mutation, stale write, classification, asset guards",
);

if (process.argv.includes("--browser")) {
  const { chromium } = await import("playwright-core");
  const b = await chromium.launch({ channel: "msedge" });
  const origin = "http://localhost:4567";
  async function screen(opts) {
    await login();
    const p = await b.newPage(opts);
    p.setDefaultTimeout(7000);
    p.on("dialog", (d) => d.accept());
    await p.addInitScript((key) => (sessionStorage.ticket = key), id);
    await p.route("**/*", async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        u = decodeURIComponent(url.pathname);
      if (url.origin !== origin) return r.abort();
      if (u.startsWith("/sync/")) {
        const res = await worker.fetch(
          new Request(origin + u.slice(5), {
            method: "POST",
            headers: {
              Origin: site,
              Authorization: req.headers().authorization,
              "Content-Type": "application/json",
            },
            body: req.postData(),
          }),
          env,
        );
        return r.fulfill({ status: res.status, json: await res.json() });
      }
      const file = "_site" + u + (u.endsWith("/") ? "index.html" : "");
      if (!fs.existsSync(file))
        return r.fulfill({ status: 404, body: "missing" });
      if (file.endsWith(".html"))
        return r.fulfill({
          contentType: "text/html",
          body: fs
            .readFileSync(file, "utf8")
            .replace(/data-api="[^"]*"/, 'data-api="/sync"'),
        });
      return r.fulfill({ path: file });
    });
    await p.goto(origin + "/admin/");
    return p;
  }
  const click = (p, k) =>
    p
      .locator('[data-act^="' + k + '"]')
      .first()
      .click();
  const done = (p) =>
    p.locator("#saved").filter({ hasText: "동기화 완료" }).waitFor();
  const title = (p) => p.locator('[data-key="title"]');
  try {
    const m = await screen({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      }),
      pc = await screen({});
    await click(m, "new");
    await click(m, "start:영화");
    await title(m).fill("모바일 초안");
    await m.locator("#rich").fill("본문입니다");
    const images = await m.evaluate(() =>
      ["red", "blue", "green"].map((color) => {
        const c = document.createElement("canvas"),
          g = c.getContext("2d");
        g.fillStyle = color;
        g.fillRect(0, 0, c.width, c.height);
        return c.toDataURL().split(",")[1];
      }),
    );
    await m.locator("#files").evaluate((el) => (el.dataset.kind = "3열"));
    await m.locator("#files").setInputFiles(
      images.map((x, i) => ({
        name: i + ".png",
        mimeType: "image/png",
        buffer: Buffer.from(x, "base64"),
      })),
    );
    await done(m);
    for (let i = 0; i < 3; i++) {
      await m
        .locator("#rich img")
        .nth(i)
        .evaluate((el) => el.click());
      await m.locator("#caption").fill("사진 " + i);
      await click(m, "image:적용");
    }
    await m
      .locator("#rich img")
      .nth(1)
      .evaluate((el) => el.click());
    await click(m, "image:대표 지정");
    await click(m, "save");
    await done(m);
    await click(pc, "draft");
    await click(pc, "cloudOpen:");
    assert.equal(await title(pc).inputValue(), "모바일 초안");
    const src = (p) =>
      p
        .locator("#rich .n3 img")
        .evaluateAll((nodes) => nodes.map((el) => el.src));
    const urls = await src(m);
    assert.equal(new Set(urls).size, 3);
    assert.deepEqual(await src(pc), urls);
    assert.equal(await pc.locator("#cover").getAttribute("src"), urls[1]);
    assert.deepEqual(await pc.locator("#rich figcaption").allTextContents(), [
      "사진 0",
      "사진 1",
      "사진 2",
    ]);
    assert.match(await pc.locator("#rich").innerText(), /본문입니다/);
    await title(pc).fill("PC 수정");
    await click(pc, "save");
    await done(pc);
    await m.reload();
    await click(m, "draft");
    await click(m, "cloudOpen:");
    assert.equal(await title(m).inputValue(), "PC 수정");
    await click(m, "dash");
    await click(m, "draft");
    await click(m, "cloudRemove:");
    await m.getByText("동기화된 초안이 없습니다.").waitFor();
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM draft_parts").get().n,
      0,
    );
    console.log(
      "PASS mobile to desktop and back, 3 photos, captions, cover, cleanup",
    );
  } finally {
    await b.close();
  }
}
