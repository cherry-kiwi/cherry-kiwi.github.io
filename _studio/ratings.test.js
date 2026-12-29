import test from "node:test";
import assert from "node:assert/strict";
import { changes } from "./worker.js";
import { parse } from "./shared.js";

const post = (slug, extra = {}) => ({
  path: "_posts/2024-01-01-" + slug + ".md",
  category: "영상 › 영화",
  body: "\n## 감상\n\n![사진](/assets/pic.webp)\n\n❤️\n",
  meta: {
    title: "원본 글",
    categories: ["원래 분류"],
    tags: ["태그"],
    date: "2024-01-01 17:02:38 +0900",
    permalink: "/" + slug + "/",
    custom: { legacy: true },
    ...extra,
  },
});
const posts = [
  post("a", { rating: 4 }),
  post("b"),
  post("secret", { lockRev: "private" }),
  { ...post("diary", { type: "영화", rating: 3 }), category: "게임 › 플레이 일지" },
];
const catalog = {
  head: "current",
  posts,
  settings: { categoryMap: { [posts[0].path]: "영상 › 영화" } },
};
const change = (index, rating) => ({ path: posts[index].path, rating });
const rate = (ratings, other) =>
  changes(catalog, {
    head: catalog.head,
    action: "ratings",
    ratings,
    ...other,
  });

test("save multiple scores without changing the body, date, category or drafts", () => {
  const original = structuredClone(catalog);
  const ratings = [change(0, 0), change(1, 4.5)];
  const result = rate(ratings, { body: "ignored", files: { bad: "" } });
  assert.deepEqual(result.deletions, []);
  assert.equal(result.additions.length, 2);
  for (const [i, file] of result.additions.entries()) {
    const source = parse(Buffer.from(file.contents, "base64").toString());
    assert.equal(file.path, posts[i].path);
    assert.deepEqual(source.meta, {
      ...posts[i].meta,
      rating: ratings[i].rating,
    });
    assert.equal(source.body, posts[i].body);
  }
  assert.deepEqual(catalog, original);
});

test("require a known, public post, unique paths, half-stars and current revision", () => {
  for (const rating of [-1, 4.1, 5.5, "4", null, NaN, true, undefined])
    assert.throws(() => rate([change(0, rating)]), { status: 400 });
  for (const rows of [
    [],
    null,
    [null],
    [change(0, 3), change(0, 5)],
    [change(0, 4), change(2, 3)],
    [change(3, 4)],
    [{ path: "_data/archive.json", rating: 3 }],
  ])
    assert.throws(() => rate(rows), { status: 400 });
  assert.throws(() => rate([change(0, 4)], { head: "stale" }), { status: 409 });
  for (let n = 0; n <= 5; n += 0.5)
    assert.equal(rate([change(0, n)]).additions.length, 1);
});
