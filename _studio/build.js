import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import sanitize from "sanitize-html";
import { parse } from "./shared.js";
import { isReview, foldsReview, gameScore, reviewBody, reviewHeader } from "./review.js";
import { reviewSections } from "./review-folds.js";
import { postNavigation } from "./post-navigation.js";
import { parseDocument, DomUtils } from "htmlparser2";
import { marked } from "marked";
const read = (p) => fs.readFileSync(p, "utf8"),
  write = fs.writeFileSync;
await build({
  entryPoints: [import.meta.dirname + "/client.js"],
  bundle: true,
  minify: true,
  outfile: "assets/archive.js",
  legalComments: "external",
});
if (process.platform === "win32") {
  execFileSync("cmd.exe", ["/d", "/c", "bundle exec jekyll build"], {
    stdio: "inherit",
    windowsHide: true,
  });
} else
  execFileSync("bundle", ["exec", "jekyll", "build"], { stdio: "inherit" });
const catalog = JSON.parse(read("_site/catalog.json"));
catalog.head =
  process.env.GITHUB_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
catalog.images = fs
  .readdirSync("assets/images", { recursive: true })
  .filter((x) => /\.(png|jpe?g|gif|webp)$/i.test(x))
  .map((x) => "/assets/images/" + x.replaceAll("\\", "/"));
const color = /^(#[a-f0-9]{3,8}|rgb\([\d, ]+\)|[a-z]+)$/i;
const clean = (html) =>
  sanitize(html, {
    allowedTags: [
      ...sanitize.defaults.allowedTags,
      "img",
      "details",
      "summary",
      "mark",
      "s",
      "font",
      "input",
      "iframe",
    ],
    allowedAttributes: {
      "*": ["class", "align", "style", "id", "title"],
      a: ["href"],
      img: ["src", "alt", "width", "height", "loading"],
      font: ["size", "color"],
      input: ["checked", "disabled", "type"],
      iframe: ["src", "allowfullscreen", "referrerpolicy"],
      td: ["colspan", "rowspan"],
    },
    allowedIframeHostnames: ["www.youtube-nocookie.com"],
    allowedStyles: {
      "*": {
        color: [color],
        "background-color": [color],
        "text-align": [/^(left|center|right)$/],
        width: [/^\d{1,4}(px|%)$/],
        "font-size": [/^[\d.]+(px|em|rem|pt)$/],
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: {
      iframe: sanitize.simpleTransform("iframe", {
        referrerpolicy: "strict-origin",
      }),
      input: (_, a) => ({
        tagName: "input",
        attribs: {
          type: "checkbox",
          disabled: "disabled",
          ...("checked" in a ? { checked: "checked" } : {}),
        },
      }),
    },
  });
for (const p of catalog.posts) {
  const { meta, body } = parse(read(p.path));
  const category = catalog.settings.categoryMap?.[p.path] || [meta.categories].flat()[0] || "기타";
  Object.assign(p, { meta, body, category });
}
const navigation = postNavigation(catalog.posts);
for (const p of catalog.posts) {
  const { meta, body, category } = p;
  const record = { ...meta, category };
  if (category === "게임 › 후기") record.rating = gameScore(meta, body);
  const file =
    "_site" +
    decodeURIComponent(p.url) +
    (p.url.endsWith("/") ? "index.html" : "");
  let raw = read(file);
  if (isReview(record) && !meta.lockRev) {
    raw = raw.replace("<article>", '<article class="reviewPost">')
      .replace(/<!--BEGIN-INTRO-->[\s\S]*?<!--END-INTRO-->/,
        () => '<div id="info">' + reviewHeader(record) + '</div>');
  }
  if (!raw.includes("<!--BEGIN-BODY-->") || !raw.includes("<!--END-BODY-->"))
    throw Error("Missing post boundaries " + file);
  const page = raw.replace(
    /<!--BEGIN-BODY-->([\s\S]*?)<!--END-BODY-->/,
    (_, html) => {
      let content = reviewBody(meta.archive_edit ? marked.parse(body) : html, record);
      if (!meta.lockRev && foldsReview(record)) {
        content = reviewSections(parseDocument(content).childNodes, meta.cover,
          (node) => DomUtils.getOuterHTML(node, { encodeEntities: "utf8" }));
      }
      return '<main class="text">' + clean(content) + "</main>";
    },
  );
  write(file, page.replace("<!--POST-NAV-->", () => navigation(p)));
  const first = page
    .split('class="text">')[1]
    ?.match(/<img[^>]+src="([^"]+)"/)?.[1];
  const cover = meta.cover || first || "";
  const small = cover.replace(/\.[^.]+$/, "-thumb.webp");
  p.thumb = catalog.images.includes(small) ? small : cover;
}
write("_site/catalog.json", JSON.stringify(catalog));
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const s = catalog.settings,
  url = "https://cherry-kiwi.github.io";
write(
  "_site/feed.xml",
  '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>' +
    escape(s.name) +
    " | Taste Archive</title><link>" +
    url +
    "/</link><description>" +
    escape(s.nick + " · " + s.intro) +
    "</description>" +
    catalog.posts
      .map(
        (p) =>
          "<item><title>" +
          escape(p.meta.title) +
          "</title><link>" +
          escape(url + p.url) +
          "</link><guid>" +
          escape(url + p.url) +
          "</guid><pubDate>" +
          new Date(Date.parse(p.meta.date || p.date) + 9 * 3600000)
            .toUTCString()
            .replace("GMT", "+0900") +
          "</pubDate><description>" +
          escape(p.meta.line || p.meta.title) +
          "</description></item>",
      )
      .join("") +
    "</channel></rss>",
);
console.log(catalog.posts.length, "posts", catalog.images.length, "images");
