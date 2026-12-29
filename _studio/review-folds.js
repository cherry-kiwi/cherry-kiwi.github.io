// Group only top-level sections. Nested galleries, videos and their own
// disclosures stay intact. Both DOM templates and htmlparser2 expose childNodes.
const tag = (node) => node?.tagName?.toLowerCase();
const attr = (n, key) => n.getAttribute?.(key) ?? n.attribs?.[key];
const children = (node) => Array.from(node.childNodes || []);
const text = (node) =>
  node.nodeType === 3 ? node.data : children(node).map(text).join("");
const blank = (html) =>
  !html.replace(/(?:\s|&nbsp;|&#160;|<\/?(?:br|p|div|span)\b[^>]*>)+/gi, "");
const headings = new Map([
  ["줄거리", "줄거리"],
  ["시놉시스", "줄거리"],
  ["감상", "후기"],
  ["감상평", "후기"],
  ["후기", "후기"],
  ["플레이 후기", "후기"],
  ["메모", "메모"],
  ["영화 속 명대사", "영화 속 명대사"],
  ["예쁜 장면들", "예쁜 장면들"],
]);

function repeatedCover(node, cover) {
  if (!cover || tag(node) !== "figure") return false;
  const content = children(node).filter((n) => n.nodeType === 1);
  const img = content[0];
  return (
    tag(img) === "img" &&
    !attr(img, "alt") &&
    attr(img, "src") === cover &&
    (content.length === 1 ||
      (content.length === 2 &&
        tag(content[1]) === "figcaption" &&
        !text(content[1]).trim() &&
        !children(content[1]).some((n) => n.nodeType === 1))) &&
    !text(node).trim()
  );
}

export function reviewSections(nodes, cover, serialize) {
  const input = Array.from(nodes).flatMap((n) =>
    tag(n) === "div" && attr(n, "class") === "imported" ? children(n) : [n],
  );
  let label = "후기",
    section = "",
    output = "",
    credits = "";
  let leading = true;
  function flush() {
    if (!blank(section)) {
      output +=
        '<details class="reviewFold"><summary>' +
        label +
        "</summary>" +
        section +
        "</details>";
    }
    section = "";
  }
  for (const n of input) {
    const html = serialize(n);
    if (blank(html) && !section) continue;
    if (leading && repeatedCover(n, cover)) {
      leading = false;
      continue;
    }
    leading = false;
    const name = tag(n);
    if (
      name === "p" &&
      /^<p>\s*<small>\s*<a\b[^>]*>[^<]*(?:작품 정보|포스터)[^<]*<\/a>\s*<\/small>\s*<\/p>$/i.test(
        html,
      )
    ) {
      credits += html;
      continue;
    }
    const summary =
      name === "details" &&
      children(n).find((child) => tag(child) === "summary");
    const title = summary || (/^h[1-4]$/.test(name) && n);
    const next = title && headings.get(text(title).trim());
    if (next) {
      flush();
      label = next;
      if (summary) {
        section = children(n)
          .filter((child) => child !== summary)
          .map(serialize)
          .join("");
        flush();
        label = "후기";
      }
    } else section += html;
  }
  flush();
  return output + credits;
}
