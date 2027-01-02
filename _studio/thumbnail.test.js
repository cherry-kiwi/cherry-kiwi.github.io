import { strict as assert } from "node:assert";
import { parseDocument } from "htmlparser2";
import { marked } from "marked";
import { thumbnail } from "./thumbnail.js";

const pick = (html, meta = {}) => thumbnail(meta, parseDocument(marked.parse(html)));
const a = '<figure><img src="/a.webp"></figure>';
const b = '<figure><img src="/b.webp"></figure>';
assert.equal(pick(a + b), "/a.webp");
assert.equal(pick(b + a), "/b.webp");
assert.equal(pick(b + a, {cover:"/a.webp"}), "/a.webp");
assert.equal(pick("", {cover:"/c.webp"}), "/c.webp");
assert.equal(pick("![첨부](/assets/a.png)"), "/assets/a.png");
assert.equal(pick('<div class="pair n2">' + b + a + '</div>'), "/b.webp");
assert.equal(pick('<img data-src="no"><img src=""><img src="data:image/png;base64,x">' + a), "/a.webp");
assert.equal(pick('<details><summary>스포일러 이미지</summary>' + a + '</details>' + b), "/b.webp");
assert.equal(pick('<details><summary>후기</summary>' + a + '</details>'), "/a.webp");
assert.equal(pick('<img src="https://example.org/x?q=1&amp;y=2">'), "https://example.org/x?q=1&y=2");
for (const meta of [{lockRev:"rev"},{locked:true},{spoiler:true}])
  assert.equal(pick(a, {...meta,cover:"/c.webp"}), "");
assert.equal(pick('글만 있는 경우 \n\n`<img src="/a.webp">`'), "");
console.log("thumbnail rules passed");
