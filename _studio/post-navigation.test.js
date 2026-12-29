import test from "node:test";
import assert from "node:assert/strict";
import { postNavigation } from "./post-navigation.js";

const folder = "영상 › 영화";
const movies = Array.from({ length: 8 }, (_, i) => ({
  url: "/movie/" + i + "/", date: "2026-03-01", category: folder,
  meta: { title: "제목 " + i + ' <&" ' }, body: "본문 비공개",
}));
const solo = { ...movies[3], category: "영상 › 다큐", url: "/documentary/" };
const nav = postNavigation([solo, ...movies]);

test("neighbors use the exact folder, catalog order and escaped public titles", () => {
  const html = nav(movies[4]);
  assert.match(html, /href="\/movie\/5\/" title="[^"]+" aria-label="이전 글/);
  assert.match(html, /href="\/movie\/3\/" title="[^"]+" aria-label="다음 글/);
  assert.match(html, /aria-current="page"><span>제목 4 &lt;&amp;&quot;/);
  assert.doesNotMatch(html, /documentary|본문 비공개|movie\/1\/|movie\/7\//);
  assert.equal((html.match(/<time /g) || []).length, 5);
});
test("keep five rows at either edge and disable missing links", () => {
  for (const post of [movies[0], movies.at(-1)]) {
    const html = nav(post);
    assert.equal(html.match(/<time /g).length, 5);
    assert.equal(html.match(/aria-disabled/g).length, 1);
  }
  assert.equal(nav(solo).match(/<time /g).length, 1);
  assert.equal(nav(solo).match(/aria-disabled/g).length, 2);
  assert.ok(nav(solo).includes("/?cat=" + encodeURIComponent(solo.category)));
});
