import { mediaFolder, readingTypes, split, types, videoTypes } from "./shared.js";
import { sep } from "./folders.js";

// Categories describe where a post lives. Its type still selects the editor and review layout.
const defaults = new Map([
  ["게임 › 기획 분석", "분석"],
  ["영화·드라마", "영화"],
  ["영상", "영화"],
  ["책·만화", "만화"],
  ["독서 › 책", "독서"],
  ["강의·인터뷰", "공부"],
]);

export function typeFor(category) {
  const path = category.split(sep);
  return (
    defaults.get(category) ||
    path.findLast((t) => types.includes(t)) ||
    defaults.get(path[0]) ||
    "기타"
  );
}

export const mediaTypes = new Map([
  ["영상", videoTypes],
  ...videoTypes.map((type) => [mediaFolder(type), videoTypes]),
  ["독서", readingTypes],
  ...readingTypes.map((type) => [mediaFolder(type), readingTypes]),
]);

// Keep saved links and drafts useful after the reorganization. A real category or
// tag added later always takes precedence over a historical name.
const oldFolders = new Map([
  ["게임 › 게임 후기", ["게임 › 후기"]],
  ["게임 › 공략·자료", ["게임 › 자료실", "공략"]],
  ["게임 기획 › 분석", ["게임 › 기획 분석"]],
  ["게임 기획 › UI/UX", ["게임 › 자료실", "UIUX"]],
  ["게임 기획 › 강의·인터뷰", ["강의·인터뷰"]],
  ["영화·드라마", ["영상"]],
  ["감상 › 영화", ["영상 › 영화"]],
  ["감상 › 드라마", ["영상 › 드라마"]],
  ["책·만화", ["독서"]],
  ["감상 › 만화", ["독서 › 만화"]],
  ["감상 › 독서", ["독서 › 책"]],
]);

export function priorFolder(category, cats) {
  const alias = oldFolders.get(category);
  return alias && !cats.includes(category) && cats.includes(alias[0])
    ? alias
    : [category];
}

export function draftFolder(category, cats, tags, type) {
  if (category === "책·만화" && !cats.includes(category)) {
    const reading = [type, ...split(tags)]
      .map((t) => t === "책" ? "독서" : t)
      .find((t) => readingTypes.includes(t));
    const target = mediaFolder(reading);
    if (target && cats.includes(target)) return target;
  }
  if (category === "영화·드라마" && !cats.includes(category)) {
    const video = videoTypes.includes(type) ? type : split(tags).find((t) => videoTypes.includes(t));
    if (cats.includes("영상 › " + video)) return "영상 › " + video;
  }
  if (category === "게임 › 플레이 기록" && !cats.includes(category)) {
    const dest = split(tags).includes("게임 후기") ? "게임 › 후기" : "게임 › 플레이 일지";
    if (cats.includes(dest)) return dest;
  }
  return priorFolder(category, cats)[0];
}

const aliases = new Map(
  Object.entries({
    LevelDesign: "레벨디자인",
    "UI/UX": "UIUX",
    Setting: "설정",
    GuideMission: "미션",
    MabinogiMobile: "마비노기 모바일",
    MapleStoryIdleRPG: "메이플 키우기",
    LegendOfMushroom: "버섯커 키우기",
    IdleDemonKing: "악마왕 키우기",
    CookirunOvenbreak: "쿠키런 오븐브레이크",
    CookirunKingdom: "쿠키런 킹덤",
    Archero: "궁수의 전설 2",
    GameDNight: "Game Insight Night",
    밸런싱: "밸런스",
    경제: "게임경제",
    "AI와 개발": "AI",
    "스토리 설계": "스토리텔링",
    "개발 회고": "개발기",
    "캐릭터와 연출": "연출",
    "맵 시스템": "맵 설계",
    카드덱: "덱빌딩",
    기획: "게임 기획",
    한국영화: "한국",
    일본영화: "일본",
    미국영화: "미국",
    호주영화: "호주",
  }),
);
export const tagKey = (t) =>
  t.normalize("NFC").replace(/\s+/g, "").toLowerCase();

export function tagResolver(tags, legacy = false) {
  const byKey = new Map(tags.map((t) => [tagKey(t), t]));
  const exact = new Set(tags);
  return (value) => {
    const t = value.trim().replace(/^#+\s*/, "");
    if (exact.has(t)) return t;
    const alias = legacy && aliases.get(t);
    return byKey.get(tagKey(t)) || (alias && byKey.get(tagKey(alias))) || t;
  };
}

export function tidyTags(input, tags) {
  const resolve = tagResolver(tags);
  const unique = new Map();
  for (const token of split(input)) {
    const t = resolve(token),
      k = tagKey(t);
    if (t && !unique.has(k)) unique.set(k, t);
  }
  return [...unique.values()].join(", ");
}
