import worker, { changes } from "./worker.js";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { parse } from "./shared.js";
const site = "https://cherry-kiwi.github.io";
const c = JSON.parse(fs.readFileSync("_site/catalog.json"));
const db = new DatabaseSync(":memory:");
db.exec(fs.readFileSync("_studio/schema.sql", "utf8"));
const env = {
  SITE: site,
  OWNER_ID: "86244674",
  REPO: "cherry-kiwi/cherry-kiwi.github.io",
  DB: {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: () => db.prepare(sql).get(...args),
        run: () => db.prepare(sql).run(...args),
      }),
    }),
  },
};
let role = 86244674,
  commits = 0,
  id = "";
global.fetch = async (url, init) => {
  if (url.endsWith("access_token"))
    return Response.json({ access_token: "server-only" });
  if (url.startsWith(site + "/catalog.json")) return Response.json(c);
  assert.equal(init.headers.Authorization, "Bearer server-only");
  if (url.endsWith("/user")) return Response.json({ id: role });
  if (url.endsWith("/main")) return Response.json({ object: { sha: c.head } });
  if (url.endsWith("/graphql")) {
    const input = JSON.parse(init.body).variables.input;
    assert.equal(input.expectedHeadOid, c.head);
    assert.equal(input.fileChanges.additions.length, 1);
    commits++;
    return Response.json({
      data: { createCommitOnBranch: { commit: { oid: "a".repeat(40) } } },
    });
  }
  return Response.json({ permissions: { push: true } });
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
  assert.deepEqual(Object.keys(val), ["id"]);
  id = val.id;
};
await login();
assert.equal((await api("session")).status, 200);
assert.equal((await api("session", {}, "https://wrong.invalid")).status, 403);
role = 2;
assert.equal((await api("commit")).status, 403);
role = 86244674;
const draft = {
  id: crypto.randomUUID(),
  action: "save",
  head: c.head,
  type: "영화",
  work: "작품",
  body: "한줄평",
};
assert.equal((await api("commit", draft)).status, 200);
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
