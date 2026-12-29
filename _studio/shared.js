import YAML from "yaml";
export function parse(source) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source);
  if (!m) throw Error("머리말을 읽지 못했습니다");
  return { meta: YAML.parse(m[1]), body: source.slice(m[0].length) };
}
export function split(s) {
  return [
    ...new Set(
      String(s || "")
        .split(/[,，]/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}
export const types =
  "영화 게임 드라마 다큐 애니 독서 만화 웹툰 분석 공부 일상 한줄평 결산 기타".split(" ");
export const videoTypes = ["영화", "드라마", "다큐", "애니"];
// Keep the existing stored book type for synced drafts and watchlist entries.
export const readingTypes = ["독서", "만화", "웹툰"];
export const typeLabel = (type) => type === "독서" ? "책" : type;
export const watchTypes = [...videoTypes, ...readingTypes, "게임", "기타"];
export const mediaFolder = (type) =>
  readingTypes.includes(type) ? "독서 › " + typeLabel(type) :
  videoTypes.includes(type) ? "영상 › " + type : undefined;
export const isVideo = (category) =>
  category === "영상" || videoTypes.some((type) => category === mediaFolder(type));
export const isReading = (category) =>
  category === "독서" || readingTypes.some((type) => category === mediaFolder(type));
export const canRate = (category) =>
  isVideo(category) || category === "게임 › 후기" || isReading(category);
export const fields = {
  work: "작품명",
  original: "원제",
  year: "제작 연도",
  genre: "장르",
  studio: "제작사",
  director: "감독",
  developer: "개발사",
  platform: "플랫폼",
  started: "감상 시작일",
  finished: "감상 완료일",
  state: "감상 상태",
  episode: "회차",
  hours: "플레이 시간",
  line: "한줄평",
  series: "시리즈",
};
export const flags = {
  best: "인생작",
  favorite: "즐겨찾기",
  again: "재감상",
  spoiler: "스포일러 포함",
  pin: "상단 고정",
};
export const prefs = {
  name: "블로그 이름",
  nick: "닉네임",
  intro: "소개",
  bio: "프로필 소개",
  status: "상태 메시지",
  notice: "공지",
  avatar: "프로필 사진",
  bannerLeft: "왼쪽",
  bannerCenter: "가운데",
  bannerRight: "오른쪽",
  banner: "메인 배너",
  background: "전체 배경",
  side: "사이드바 배경",
  icon: "파비콘",
  accent: "포인트 색상",
  font: "글꼴",
  size: "본문 크기",
  columns: "갤러리 열",
  limit: "페이지당 글 수",
  categories: "카테고리 · 쉼표 순서",
  tags: "자동 완성 태그",
  template: "기본 본문",
  current: "감상 중",
  playing: "플레이 중",
  recommended: "추천 작품",
};
export const mediaKeys = [
  "avatar",
  "bannerLeft",
  "bannerCenter",
  "bannerRight",
  "banner",
  "background",
  "side",
  "icon",
];
export const postPath = /^_posts\/\d{4}-\d{2}-\d{2}-[^/\\\x00-\x1f]+\.md$/;
export const imagePath =
  /^assets\/images\/posts\/\d{4}\/[a-f0-9-]{36}\/[a-f0-9-]{36}(-thumb|-original)?\.(png|jpe?g|gif|webp)$/;
