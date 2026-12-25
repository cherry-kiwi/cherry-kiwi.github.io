// Local lab only. No remote, no GitHub credentials. Each run uses an isolated copy.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { changes } from "./worker.js";
const port = 4319,
  host = "127.0.0.1:" + port,
  site = "http://" + host,
  key = crypto.randomUUID();
fs.mkdirSync("_lab", { recursive: true });
const root = path.resolve(fs.mkdtempSync("_lab/preview-"));
console.log("Local copy:", root);
for (const p of [
  "_config.yml",
  "_data",
  "_includes",
  "_layouts",
  "_plugins",
  "_posts",
  "assets",
  "admin",
  "catalog.json",
  "archive.md",
  "tags.md",
  "blog",
  "index.md",
  "about.md",
  "Gemfile",
  "Gemfile.lock",
])
  if (fs.existsSync(p)) fs.cpSync(p, path.join(root, p), { recursive: true });
const run = (file, ...args) =>
  execFileSync(file, args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
const git = (...args) => run("git", "-c", "core.autocrlf=false", ...args);
git("init", "-q", "-b", "main");
function build() {
  git("add", "_posts", "assets/images", "_data/archive.json");
  git(
    "-c",
    "user.name=Taste Local",
    "-c",
    "user.email=lab@example.invalid",
    "commit",
    "-qm",
    "Local preview",
  );
  run(process.execPath, path.resolve("_studio/build.js"));
  return git("rev-parse", "HEAD");
}
let sha = build(),
  active = true;
const base = path.join(root, "_site");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
  ".json": "application/json",
};
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  const json = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
  try {
    if (req.headers.host !== host) return json({}, 403);
    const u = decodeURIComponent(new URL(req.url, site).pathname);
    if (req.method === "POST") {
      if (
        req.headers.origin !== site ||
        req.headers.authorization !== "Bearer " + key ||
        !active
      )
        return json(
          {
            error:
              "로컬 체험 세션이 만료되었습니다. 창을 닫고 실행 파일을 다시 열어 주세요.",
          },
          401,
        );
      if (u === "/lab/session") return json({ ok: true });
      if (u === "/lab/logout") {
        active = false;
        return json({});
      }
      if (u === "/lab/status") return json({ state: "success" });
      if (u !== "/lab/commit") return json({}, 404);
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 24000000)
          return json({ error: "첨부 크기 초과" }, 413);
      }
      const change = changes(
        JSON.parse(fs.readFileSync(path.join(base, "catalog.json"))),
        JSON.parse(raw),
      );
      for (const { path: p, contents } of [
        ...change.additions,
        ...change.deletions,
      ]) {
        const file = path.resolve(root, p);
        if (!file.startsWith(root + path.sep)) throw Error("invalid path");
        if (contents === undefined) fs.unlinkSync(file);
        else {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, Buffer.from(contents, "base64"));
        }
      }
      sha = build();
      return json({ sha });
    }
    if (u === "/lab.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(
        "if(location.hash.startsWith('#local=')){sessionStorage.ticket=location.hash.slice(7);history.replaceState({},'',location.pathname)}",
      );
    }
    const file = path.resolve(
      base,
      "." + u + (u.endsWith("/") ? "index.html" : ""),
    );
    const ext = path.extname(file).toLowerCase();
    if (!file.startsWith(base + path.sep) || !mime[ext] || !fs.existsSync(file))
      return json({}, 404);
    res.setHeader("Content-Type", mime[ext]);
    if (ext === ".html")
      return res.end(
        fs
          .readFileSync(file, "utf8")
          .replace(/data-api="[^"]*"/, 'data-api="/lab"')
          .replace("</head>", '<script src="/lab.js"></script></head>')
          .replace(
            "<header>",
            "<b>로컬 체험판 · 이 실행 폴더에만 저장됩니다</b><header>",
          ),
      );
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e.message);
    json(
      { error: e.status ? e.message : "로컬 빌드 실패 · 실행 창을 확인하세요" },
      e.status || 500,
    );
  }
}).listen(port, "127.0.0.1", () =>
  console.log("Open this private local URL:\n" + site + "/admin/#local=" + key),
);
