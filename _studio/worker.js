import { openLocked, lockedPart, storeLocked } from "./locked.js";
import { serveClip } from "./private-video.js";
import { draftAPI, removeDraft } from "./draft-api.js";
import { applyEdits, readEdits, writeEdit } from "./live.js";
import { watchlistAPI } from "./watchlist-api.js";
import YAML from "yaml";
import {
  canRate,
  fields,
  flags,
  prefs,
  mediaKeys,
  types,
  postPath,
  imagePath,
  split,
} from "./shared.js";
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status });
};
const check = (ok, message = "입력값을 확인하세요") => ok || fail(message);
const encode = (value) => {
  let s = "",
    b = new TextEncoder().encode(value);
  for (let i = 0; i < b.length; i += 8192)
    s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};
const kst = () => new Date(Date.now() + 32400000).toISOString().slice(0, 10);
const uuid = /^[a-f0-9-]{36}$/;
const validRating = (n) =>
  typeof n === "number" && Number.isInteger(n * 2) && n >= 0 && n <= 5;
function safeText(x) {
  check(typeof x === "string" && x.length <= 4096 && !/[{}\0]/.test(x));
  return x;
}
function asset(x) {
  check(!x || /^\/assets\/[^<>"'\\\r\n]+$/.test(x));
  return x || "";
}
export function changes(c, d, onPublicEdit) {
  if (c.head !== d.head)
    fail("버전 충돌 · 배포가 끝난 후 새로고침하세요. 초안은 보존됩니다.", 409);
  const additions = [],
    deletions = [],
    add = (path, text) => additions.push({ path, contents: encode(text) });
  const before = c.posts.find((x) => x.path === d.path);
  if (d.action === "ratings") {
    // A card can only change the score. Source everything else from the
    // deployed revision, including legacy metadata and the original body.
    check(Array.isArray(d.ratings) && d.ratings.length && d.ratings.length <= c.posts.length);
    const available = new Map(c.posts.map((p) => [p.path, p]));
    for (const entry of d.ratings) {
      const p = available.get(entry?.path);
      check(p && postPath.test(p.path) && !p.meta.lockRev && canRate(p.category), "별점을 바꿀 수 없는 글입니다.");
      check(validRating(entry.rating), "0~5 사이의 별점을 0.5점 단위로 입력해 주세요.");
      available.delete(p.path);
      const meta = { ...p.meta, rating: entry.rating };
      add(p.path, "---\n" + YAML.stringify(meta, { lineWidth: 0 }) + "---\n" + p.body);
    }
    return { additions, deletions };
  }
  if (d.action === "save") {
    check(
      !before?.meta.lockRev || (d.locked && d.id === before.meta.id_archive),
      "보호글은 잠금 상태로만 수정할 수 있어요.",
    );
    check(
      !d.locked || ((!before || before.meta.lockRev) && uuid.test(d.lockRev)),
      "보호글은 새 글로 작성해 주세요.",
    );
  }
  const map = { ...c.settings.categoryMap };
  const saveTree = (categories) =>
    add(
      "_data/archive.json",
      JSON.stringify({ ...c.settings, categories, categoryMap: map }, null, 2),
    );
  if (d.action === "tree") {
    const names = d.names;
    check(
      Array.isArray(names) && names.length && names.length < 301,
      "카테고리는 1~300개까지 사용할 수 있어요",
    );
    const valid = new Set();
    for (const key of names) {
      const parts = safeText(key).split(" › ");
      check(
        parts.length <= 2 &&
          parts.every(
            (x) =>
              x && x === x.trim() && x.length <= 50 && !/[,，›\r\n]/.test(x),
          ) &&
          !valid.has(key) &&
          (parts.length === 1 || valid.has(parts[0])),
        "중복되거나 잘못된 분류입니다",
      );
      valid.add(key);
    }
    const moves = new Map(d.moves);
    for (const p of c.posts) {
      const dest = moves.get(p.category);
      check(valid.has(dest), "옮길 분류를 확인하세요");
      if (dest === ([p.meta.categories].flat()[0] || "기타"))
        delete map[p.path];
      else map[p.path] = dest;
    }
    saveTree(safeText(names.join(",")));
  } else if (d.action === "classify") {
    const dest = safeText(d.dest.trim()),
      old = safeText(d.old);
    check(
      dest && !dest.includes(",") && ["categories", "tags"].includes(d.key),
    );
    const tags = d.key === "tags",
      settings = { ...c.settings };
    let count = 0;
    for (const p of c.posts) {
      const list = tags ? split(p.meta.tags) : [p.category];
      if (!list.includes(old) || (d.paths && !d.paths.includes(p.path)))
        continue;
      check(postPath.test(p.path));
      if (!tags && settings.categoryMap) delete settings.categoryMap[p.path];
      const meta = {
        ...p.meta,
        permalink: p.url,
        updated: new Date().toISOString(),
        [d.key]: split(list.map((x) => (x === old ? dest : x))),
      };
      add(
        p.path,
        "---\n" + YAML.stringify(meta, { lineWidth: 0 }) + "---\n" + p.body,
      );
      count++;
    }
    check(count > 0, "이동할 글을 선택하세요");
    settings[d.key] = split([
      ...split(settings[d.key]).map((x) => (!d.paths && x === old ? dest : x)),
      dest,
    ]).join(",");
    add("_data/archive.json", JSON.stringify(settings, null, 2));
  } else if (d.action === "removeImage") {
    check(imagePath.test(d.path) && c.images.includes("/" + d.path));
    check(
      !JSON.stringify([c.posts, c.settings]).includes(
        d.path
          .split("/")
          .pop()
          .split(".")[0]
          .replace(/-(thumb|original)$/, ""),
      ),
      "참조 중인 이미지입니다",
    );
    deletions.push({ path: d.path });
    const thumb = d.path.replace(/\.[^.]+$/, "-thumb.webp");
    if (c.images.includes("/" + thumb)) deletions.push({ path: thumb });
  } else if (d.action === "delete") {
    check(before && postPath.test(d.path));
    deletions.push({ path: d.path });
    if (map[d.path]) {
      delete map[d.path];
      saveTree(c.settings.categories);
    }
  } else if (d.action === "settings") {
    const s = { categoryMap: map };
    for (let k of Object.keys(prefs)) {
      const v = safeText(
        String(
          (k === "categories"
            ? c.settings[k]
            : (d.settings[k] ??
              (k.startsWith("banner") ? c.settings[k] : ""))) ?? "",
        ),
      );
      s[k] = mediaKeys.includes(k) ? asset(v) : v;
    }
    check(s.name && s.nick && /^#[a-f0-9]{6}$/i.test(s.accent));
    for (const [k, n] of [
      ["columns", 5],
      ["size", 32],
      ["limit", 100],
    ])
      check(Number.isInteger(+s[k]) && +s[k] > 0 && +s[k] <= n);
    add("_data/archive.json", JSON.stringify(s, null, 2));
  } else {
    check(
      d.action === "save" &&
        uuid.test(d.id) &&
        (!d.path || before || d.restore),
    );
    const path = d.path || "_posts/" + kst() + "-" + d.id + ".md";
    check(postPath.test(path) && (!d.restore || !before));
    if (before && !d.restore) {
      check(!!before.meta.lockRev === !!d.locked, "원본의 보호 설정을 유지해 주세요.");
      if (before.meta.lockRev) check(before.meta.id_archive === d.id, "보호글 정보가 달라졌어요.");
    }
    const m = {
      ...before?.meta,
      layout: "post",
      archive_edit: !!before?.meta.archive_edit || before?.body !== d.body,
      id_archive: d.id,
      updated: new Date().toISOString(),
    };
    for (const k of Object.keys(fields)) m[k] = safeText(d[k] || "");
    for (const k of Object.keys(flags)) m[k] = !!d[k];
    m.type = safeText(d.type);
    check(types.includes(m.type));
    m.title = safeText((d.title || m.work).trim());
    check(m.title, "제목이나 작품명을 입력하세요");
    m.categories = [safeText(d.category || m.type)];
    m.tags = split(safeText(d.tags || ""));
    // Moving a rated post out of reviews hides its score without erasing it.
    m.rating = Number((canRate(m.categories[0]) || d.restore ? d.rating : before?.meta.rating) || 0);
    check(validRating(m.rating));
    m.cover = asset(d.cover);
    if (map[path]) {
      delete map[path];
      saveTree(c.settings.categories);
    }
    if (d.publishedAt) {
      const value = safeText(d.publishedAt),
        dt = new Date(value + ":00+09:00");
      check(
        /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) &&
          Number.isFinite(+dt) &&
          new Date(+dt + 32400000).toISOString().slice(0, 16) === value &&
          +dt <= Date.now(),
        "한국 시간으로 현재 또는 과거 시각을 입력하세요",
      );
      m.date = value.replace("T", " ") + ":00 +0900";
    } else
      m.date =
        (d.publishedAt === "" ? null : m.date || d.date) ||
        new Date(Date.now() + 32400000)
          .toISOString()
          .slice(0, 19)
          .replace("T", " ") + " +0900";
    if (/^\d{4}-\d\d-\d\d$/.test(m.date)) m.date += " 00:00:00 +0900";
    check(
      /^\d{4}-\d\d-\d\d/.test(m.date) &&
        Number.isFinite(Date.parse(m.date)) &&
        m.date.slice(0, 10) <= kst(),
      "발행일을 확인하세요",
    );
    m.permalink = before?.url || (d.restore ? d.url : "/record/" + d.id + "/");
    if (d.restore)
      check(
        /^\/(?:record\/[a-f0-9-]{36}\/|(?:[\w% -]+\/)+\d{4}\/\d\d\/\d\d\/[\w% ,.()-]+\.html)$/.test(
          m.permalink,
        ),
      );
    check(
      /^\/(?!\/)([^\\?#<>"{}:\x00-\x1f]+\.html|record\/[a-f0-9-]{36}\/)$/.test(
        m.permalink,
      ) &&
        !decodeURIComponent(m.permalink).includes("..") &&
        !c.posts.some((p) => p.url === m.permalink && p.path !== path),
    );
    check(
      typeof d.body === "string" &&
        d.body.length <= 500000 &&
        !d.body.includes("<!--END-BODY-->"),
    );
    if (d.locked) {
      const publicMeta = {
        layout: "post",
        archive_edit: true,
        id_archive: d.id,
        updated: m.updated,
        title: m.title,
        date: m.date,
        categories: m.categories,
        permalink: m.permalink,
        lockRev: d.lockRev,
      };
      add(path, "---\n" + YAML.stringify(publicMeta) + "---\n");
      if (!d.restore) onPublicEdit?.({path, meta: publicMeta, body:""});
      return { additions, deletions };
    }
    add(path, "---\n" + YAML.stringify(m, { lineWidth: 0 }) + "---\n" + d.body);
    if (!m.lockRev && !d.restore)
      onPublicEdit?.({path, url: m.permalink, meta: m, category: m.categories[0],
        date: m.date.slice(0, 10), body: d.body});
  }
  for (const [path, contents] of Object.entries(d.files || {})) {
    check(
      imagePath.test(path) &&
        !c.images.includes("/" + path) &&
        typeof contents === "string",
    );
    const b = atob(contents.slice(0, 16));
    const match = b.startsWith("\x89PNG\r\n\x1a\n")
      ? "png"
      : b.startsWith("\xff\xd8\xff")
        ? "jpg"
        : /^GIF8[79]a/.test(b)
          ? "gif"
          : /^RIFF....WEBP/s.test(b)
            ? "webp"
            : null;
    check(match && path.endsWith("." + match), "이미지 형식 오류");
    additions.push({ path, contents });
  }
  return { additions, deletions };
}
function checkThrottle(r, exchangePending = false) {
  const retry = r.headers.get("retry-after");
  const exhausted = r.headers.get("x-ratelimit-remaining") === "0";
  if (r.status !== 429 && !(r.status === 403 && (retry || exhausted))) return;
  const seconds =
    retry && /^\d+$/.test(retry)
      ? Number(retry)
      : (Date.parse(retry) - Date.now()) / 1000;
  const reset = exhausted
    ? Number(r.headers.get("x-ratelimit-reset")) - Date.now() / 1000
    : 0;
  const retryAfter = Math.ceil(
    Math.max(1, seconds || 0, reset > 0 ? reset : 0) || 60,
  );
  const wait = seconds > 0 || reset > 0 ? retryAfter : 60;
  throw Object.assign(
    Error(
      "GitHub 요청이 일시적으로 제한됐어요. " +
        wait +
        "초 후 다시 시도해 주세요.",
    ),
    { status: 429, retryAfter: wait, exchangePending },
  );
}
const sessionCookie = "__Host-taste-owner";
const day = 86400000;
const lifetime = 400 * day;
// Existing rows contain opaque GitHub tokens. For expiring grants keep both
// rotating credentials together so they can be swapped in a single D1 write.
function storedGrant(result) {
  if (!result.refresh_token) return result.access_token;
  const now = Date.now();
  return JSON.stringify({
    access: result.access_token,
    refresh: result.refresh_token,
    accessUntil: now + Number(result.expires_in) * 1000,
    refreshUntil: now + Number(result.refresh_token_expires_in) * 1000,
  });
}
async function ownerGrant(db, id, e) {
  for (let i = 0; i < 22; i++) {
    const row = await db(
      "SELECT token,expires FROM sessions WHERE id=? AND expires>?", id, Date.now(),
    ).first();
    if (!row?.token?.startsWith("{")) return row;
    const original = row.token;
    const grant = JSON.parse(original);
    if (grant.accessUntil > Date.now() + 60000)
      return { token: grant.access, expires: row.expires };
    if (grant.refreshUntil <= Date.now()) {
      await db("DELETE FROM sessions WHERE id=? AND token=?", id, original).run();
      return;
    }
    // A one-use refresh token can only be redeemed by one tab at a time.
    // The lease also lets another Worker recover after an interrupted request.
    if (grant.busyUntil > Date.now()) {
      await new Promise(resolve => setTimeout(resolve, 250));
      continue;
    }
    const lease = JSON.stringify({ ...grant, busyUntil: Date.now() + 20000 });
    const swap = (before, after) => db(
      "UPDATE sessions SET token=? WHERE id=? AND token=? AND expires>? RETURNING expires",
      after, id, before, Date.now(),
    ).first();
    if (!(await swap(original, lease))) continue;
    try {
      const r = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "taste-archive",
        },
        body: new URLSearchParams({
          client_id: e.CLIENT_ID, client_secret: e.CLIENT_SECRET,
          grant_type: "refresh_token", refresh_token: grant.refresh,
        }).toString(),
        signal: AbortSignal.timeout(12000),
      });
      checkThrottle(r);
      const result = await r.json();
      if (["bad_refresh_token", "invalid_grant", "expired_token"].includes(result.error)) {
        await db("DELETE FROM sessions WHERE id=? AND token=?", id, lease).run();
        return;
      }
      if (!r.ok || !result.access_token || !result.refresh_token)
        fail("GitHub 인증을 갱신하지 못했어요. 잠시 후 다시 시도해 주세요.", 503);
      const updated = await swap(lease, storedGrant(result));
      if (!updated) return; // Logged out during the exchange.
      return { token: result.access_token, expires: updated.expires };
    } catch (error) {
      await swap(lease, original);
      if (error.status === 429) throw error;
      fail("GitHub 인증을 갱신하지 못했어요. 잠시 후 다시 시도해 주세요.", 503);
    }
  }
  fail("다른 탭에서 인증을 갱신 중이에요. 잠시 후 다시 시도해 주세요.", 503);
}
function setSessionCookie(headers, id, expires) {
  const seconds = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
  headers["Set-Cookie"] = sessionCookie + "=" + id +
    "; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=" + seconds;
}

