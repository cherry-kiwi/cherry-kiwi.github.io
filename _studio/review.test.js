import { test } from "node:test";
import assert from "node:assert/strict";
import { marked } from "marked";
import { reviewHeader, reviewBody, reviewScore, reviewTemplate } from "./review.js";

for (const type of ["영화", "드라마"]) {
  test(type + " uses the same five-star score on cards and in the header", () => {
    for (let rating = 0.5; rating <= 5; rating += 0.5) {
      const d = { type, rating, category: "영상 › " + type };
      const html = reviewScore(d);
      assert.ok(reviewHeader(d).includes(html));
      assert.equal(html.match(/<span>/g).length, 5);
      assert.equal((html.match(/class="half"/g) || []).length, rating % 1 ? 1 : 0);
      assert.equal(html.match(/fill="#ed96ae"/g).length, Math.ceil(rating));
      assert.ok(html.includes(rating.toFixed(1) + "<small> / 5</small>"));
    }
  });
  test(type + " distinguishes an unrated work from a numeric score", () => {
    for (const rating of [undefined, null, "", 0, "0"]) {
      const html = reviewScore({ type, rating });
      assert.equal(html.match(/<span>/g).length, 5);
      assert.match(html, /aria-label="미평가"/);
      assert.doesNotMatch(html, /#ed96ae|0\.0|NaN|\/ 5/);
    }
  });
}

test("movie headings, half stars, genre, country and dates", () => {
  const html = reviewHeader({
    type: "영화",
    category: "영상 › 영화",
    title: "작품 (2024)",
    work: "작품",
    year: "2024",
    tags: ["한국영화"],
    original: "A & B",
    rating: 4.5,
    genre: "가족, 드라마",
    started: "2026-01-01",
    finished: "2026-01-02",
  });
  assert.match(html, /<h1>작품<\/h1>/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /2024년 · 한국/);
  assert.match(html, /가족 · 드라마/);
  assert.match(html, /2026\.01\.01 ~ 2026\.01\.02/);
  assert.match(html, /class="half"/);
  assert.doesNotMatch(html, /<dt>작품명|<img/);
});

test("untitled, unscored and medium-specific fields", () => {
  const record = {
    work: "제목",
    director: "이름",
    episode: "5",
    studio: "출판",
  };
  const manga = reviewHeader({ ...record, type: "만화" });
  assert.match(manga, /<h1>제목<\/h1>/);
  assert.match(manga, /작가.*출판사.*권수/);
  assert.doesNotMatch(manga, /reviewScore|감독|제작사/);
  const drama = reviewHeader({ ...record, type: "드라마", platform: "방송사" });
  assert.match(drama, /연출.*공개.*방송사.*회차/);
});

test("empty template headings and repeated plain covers are omitted only in reviews", () => {
  const d = { type: "영화", cover: "/a.png" };
  const template = marked.parse(reviewTemplate);
  assert.equal(reviewBody(template, d).trim(), "");
  assert.equal(reviewBody(template, { type: "게임" }), template);
  const art =
    '<figure><img src="/a.png" alt=""><figcaption></figcaption></figure>';
  assert.equal(reviewBody(art + "감상문", d), "감상문");
  const captioned = art.replace("</figcaption>", "설명</figcaption>");
  assert.equal(reviewBody(captioned, d), captioned);
  assert.match(reviewBody(template + "<p>한 줄</p>", d), /후기.*한 줄/s);
  assert.doesNotMatch(reviewBody(template + "<p>한 줄</p>", d), /줄거리/);
});
