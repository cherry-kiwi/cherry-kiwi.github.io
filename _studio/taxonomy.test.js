import assert from "node:assert/strict";
import test from "node:test";
import { draftFolder, priorFolder, tagResolver, tidyTags, typeFor } from "./taxonomy.js";
import { reviewHeader } from "./review.js";

test("combined categories and child folders keep their editing templates", () => {
  assert.equal(typeFor("게임 › 플레이 기록"), "게임");
  assert.equal(typeFor("게임 › 플레이 일지"), "게임");
  assert.equal(typeFor("게임 › 후기"), "게임");
  assert.equal(typeFor("게임 › 기획 분석"), "분석");
  assert.equal(typeFor("게임 › 자료실"), "게임");
  assert.equal(typeFor("영화·드라마"), "영화");
  assert.equal(typeFor("책·만화"), "만화");
  assert.equal(typeFor("강의·인터뷰 › 게임 디자인"), "공부");
  assert.equal(typeFor("기록 › 드라마"), "드라마");
  assert.equal(typeFor("직접 만든 분류"), "기타");
});

test("old game drafts and review bookmarks follow the split", () => {
  const diary = "게임 › 플레이 일지", reviews = "게임 › 후기";
  const old = "게임 › 플레이 기록", cats = [diary, reviews];
  assert.equal(draftFolder(old, cats, "게임 후기,퍼즐"), reviews);
  assert.equal(draftFolder(old, cats, undefined), diary);
  assert.equal(draftFolder(old, [...cats, old], "게임 후기"), old);
  assert.deepEqual(priorFolder("게임 › 게임 후기", cats), [reviews]);
});

test("bookmarks follow renamed categories without taking over a reused name", () => {
  const old = "게임 › 공략·자료",
    next = "게임 › 자료실";
  assert.deepEqual(priorFolder(old, [next]), [next, "공략"]);
  assert.deepEqual(priorFolder(old, [old, next]), [old]);
  assert.deepEqual(priorFolder(old, []), [old]);
});

test("tag lookup resolves older spellings and posting removes duplicates", () => {
  const tags = ["Pixel Flow", "레벨디자인", "UIUX", "한국"];
  const lookup = tagResolver(tags, true);
  assert.equal(lookup("LevelDesign"), "레벨디자인");
  assert.equal(lookup("UI/UX"), "UIUX");
  assert.equal(lookup("한국영화"), "한국");
  assert.equal(
    tidyTags(" #pixelFlow，Pixel Flow, 레벨 디자인, #초안, 초안", tags),
    "Pixel Flow, 레벨디자인, 초안",
  );
  assert.equal(tidyTags("새 태그, 새태그", tags), "새 태그");
});

test("movie country is displayed for old and new tags", () => {
  for (const tag of ["호주영화", "호주"]) {
    const card = reviewHeader({
      type: "영화",
      year: "1975",
      tags: ["영화", tag],
    });
    assert.match(card, /1975년 · 호주/);
  }
});
test("reading paths keep old bookmarks and drafts", () => {
  const cats = ["독서", "독서 › 책", "독서 › 만화", "독서 › 웹툰"];
  assert.deepEqual(priorFolder("책·만화", cats), ["독서"]);
  assert.deepEqual(priorFolder("감상 › 만화", cats), ["독서 › 만화"]);
  for (const [i, type] of ["독서", "만화", "웹툰"].entries()) {
    assert.equal(typeFor(cats[i + 1]), type);
    assert.equal(draftFolder("책·만화", cats, "", type), cats[i + 1]);
  }
});