async function handle(request, e, headers) {
  const url = new URL(request.url),
    route = url.pathname;
  const origin = request.headers.get("Origin");
  if (origin !== e.SITE) fail("허용되지 않은 출처", 403);
  if (request.method === "OPTIONS") return {};
  check(
    request.method === "POST" &&
      request.headers.get("Content-Type") === "application/json",
  );
  if (+request.headers.get("Content-Length") > 24000000)
    fail("한 번에 약 16MB까지 발행할 수 있습니다");
  if (
    route.startsWith("/guestbook/") &&
    +request.headers.get("Content-Length") > 8192
  )
    fail("방명록 글이 너무 길어요.");
  const d = await request.json();
  if (route === "/config") return { client: e.CLIENT_ID };
  const db = (sql, ...params) => e.DB.prepare(sql).bind(...params);
  if (route === "/locked/open") return openLocked(db, d, request);
  if (route === "/locked/part") return lockedPart(db, d);
  if (route === "/guestbook/list") return notes(db, d, false);
  if (route === "/guestbook/write") {
    const name = typeof d.nickname === "string" ? d.nickname.trim() : "",
      message = typeof d.message === "string" ? d.message.trim() : "";
    check(
      !d.website &&
        name &&
        name.length <= 24 &&
        message &&
        message.length <= 500,
      "이름과 내용을 확인해 주세요.",
    );
    const now = Date.now();
    const result = await db(
      "INSERT INTO guestbook(id,name,message,created) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM guestbook WHERE approved=0)<200 AND NOT EXISTS(SELECT 1 FROM guestbook WHERE created>? AND (name=? OR message=?))",
      crypto.randomUUID(),
      name,
      message,
      now,
      now - 60000,
      name,
      message,
    ).run();
    if (!result.meta.changes) fail("잠시 후 다시 남겨 주세요.", 429);
    return { ok: true };
  }
  const cookie = request.headers.get("Cookie")?.split(/;\s*/)
    .find(part => part.startsWith(sessionCookie + "="))?.slice(sessionCookie.length + 1);
  const bearer = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9-]{36})$/)?.[1];
  let id = bearer || (uuid.test(cookie) ? cookie : undefined), token, expires, grant;
  if (route === "/exchange") {
    check(d.code && d.verifier);
    const r = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "taste-archive",
      },
      body: new URLSearchParams({
        client_id: e.CLIENT_ID,
        client_secret: e.CLIENT_SECRET,
        code: d.code,
        code_verifier: d.verifier,
        redirect_uri: e.SITE + "/admin/",
      }).toString(),
    });
    checkThrottle(r, true);
    const result = await r.json().catch(() => ({}));
    if (!r.ok || !result.access_token) {
      const errors = {
        incorrect_client_credentials: "GitHub 앱 인증 설정을 확인하세요.",
        redirect_uri_mismatch:
          "GitHub 앱의 로그인 복귀 주소가 일치하지 않습니다.",
        bad_verification_code:
          "GitHub 승인 코드가 만료되었거나 이미 사용됐습니다. 로그인을 새로 시작하세요.",
        incorrect_code_verifier: "로그인을 시작한 탭에서 승인을 마쳐 주세요.",
        unverified_user_email: "GitHub 계정의 이메일 인증이 필요합니다.",
      };
      fail(
        errors[result.error] || "GitHub 승인 확인 실패 (HTTP " + r.status + ")",
        401,
      );
    }
    token = result.access_token;
    grant = storedGrant(result);
  } else if (route === "/logout") {
    if (id) await db("DELETE FROM sessions WHERE id=? OR id=?", id, uuid.test(cookie) ? cookie : id).run();
    setSessionCookie(headers, "", 0);
    return {};
  } else if (id) {
    const row = await ownerGrant(db, id, e);
    token = row?.token;
    expires = row?.expires;
  }
  if (!token)
    fail(
      id
        ? "세션이 만료되었습니다. 다시 로그인하세요."
        : "로그인 정보가 없습니다. 관리자 로그인을 시작하세요.",
      401,
    );
  const gh = async (path, body) => {
    const res = await fetch("https://api.github.com/" + path, {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "User-Agent": "taste-archive",
        "Content-Type": "application/json",
      },
      ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    });
    checkThrottle(res);
    if (!res.ok)
      fail(
        "GitHub 권한 또는 요청 한도를 확인하세요 (" + res.status + ")",
        res.status,
      );
    return res.json();
  };
  if (String((await gh("user")).id) !== e.OWNER_ID)
    fail("등록된 운영자가 아닙니다", 403);
  const repo = "repos/" + e.REPO;
  if (route === "/exchange") {
    if (!(await gh(repo)).permissions?.push)
      fail("저장소 쓰기 권한이 없습니다", 403);
    id = crypto.randomUUID();
    expires = Date.now() + lifetime;
    await db("DELETE FROM sessions WHERE expires<=?", Date.now()).run();
    await db(
      "INSERT INTO sessions VALUES(?,?,?)",
      id,
      grant,
      expires,
    ).run();
    setSessionCookie(headers, id, expires);
    return { id, expires };
  }
  if (route.startsWith("/drafts/")) return draftAPI(db, e.OWNER_ID, route, d);
  if (route.startsWith("/watchlist/")) return watchlistAPI(db, e.OWNER_ID, route, d);
  if (route === "/session") {
    const renew = expires < Date.now() + lifetime - day;
    if (renew) {
      // Concurrent tabs adopt the same deadline, without resurrecting revoked IDs.
      const row = await db(
        "UPDATE sessions SET expires=CASE WHEN expires=? THEN ? ELSE expires END WHERE id=? AND expires>? RETURNING expires",
        expires, Date.now() + lifetime, id, Date.now(),
      ).first();
      if (!row) fail("로그인이 만료되었어요.", 401);
      expires = row.expires;
    }
    if ((renew || cookie !== id) && expires) setSessionCookie(headers, id, expires);
    return { ok: true, expires, cookie: cookie === id };
  }
  if (route === "/locked/owner") return openLocked(db, d, request, true);
  if (route === "/guestbook/admin") return notes(db, d, true);
  if (route === "/guestbook/moderate") {
    check(uuid.test(d.id) && ["approve", "delete"].includes(d.action));
    await db(
      d.action === "approve"
        ? "UPDATE guestbook SET approved=1 WHERE id=?"
        : "DELETE FROM guestbook WHERE id=?",
      d.id,
    ).run();
    return { ok: true };
  }
  if (route === "/status") {
    const sha = /^[0-9a-f]{40}$/.test(d.sha) ? "&head_sha=" + d.sha : "";
    const run = (
      await gh(
        repo + "/actions/workflows/pages.yml/runs?per_page=1&branch=main" + sha,
      )
    ).workflow_runs[0];
    return {
      state: run?.conclusion || run?.status || "unknown",
      link: run?.html_url,
    };
  }
  check(route === "/commit");
  const synced = d.action === "save" && d.cloudRev;
  if (
    synced &&
    (
      await db(
        "SELECT rev FROM private_drafts WHERE owner=? AND id=?",
        e.OWNER_ID,
        d.id,
      ).first()
    )?.rev !== synced
  )
    fail("다른 기기에서 초안이 변경되었습니다.", 409);
  const ref = await gh(repo + "/git/ref/heads/main");
  if (d.head !== ref.object.sha)
    fail("다른 변경이 있습니다. 최신 배포 후 다시 열어 주세요.", 409);
  const catalog = await (
    await fetch(e.SITE + "/catalog.json?v=" + d.head, { cache: "no-store" })
  ).json();
  const base = catalog.head;
  let prior = {};
  if (catalog.liveVersion && base !== d.head) {
    prior = await readEdits(db);
    applyEdits(catalog, prior);
  }
  const previous = catalog.posts.find((x) => x.path === d.path)?.meta.lockRev;
  const locking = d.action === "save" && d.locked;
  if (locking) d.lockRev = crypto.randomUUID();
  let edit;
  const fileChanges = changes(catalog, d, post => {
    if (d.instant === true && (catalog.liveVersion >= 2 ||
        (catalog.liveVersion === 1 && d.path && !locking))) edit = post;
  });
  if (locking) await storeLocked(db, e.DB, d, previous, d.lockRev, e.DEFAULT_LOCK_KEY);
  const result = await gh("graphql", {
    query:
      "mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}",
    variables: {
      input: {
        branch: { repositoryNameWithOwner: e.REPO, branchName: "main" },
        message: { headline: "Taste Archive · " + (edit ? "live" : d.action) },
        expectedHeadOid: d.head,
        fileChanges,
      },
    },
  });
  const sha = result.data?.createCommitOnBranch?.commit?.oid;
  if (!sha)
    fail(
      "저장 거절 · 변경 충돌, 브랜치 권한 또는 첨부 크기를 확인하세요.",
      409,
    );
  let instant = false;
  if (edit) {
    try {
      const images = {};
      if (!locking) {
        for (const [path, revision] of Object.entries(prior.assets || {}))
          if (path.startsWith("/assets/images/posts/") && path.split("/")[5] === edit.meta.id_archive)
            images[path] = revision;
        for (const file of fileChanges.additions)
          if (imagePath.test(file.path)) images["/" + file.path] = sha;
      }
      await writeEdit(e, base, sha, edit, images);
      instant = true;
    } catch (error) {
      // The Pages workflow verifies this SHA and rebuilds if the fast path failed.
      console.error("Public update deferred to Pages", error.name);
    }
  }
  if (previous && (locking || d.action === "delete"))
    await db("DELETE FROM locked_posts WHERE rev=?", previous).run();
  const draftRemoved =
    !synced ||
    (await removeDraft(db, e.OWNER_ID, d.id, synced).catch(() => false));
  return { sha, draftRemoved, instant };
}
export default {
  async fetch(req, env) {
    const headers = {
      "Access-Control-Allow-Origin": env.SITE,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Range",
      "Access-Control-Allow-Methods": "POST, GET, HEAD, OPTIONS",
      "Cache-Control": "no-store",
    };
    try {
      if (req.method === "GET" && new URL(req.url).pathname === "/live") {
        const db = sql => env.DB.prepare(sql);
        const delta = await readEdits(db);
        return Response.json(delta, { headers });
      }
      if (req.method === "GET" && new URL(req.url).pathname === "/live/head") {
        const row = await env.DB.prepare("SELECT sha FROM archive_public_edits ORDER BY seq DESC LIMIT 1").first();
        return Response.json({head: row?.sha || null}, { headers });
      }
      if (new URL(req.url).pathname.startsWith("/locked/video/") && req.method !== "OPTIONS")
        return await serveClip(req, env, headers);
      return Response.json(await handle(req, env, headers), { headers });
    } catch (err) {
      return Response.json(
        {
          ...(err.retryAfter
            ? {
                retryAfter: err.retryAfter,
                exchangePending: err.exchangePending,
              }
            : {}),
          error: err.status
            ? err.message
            : "연결 실패 · 저장소와 인증 설정을 확인하세요",
        },
        { status: err.status || 500, headers },
      );
    }
  },
};
async function notes(db, d, admin) {
  const offset = Number.isSafeInteger(d.offset) && d.offset > 0 ? d.offset : 0;
  const { results } = await db(
    "SELECT id,name,message,created,approved FROM guestbook " +
      (admin ? "ORDER BY approved ASC," : "WHERE approved=1 ORDER BY ") +
      " created DESC,id LIMIT 21 OFFSET ?",
    offset,
  ).all();
  return { items: results.slice(0, 20), more: results.length > 20 };
}
