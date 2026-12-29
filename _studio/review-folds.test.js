import test from "node:test";
import assert from "node:assert/strict";
import { parseDocument, DomUtils } from "htmlparser2";
import { canRate, mediaFolder, readingTypes, videoTypes } from "./shared.js";
import { typeFor, draftFolder, priorFolder } from "./taxonomy.js";
import { reviewHeader, foldsReview, gameScore, reviewBody } from "./review.js";
import { reviewSections } from "./review-folds.js";
const fold = (src) =>
  reviewSections(parseDocument(src).childNodes, "/a.png", (node) =>
    DomUtils.getOuterHTML(node, { encodeEntities: "utf8" }),
  );
test("an imported game score is shown only once and can be cleared", () => {
  const d = { category: "게임 › 후기", tistory_source: "original" };
  const body = '<p style="text-align:center">★★★★★</p> <details><summary>줄거리</summary><p>내용</p></details>';
  assert.equal(gameScore(d, body), 5);
  assert.equal(gameScore({ ...d, rating: 0 }, body), 0);
  assert.equal(gameScore({ ...d, rating: 2.5 }, body), 2.5);
  assert.doesNotMatch(reviewBody(body, d), /★/);
  assert.equal(reviewBody(body, { category: "게임 › 플레이 일지" }), body);
});
test("ratings follow the displayed category even for imported or recategorized records", () => {
  for (const category of [
    "영상",
    "게임 › 후기",
    "독서",
    ...readingTypes.map(mediaFolder),
    ...videoTypes.map((t) => "영상 › " + t),
  ]) {
    assert.equal(canRate(category), true);
    assert.match(
      reviewHeader({ type: "영화", category, rating: 3.5 }),
      /reviewScore/,
    );
  }
  for (const category of [
    "게임",
    "게임 › 플레이 일지",
    "게임 › 자료실",
    "게임 › 기획 분석",
    "강의·인터뷰 › 산업·커리어",
    "그 외",
  ]) {
    assert.equal(canRate(category), false);
    assert.equal(foldsReview({ category }), false);
    assert.doesNotMatch(
      reviewHeader({ type: "영화", category, rating: 5 }),
      /reviewScore/,
    );
  }
});
test("old video bookmarks, drafts and new video editor templates", () => {
  const cats = ["영상", ...videoTypes.map((t) => "영상 › " + t)];
  assert.deepEqual(priorFolder("영화·드라마", cats), ["영상"]);
  for (const t of ["영화", "드라마", "다큐", "애니"]) {
    const category = "영상 › " + t;
    assert.equal(draftFolder("영화·드라마", cats, "", t), category);
    assert.equal(typeFor(category), t);
    assert.equal(foldsReview({ category }), true);
  }
});
test("independent closed sections, existing folds and media survive", () => {
  const html = fold(
    '<div class="imported"><p></p><figure><img loading="lazy" src="/a.png"></figure><details open><summary>줄거리</summary><p>abc</p></details><h2>감상</h2><p>def</p><details><summary>사진</summary><img src="/b.png"></details></div><p><small><a href="/source">작품 정보</a></small></p>',
  );
  assert.equal((html.match(/class="reviewFold"/g) || []).length, 2);
  assert.match(html, /줄거리<\/summary><p>abc/);
  assert.match(html, /후기<\/summary><p>def/);
  assert.match(html, /사진<\/summary><img src="\/b.png"/);
  assert.doesNotMatch(html, / open|a\.png/);
  assert.match(html, /<\/details><p><small>/);
  assert.equal(fold(html), html);
});
test("content without a heading remains in one review, no empty panels", () => {
  const html = fold(
    '<h2>줄거리</h2><p><br></p><h2>후기</h2><iframe src="/test"></iframe>',
  );
  assert.equal(
    html,
    '<details class="reviewFold"><summary>후기</summary><iframe src="/test"></iframe></details>',
  );
  assert.equal(
    fold("<p>한 줄 감상</p>"),
    '<details class="reviewFold"><summary>후기</summary><p>한 줄 감상</p></details>',
  );
  assert.equal(fold("<p>&nbsp;</p>"), "");
});
