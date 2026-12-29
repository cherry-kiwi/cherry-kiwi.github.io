import { changes } from "./worker.js";
import { tree, flat, sep } from "./folders.js";
import { parse, split } from "./shared.js";
import fs from "node:fs";
import assert from "node:assert/strict";
const c = JSON.parse(fs.readFileSync("_site/catalog.json"));
// This test edits a public post. The newest entry may be password-protected.
const p = c.posts.find(item => !item.meta.lockRev && item.meta.archive_edit),
  decode = (x) => Buffer.from(x.contents, "base64").toString();
const names = flat(
  tree(
    new Set([
      ...split(c.settings.categories),
      ...new Set(c.posts.map((x) => x.category)),
    ]),
  ),
).map(([k]) => k);
const target = "새 분류" + sep + "하위";
const change = {
  head: c.head,
  action: "tree",
  names: ["새 분류", target, ...names.filter((k) => k !== p.category)],
  moves: names.map((k) => [k, k === p.category ? target : k]),
};
assert.throws(() => changes(c, { ...change, names: [target] }));
assert.throws(() => changes(c, { ...change, moves: [] }));
const result = changes(c, change);
assert.equal(result.additions.length, 1);
const settings = JSON.parse(decode(result.additions[0]));
assert.equal(settings.categoryMap[p.path], target);
assert.equal(split(settings.categories)[1], target);
const draft = {
  head: c.head,
  action: "save",
  body: p.body,
  title: p.meta.title,
  path: p.path,
  id: crypto.randomUUID(),
  type: "분석",
  category: target,
  publishedAt: "2025-10-12T19:48",
};
const update = changes({ ...c, settings }, draft);
const out = parse(decode(update.additions.find((x) => x.path === p.path)));
assert.equal(out.meta.date, "2025-10-12 19:48:00 +0900");
assert.equal(out.meta.permalink, p.url);
assert.equal(out.body, p.body);
assert.equal(out.meta.categories[0], target);
assert(
  !JSON.parse(
    decode(update.additions.find((x) => x.path === "_data/archive.json")),
  ).categoryMap[p.path],
);
for (const publishedAt of [
  "2025-02-29T12:00",
  "2099-01-01T00:00",
  "2024-01-22T25:07",
])
  assert.throws(() => changes(c, { ...draft, publishedAt }));
console.log(
  "PASS category moves, KST update, URL and body preservation, invalid/future dates",
);
