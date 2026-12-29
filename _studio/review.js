import { fields, flags, split } from "./shared.js";

const labels = {
  영화: { year: "개봉 연도 · 국가" },
  드라마: { year: "공개 연도", director: "연출" },
  만화: {
    year: "출간 연도",
    director: "작가",
    studio: "출판사",
    episode: "권수",
  },
};
export const isReview = (d) => Object.hasOwn(labels, d.type);
export const fieldName = (type, key) => labels[type]?.[key] || fields[key];
export const reviewTemplate =
  "## 줄거리\n\n<p><br></p>\n\n## 감상\n\n<p><br></p>";

const escape = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const group = (...parts) => [...new Set(parts.filter(Boolean))].join(" · ");

// Only omit unfilled template sections and a standalone, uncaptioned lead
// cover. Keep the editor source and any intentional inline galleries intact.
export function reviewBody(html, d) {
  if (!isReview(d)) return html;
  const empty =
    /<h2>(줄거리|감상)<\/h2>(?:\s*<p>\s*(?:<br\s*\/?>)?\s*<\/p>)*\s*(?=<h2>|$)/g;
  const lead =
    /^\s*<figure><img src="([^"]+)" alt=""\s*\/?>(?:<figcaption>\s*<\/figcaption>)?<\/figure>/;
  return html
    .replace(lead, (match, src) => (src === d.cover ? "" : match))
    .replace(empty, "");
}

export const isFilmOrDrama = (d) => d.type === "영화" || d.type === "드라마";

export function reviewScore(d, showEmpty = false) {
  const value = Number(d.rating);
  const rated = value > 0 && value <= 5 && Number.isInteger(value * 2);
  if (!rated && !isFilmOrDrama(d) && !showEmpty) return "";
  const n = rated ? value : 0;
  const star = (fill, half = false) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24"' +
    (half ? ' class="half"' : "") +
    '><path d="M12 1.8 15.17 8.3 22.5 9.32 17.16 14.4 18.47 21.7 12 18.22 5.53 21.7 6.84 14.4 1.5 9.32 8.83 8.3Z" fill="' +
    fill +
    '" stroke="#272024" stroke-linejoin="round" stroke-width="1.55"/></svg>';
  const icons = Array.from(
    { length: 5 },
    (_, i) =>
      "<span>" +
      star(i + 1 <= n ? "#ed96ae" : "#fff") +
      (n === i + 0.5 ? star("#ed96ae", true) : "") +
      "</span>",
  ).join("");
  const label = rated ? `5점 만점에 ${n}점` : "미평가";
  const text = rated
    ? `<strong>${n.toFixed(1)}<small> / 5</small></strong>`
    : '<strong class="unrated">미평가</strong>';
  return `<div class="reviewScore" role="img" aria-label="${label}">${icons}${text}</div>`;
}

function facts(d, title) {
  const movie = d.type === "영화",
    tv = d.type === "드라마";
  const [year, ...places] = String(d.year || "").split(/\s*·\s*/);
  const release = /^\d{4}([~–-]\d{4})?$/.test(year) ? year + "년" : year;
  // Imported films already have country tags. An explicit value takes priority.
  const country =
    movie && !places.length
      ? split(d.tags)
          .find((t) =>
            /^(한국|일본|미국|호주|프랑스|영국|중국|대만|홍콩|독일|인도|이탈리아|캐나다|스페인)(영화)?$/.test(
              t,
            ),
          )
          ?.replace(/영화$/, "")
      : "";
  const dates = [...new Set([d.started, d.finished].filter(Boolean))];
  const row = (key) => [fieldName(d.type, key), d[key]];
  const rows = [
    !title.includes(d.work) && row("work"),
    row("director"),
    !movie && !tv && row("studio"),
    [
      movie ? "개봉" : tv ? "공개" : "출간",
      group(release, ...places, country, tv && d.platform),
    ],
    ["장르", group(...split(d.genre))],
    row("episode"),
    (movie || tv) && row("studio"),
    !tv && row("platform"),
    row("series"),
    [
      dates.length > 1
        ? "감상 기간"
        : d.started && !d.finished
          ? "시작일"
          : "감상일",
      dates.join(" ~ ").replaceAll("-", "."),
    ],
    row("state"),
    [
      "기록",
      group(
        ...["best", "again", "favorite"]
          .filter((key) => d[key])
          .map((key) => flags[key]),
      ),
    ],
  ];
  const html = rows
    .filter((item) => item && item[1])
    .map(([k, v]) => "<dt>" + escape(k) + "</dt><dd>" + escape(v) + "</dd>")
    .join("");
  return html ? "<dl>" + html + "</dl>" : "";
}

// Same markup in the static blog, editor preview and unlocked posts.
export function reviewHeader(d) {
  const year = String(d.year || "")
    .split("·")[0]
    .trim();
  let title = String(d.title || d.work || "");
  for (const suffix of [" (" + year + ")", ", " + year])
    if (year && title.endsWith(suffix) && title.length > suffix.length)
      title = title.slice(0, -suffix.length);
  const original =
    d.original && d.original !== title
      ? '<span class="reviewOriginal">' + escape(d.original) + "</span>"
      : "";
  const art = d.cover
    ? '<figure class="reviewCover"><img alt="' +
      escape(d.work || title) +
      ' 표지" src="' +
      escape(d.cover) +
      '"></figure>'
    : "";
  const details =
    reviewScore(d) +
    facts(d, title) +
    (d.line ? '<p class="reviewLine">' + escape(d.line) + "</p>" : "");
  const summary =
    art || details
      ? '<div class="reviewOverview">' +
        art +
        (details ? "<div>" + details + "</div>" : "") +
        "</div>"
      : "";
  return (
    '<div class="reviewHeader"><h1>' +
    escape(title) +
    "</h1>" +
    original +
    summary +
    "</div>"
  );
}
