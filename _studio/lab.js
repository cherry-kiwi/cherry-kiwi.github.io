import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { changes } from "./worker.js";
import { parse } from "./shared.js";
const lab = fs.mkdtempSync("_lab/run-");
const git = (...args) =>
  execFileSync("git", args, { cwd: lab, encoding: "utf8" }).trim();
for (const p of [
  "_config.yml",
  "_data",
  "_includes",
  "_layouts",
  "_plugins",
  "_posts",
  "assets",
  "admin",
  "catalog.json",
  "archive.md",
  "tags.md",
  "index.md",
  "Gemfile",
  "Gemfile.lock",
  "_studio/client.js",
  "_studio/shared.js",
])
  fs.cpSync(p, path.join(lab, p), { recursive: true });
git("init", "-q", "-b", "main");
const commit = (label) => {
  git("-c", "core.autocrlf=false", "add", "_posts", "assets/images");
  git(
    "-c",
    "user.name=Local",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    label,
  );
};
commit("original");
const catalog = JSON.parse(fs.readFileSync("_site/catalog.json"));
function write(change) {
  for (const file of change.additions) {
    const dest = path.join(lab, file.path);
    assert(path.resolve(dest).startsWith(path.resolve(lab) + path.sep));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(file.contents, "base64"));
  }
}
const payload = JSON.parse(fs.readFileSync("_lab/payload.json"));
write(payload);
const sample = parse(
  Buffer.from(payload.additions[0].contents, "base64").toString(),
);
for (const p of [catalog.posts[0], catalog.posts[12], catalog.posts.at(-2)]) {
  write(
    changes(catalog, {
      action: "save",
      head: catalog.head,
      path: p.path,
      type: "게임",
      category: "새분류",
      title: "수정",
      id: crypto.randomUUID(),
      body: p.body,
      tags: "A, B",
    }),
  );
}
commit("editor");
assert.equal(git("rev-list", "--count", "HEAD"), "2");
const build = () =>
  execFileSync(process.execPath, [path.resolve("_studio/build.js")], {
    cwd: lab,
    stdio: "inherit",
  });
build();
const result = JSON.parse(fs.readFileSync(lab + "/_site/catalog.json"));
for (const p of catalog.posts)
  assert.equal(result.posts.find((q) => q.path === p.path)?.url, p.url);
const post = result.posts.find((p) => p.meta.title === "달빛");
assert(post);
const html = fs.readFileSync(lab + "/_site" + post.url + "index.html", "utf8");
assert(
  html.includes("캡션") &&
    html.includes("감상 본문") &&
    html.includes("width:64%"),
);
assert.equal(post.meta.rating, 4.5);
assert.equal(post.meta.tags.length, 2);
const del = changes(result, {
  action: "delete",
  path: post.path,
  head: result.head,
});
assert.deepEqual(del.deletions, [{ path: post.path }]);
const removed = { ...result, posts: result.posts.filter((p) => p !== post) };
const restore = changes(removed, {
  ...sample.meta,
  action: "save",
  type: "영화",
  id: sample.meta.id_archive,
  head: removed.head,
  path: post.path,
  url: post.url,
  body: sample.body,
  tags: "영화,밤",
  restore: true,
});
assert.equal(
  parse(Buffer.from(restore.additions[0].contents, "base64").toString()).meta
    .permalink,
  post.url,
);
console.log(
  "PASS isolated commit/build, original URLs, delete/restore payload",
  lab,
);
fs.writeFileSync("_lab/latest", lab);
