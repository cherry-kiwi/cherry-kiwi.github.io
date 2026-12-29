import { glyph } from "./icons.js";

const escape = value => String(value).replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// The catalog is already newest first, including posts with the same date.
// Keep the exact subfolder and use only fields visible in public listings.
export function postNavigation(posts) {
  const folders = new Map();
  for (const post of posts) {
    if (!folders.has(post.category)) folders.set(post.category, []);
    folders.get(post.category).push(post);
  }
  return post => {
    const group = folders.get(post.category);
    const index = group.indexOf(post);
    const start = Math.max(0, Math.min(index - 2, group.length - 5));
    const direction = (p, label, icon) => {
      if (!p) return '<span aria-disabled="true">' + glyph(icon) + label + '</span>';
      const title = escape(p.meta.title);
      return '<a href="' + escape(p.url) + '" title="' + title +
        '" aria-label="' + label + ' ' + title + '">' + glyph(icon) + label + '</a>';
    };
    const rows = group.slice(start, start + 5).map(p => {
      const item = '<span>' + escape(p.meta.title) + '</span><time datetime="' +
        escape(p.date) + '">' + escape(p.date.replaceAll("-", ".")) + '</time>';
      return p === post ? '<div aria-current="page">' + item + '</div>' :
        '<a href="' + escape(p.url) + '">' + item + '</a>';
    });
    return '<section class="postNav" role="navigation" aria-label="같은 카테고리 글">' +
      '<a class="allInCategory" href="/?cat=' + encodeURIComponent(post.category) + '">' +
      glyph("folder") + '<strong>' + escape(post.category) + '</strong>' +
      '<small>전체 ' + group.length + '개</small>' + glyph("next") + '</a>' +
      '<div class="postNeighbors">' + rows.join("") + '</div>' +
      '<div class="postSteps">' + direction(group[index + 1], "이전 글", "previous") +
      direction(group[index - 1], "다음 글", "next") + '</div></section>';
  };
}
