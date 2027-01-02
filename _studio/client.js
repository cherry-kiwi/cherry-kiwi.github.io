import { glyph } from "./icons.js";
import { tree, sep, folderManager } from "./folders.js";
import { typeFor, priorFolder, draftFolder, mediaTypes, tagKey, tagResolver, tidyTags } from "./taxonomy.js";
import { digest, uploadDraft, downloadDraft } from "./draft-codec.js";
import { player } from "./player.js";
import { quickRatings, ratingReturn } from "./quick-ratings.js";
import { watchlist } from "./watchlist.js";
import { thoughtAssistant } from "./thoughts.js";
import { isReview, foldsReview, gameScore, reviewBody, reviewHeader, reviewTemplate, fieldName } from "./review.js";
import { reviewSections } from "./review-folds.js";
import { firstImage, thumbnail } from "./thumbnail.js";
import { applyEdits } from "./live.js";
import { postNavigation } from "./post-navigation.js";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {
  canRate,
  mediaFolder,
  readingTypes,
  typeLabel,
  videoTypes,
  types,
  fields,
  flags,
  prefs,
  mediaKeys,
  split,
  imagePath,
} from "./shared.js";
const $ = (q, r = document) => r.querySelector(q),
  all = (q, r = document) => [...r.querySelectorAll(q)];
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const join = (xs, fn) => xs.map(fn).join(""),
  uniq = (xs) => [...new Set(xs.filter(Boolean))],
  uid = () => crypto.randomUUID(),
  day = () => new Date(Date.now() + 32400000).toISOString().slice(0, 10);
const btn = (action, label, cls = "") =>
  `<button type="button" data-act="${esc(action)}" class="${cls}">${esc(label)}</button>`;
const options = (list, v) =>
  join(list, (x) => `<option value="${esc(x)}" ${v === x ? "selected" : ""}>${esc(list === types ? typeLabel(x) : x)}</option>`);
const admin = $("#admin"),
  api = document.body.dataset.api,
  cloud = api?.startsWith("https://") || api === "/sync",
  session = sessionStorage,
  go = (href) => location.assign(href);
let c,
  s,
  posts,
  cats,
  tags,
  current,
  ownerVerified = false,
  expiryTimer,
  verifiedUntil = 0,
  ratings,
  db,
  dirty = false,
  busy = false,
  saving = 0,
  live,
  autosave;
const localInterval = 12_000,
  syncInterval = 120_000;
// Only the expiry goes into shared storage. A timestamp is never proof of login.
const ownerKey = "taste.ownerUntil";
const sharedUntil = () => Number(localStorage.getItem(ownerKey)) || 0;
let sessionChecked = false;
const readingPost = () => document.body.dataset.layout === "post";
function rememberPost(state) {
  delete session.afterLogin;
  delete session.postLogin;
  if (!readingPost()) return;
  session.postLogin = JSON.stringify({
    state, href: location.href, y: scrollY,
    expanded: all(".shelves article details").map(el => el.open),
  });
}
function postReturn(state) {
  if (!session.postLogin) return;
  const saved = JSON.parse(session.postLogin);
  delete session.postLogin;
  if (saved.state !== state) return;
  const url = new URL(saved.href);
  if (url.origin !== location.origin || url.pathname.startsWith("//")) return;
  session.postPosition = JSON.stringify(saved);
  return url.href;
}
function restorePost() {
  if (!session.postPosition) return;
  const saved = JSON.parse(session.postPosition);
  delete session.postPosition;
  if (saved.href !== location.href) return;
  all(".shelves article details").forEach((el, i) => {
    if (i < saved.expanded.length) el.open = saved.expanded[i];
  });
  requestAnimationFrame(() => scrollTo({top: saved.y, behavior: "instant"}));
}
function homeLogin() {
  const link = $("#login");
  if (!link) return;
  const show = sessionChecked && ["home", "post"].includes(document.body.dataset.layout);
  link.hidden = !ownerVerified;
  if (!show) {
    $("#homeLogin")?.remove();
    return;
  }
  const previous = $("#homeLogin");
  if (previous && (previous.dataset.act === "logout") === ownerVerified) return;
  previous?.remove();
  const button = document.createElement("button");
  button.id = "homeLogin";
  button.type = "button";
  link.after(button);
  if (ownerVerified) {
    button.dataset.act = "logout";
    button.textContent = "로그아웃";
    return;
  }
  button.textContent = "관리자 로그인";
  button.title = "GitHub 계정으로 관리자 로그인";
  button.onclick = async () => {
    if (!api || api === "/lab" || (!readingPost() && loginCooldown())) return go("/admin/");
    button.disabled = true;
    try {
      await login(rememberPost);
    } catch (err) {
      button.disabled = false;
      warn(err);
    }
  };
}
function displayOwner(visible) {
  ownerVerified = visible;
  document.body.toggleAttribute("data-owner", visible);
  sessionChecked = true;
  homeLogin();
  for (const el of all(".entryBar .postActions, .lockedForm .ownerOpen"))
    el.hidden = !visible;
  if (!visible) $("#quick").replaceChildren();
  ratings?.authorize(visible);
}
function clearOwner(notify = false) {
  clearTimeout(expiryTimer);
  delete session.ticket;
  displayOwner(false);
  if (notify && verifiedUntil === sharedUntil()) localStorage.removeItem(ownerKey);
  verifiedUntil = 0;
}
async function endOtherSession() {
  clearOwner();
  if (!admin && !current?.meta.lockRev) return;
  if (live && dirty) await save(false, true);
  await saveTail;
  if (!dirty && !busy && !ratings?.unsaved) location.reload();
}
function rememberExpiry(expires) {
  if (!Number.isFinite(expires)) return;
  clearTimeout(expiryTimer);
  verifiedUntil = expires;
  localStorage.setItem(ownerKey, String(expires));
  // Browser timers overflow at ~24.8 days. Recheck the deadline in chunks.
  function tick() {
    const remaining = expires - Date.now();
    if (remaining > 0) {
      expiryTimer = setTimeout(tick, Math.min(remaining, 2_000_000_000));
      return;
    }
    if (sharedUntil() === expires) localStorage.removeItem(ownerKey);
    endOtherSession().catch(warn);
  }
  tick();
}
function syncTabs() {
  const until = sharedUntil();
  if (ownerVerified && verifiedUntil && (!until || verifiedUntil <= Date.now())) {
    endOtherSession().catch(warn);
  } else if (until > Date.now() && until !== verifiedUntil && !dirty && !busy &&
             !live && !ratings?.unsaved && !new URLSearchParams(location.search).has("code")) {
    // A different tab completed sign-in. Validate its cookie on a fresh page.
    delete session.ticket;
    location.reload();
  }
}
async function call(path, data = {}) {
  if (!api)
    throw Error("GitHub 인증 서버 연결 전입니다. AUTH_SETUP.md를 확인하세요.");
  const init = {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(session.ticket ? { Authorization: "Bearer " + session.ticket } : {}),
    },
    body: JSON.stringify(data),
  };
  const res =
    path === "/commit"
      ? await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", api + path);
          xhr.withCredentials = true;
          for (const [k, v] of Object.entries(init.headers))
            xhr.setRequestHeader(k, v);
          xhr.upload.onprogress = (e) => {
            const progress = $("dialog progress");
            if (!progress || !e.lengthComputable) return;
            progress.max = e.total;
            progress.value = e.loaded;
            $("#step").textContent =
              e.loaded === e.total
                ? "전송 완료 · 저장소에 반영 중…"
                : "전송 중 " + Math.round((e.loaded / e.total) * 100) + "%";
          };
          xhr.timeout = 120000;
          xhr.onload = () =>
            resolve(new Response(xhr.responseText, { status: xhr.status }));
          xhr.onerror = xhr.ontimeout = () =>
            reject(
              Error("연결이 끊겼습니다. 재시도 전 배포 상태를 확인하세요."),
            );
          xhr.send(init.body);
        })
      : await fetch(api + path, init);
  const val = await res.json();
  if (res.status === 401 || res.status === 403) {
    clearOwner(ownerVerified && res.status === 401);
  }
  if (!res.ok)
    throw Object.assign(Error(val.error || "요청 실패"), {
      status: res.status,
      retryAfter: val.retryAfter,
      exchangePending: val.exchangePending,
    });
  return val;
}
function loginCooldown() {
  return Math.max(
    0,
    Math.ceil((Number(localStorage.githubRetryAt || 0) - Date.now()) / 1000),
  );
}
function waitForGithub(auto) {
  return new Promise((resolve) => {
    const label = $(".signin p"),
      button = $(".signin button");
    if (button) button.disabled = true;
    function tick() {
      const left = loginCooldown();
      if (left > 0) {
        if (label)
          label.textContent =
            "GitHub 요청이 잠시 제한됐어요. " +
            left +
            "초 후 " +
            (auto ? "자동으로 한 번 더 확인할게요." : "다시 로그인해 주세요.");
        setTimeout(tick, 1000);
      } else {
        if (button) button.disabled = false;
        if (label)
          label.textContent = auto
            ? "GitHub 승인 확인 중…"
            : "다시 시도할 수 있어요.";
        resolve();
      }
    }
    tick();
  });
}
async function login(beforeRedirect) {
  if (loginCooldown()) {
    if (beforeRedirect) throw Error(loginCooldown() + "초 뒤 다시 로그인해 주세요.");
    return;
  }
  const button = $('[data-act="login"]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const { client } = await call("/config");
    if (!client)
      throw Error(
        "GitHub 앱 등록을 기다리고 있습니다. 등록 완료 후 다시 로그인하세요.",
      );
    const verifier = (session.verifier = uid() + uid());
    const state = (session.state = uid());
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(verifier),
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    beforeRedirect?.(state);
    go(
      "https://github.com/login/oauth/authorize?" +
        new URLSearchParams({
          client_id: client,
          state,
          redirect_uri: location.origin + "/admin/",
          code_challenge: challenge,
          code_challenge_method: "S256",
        }),
    );
  } catch (err) {
    if (button) button.disabled = false;
    throw err;
  }
}
function theme(t) {
  const st = document.documentElement.style;
  for (let k of ["accent", "columns", "size", "font"])
    if (t[k]) st.setProperty("--" + k, t[k] + (k === "size" ? "px" : ""));
  if (t.background)
    document.body.style.backgroundImage = 'url("' + t.background + '")';
  if (t.side && $(".profile"))
    $(".profile").style.backgroundImage = 'url("' + t.side + '")';
}
function info(d) {
  const heading = d.work;
  const details = [
    ...Object.keys(fields)
      .filter((k) => d[k] && !["work", "line"].includes(k))
      .map((k) => fields[k] + " " + d[k]),
    ...["best", "again", "favorite"].filter((k) => d[k]).map((k) => "♥ " + flags[k]),
  ].join("　");
  const rows = [
    heading && `<strong>${esc(heading)}</strong>`,
    d.line && `<p>${esc(d.line)}</p>`,
    details && `<small>${esc(details)}</small>`,
  ].filter(Boolean).join("");
  if (!rows && !d.cover) return "";
  const cover = d.cover ? `<img src="${esc(d.cover)}" alt="표지">` : "";
  return `<div class="facts">${cover}${rows ? `<div>${rows}</div>` : ""}</div>`;
}
function shelf() {
  const panel = $("#recordList"), sidebar = $(".folders");
  const shelves = $(".shelves"), footer = $("#top > footer");
  let banner = $(".homeBanner");
  // A category link can turn a post, tag page or guestbook into the home shelf in place.
  function arrangeHome(home) {
    if (!home) {
      banner?.remove();
      if (footer?.parentElement === panel) $("#top").append(footer);
      return;
    }
    if (!banner) {
      banner = document.createElement("a");
      banner.className = "homeBanner";
      banner.href = "/";
      banner.setAttribute("aria-label", s.name + " 홈으로");
      banner.innerHTML = s.banner
        ? '<div class="hero"><img src="' + esc(s.banner) + '" alt=""></div>'
        : coverPreview(s, {});
    }
    if (!banner.isConnected) shelves.before(banner);
    // Keep the footer inside the scrolling column so it can't push a tall
    // sidebar up behind the banner at the very end of the page.
    if (footer && footer.parentElement !== panel) panel.append(footer);
  }
  const original = $(".shelves > article, #guestbook");
  const initialPath = location.pathname, initialLayout = document.body.dataset.layout;
  const initialTitle = document.title;
  const resolveTag = tagResolver(tags, true);
  let cat, tag, tagPage, tagFilter, oldGroup, allPlay, page, list, reverse;
  const search = $("#search"),
    root = (x) => x.split(sep)[0],
    match = (x, p) => {
      if (allPlay && x === cat)
        return ["게임 › 플레이 일지", "게임 › 후기"].includes(p.category);
      if (oldGroup && x === cat)
        return cat === "감상"
          ? mediaTypes.has(p.category)
          : root(p.category) === "강의·인터뷰" || p.category === "게임 › 기획 분석" || split(p.meta.tags).includes("UIUX");
      return !x || x === p.category || root(p.category) === x;
    };
  const url = (x) => "/?cat=" + encodeURIComponent(x);
  const folders = tree(cats);
  const link = (x, label = x || "전체") =>
    '<a href="' +
    url(x) +
    '"><span>' +
    esc(label) +
    "</span> <small>" +
    posts.filter((p) => match(x, p)).length +
    "</small></a>";
  $("#cats").innerHTML =
    '<h4>카테고리</h4><div class="roots">' +
    link("") +
    join(
      folders,
      (g) =>
        '<div class="group">' +
        link(g.name) +
        (g.kids.length
          ? '<button aria-label="' +
            esc(g.name) +
            ' 하위 카테고리" aria-expanded="false">⌄</button><div class="children">' +
            join(g.kids, (k) => link(g.name + sep + k.name, k.name)) +
            "</div>"
          : "") +
        "</div>",
    ) +
    "</div>";
  $("#cats").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const open = b.getAttribute("aria-expanded") === "true";
    all("#cats button").forEach((x) =>
      x.setAttribute("aria-expanded", "false"),
    );
    b.setAttribute("aria-expanded", String(!open));
  };
  if (current) {
    const cat = current.category;
    $("#crumb").innerHTML = cat
      .split(sep)
      .map(
        (name, i) =>
          '<a href="' + url(i ? cat : name) + '">' + esc(name) + "</a>",
      )
      .join(" › ");
    $("#postTags").innerHTML = join(
      split(current.meta.tags),
      (x) =>
        '<a href="/tags/?tag=' +
        encodeURIComponent(x) +
        '"># ' +
        esc(x) +
        "</a> ",
    );
    if (
      document.referrer.startsWith(location.origin + "/") &&
      history.length > 1
    )
      $("#back").onclick = (e) => {
        e.preventDefault();
        history.back();
      };
  }
  const counts = new Map();
  if (initialLayout === "tags") {
    for (const post of posts)
      for (const name of split(post.meta.tags))
        counts.set(name, (counts.get(name) || 0) + 1);
  }
  $("#notice").innerHTML = join(
    ["notice", "current", "playing", "recommended"].filter((k) => s[k]),
    (k) => "<p>" + esc(s[k]) + "</p>",
  );
  function readLocation() {
    const params = new URLSearchParams(location.search);
    const atStart = location.pathname === initialPath;
    const showOriginal = !!original && atStart;
    const layout = atStart ? initialLayout : "home";
    document.body.dataset.layout = layout;
    homeLogin();
    arrangeHome(layout === "home");
    tagPage = layout === "tags";
    const [folder, previousTag] = priorFolder(
      (showOriginal && current?.category) || params.get("cat") || "", cats,
    );
    cat = folder;
    tag = resolveTag(params.get("tag") || previousTag || "");
    tagFilter = !tag ? [] : tags.includes(tag) ? [tag] : tag.split("·");
    oldGroup = !cats.includes(cat) && ["게임 기획", "감상"].includes(cat);
    allPlay = cat === "게임 › 플레이 기록" && !cats.includes(cat);
    page = Math.max(1, parseInt(params.get("p"), 10) || 1);
    list = params.get("view") === "list" || layout === "blog";
    reverse = params.has("old");
    search.value = params.get("q") || "";
    search.placeholder = tagPage && !tag ? "태그 검색" : "기록 검색";
    search.setAttribute("aria-label", search.placeholder);
    document.title = atStart ? initialTitle : s.name + " | Taste Archive";
    for (const a of all("header nav > a[href='/'], header nav > a[href='/tags/']")) {
      if (a.getAttribute("href") === (tagPage ? "/tags/" : "/") && layout !== "archive-shell")
        a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    // Keep the same folder nodes, including keyboard focus and horizontal scroll.
    for (const a of all("#cats a")) {
      const href = a.getAttribute("href");
      const active = href === url(cat);
      a.classList.toggle("active", active);
      if (active) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
      const toggle = a.nextElementSibling;
      if (toggle?.matches("button"))
        toggle.setAttribute("aria-expanded", String(href === url(root(cat))));
    }
    if (original) {
      if (!showOriginal && !original.hidden) {
        for (const media of all("video, audio", original)) media.pause();
        for (const frame of all("iframe[src]", original)) {
          frame.dataset.pausedSrc = frame.src;
          frame.removeAttribute("src");
        }
        original.dispatchEvent(new Event("leave-post"));
      }
      original.hidden = !showOriginal;
      if (showOriginal) for (const frame of all("iframe[data-paused-src]", original)) {
        frame.src = frame.dataset.pausedSrc;
        delete frame.dataset.pausedSrc;
      }
      const copy = $('#quick [data-act^="copy:"]');
      if (copy) copy.hidden = !showOriginal;
    }
    panel.hidden = showOriginal;
    if (showOriginal) return;
    if (!ratings) {
      ratings = quickRatings(c, call, esc, login);
      ratings.authorize(ownerVerified);
      player().catch(() => {});
    }
    draw();
  }
  function navigate(to) {
    const y = scrollY, menuY = sidebar.scrollTop, fromDetail = panel.hidden;
    to.search = to.searchParams.toString();
    if (to.href !== location.href) history.pushState(null, "", to);
    readLocation();
    sidebar.scrollTop = menuY;
    // The new shelf can be shorter than the old one. Keep the first row
    // visible in that case, without jumping back above the banner.
    const cover = banner?.offsetHeight || 0;
    const start = shelves.getBoundingClientRect().top + scrollY - cover;
    const end = $("#cards").getBoundingClientRect().bottom + scrollY;
    const offset = cover + (innerWidth <= 780 ? sidebar.offsetHeight + 48 : 12);
    const top = fromDetail || y + offset >= end ? Math.min(y, Math.max(0, start - 12)) : y;
    window.scrollTo({ top, behavior: "instant" });
  }
  shelves.addEventListener("click", e => {
    const a = e.target.closest("#cats a, #crumb a, .allInCategory");
    if (!a || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey ||
        e.shiftKey || e.altKey || a.target || a.hasAttribute("download")) return;
    const to = new URL(a.href);
    if (to.origin !== location.origin || to.pathname !== "/" || !to.searchParams.has("cat")) return;
    e.preventDefault();
    if (list) to.searchParams.set("view", "list");
    if (reverse) to.searchParams.set("old", "1");
    navigate(to);
  });
  window.addEventListener("popstate", readLocation);
  search.onkeydown = e => {
    if (panel.hidden && e.key === "Enter" && !e.isComposing)
      navigate(new URL("/?q=" + encodeURIComponent(search.value), location.origin));
  };
  function draw() {
    if (panel.hidden) return;
    const q = search.value.trim().toLowerCase();
    const u = new URL(location.href);
    if (cat) u.searchParams.set("cat", cat);
    if (tag) u.searchParams.set("tag", tag);
    for (const [k, v] of Object.entries({
      q: search.value,
      view: list ? "list" : "",
      old: reverse ? "1" : "",
    }))
      if (v) u.searchParams.set(k, v);
      else u.searchParams.delete(k);
    const syncURL = () => {
      if (page > 1) u.searchParams.set("p", page);
      else u.searchParams.delete("p");
      if (u.href !== location.href) history.replaceState(history.state, "", u);
    };
    const heading = (t, n) =>
      ($("#heading").innerHTML = esc(t) + " <em>" + n + "</em>");
    if (tagPage && !tag) {
      syncURL();
      $("#filters").replaceChildren();
      $("#pages").replaceChildren();
      const query = tagKey(q.replace(/^#+/, ""));
      const visible = tags
        .filter((t) => tagKey(t).includes(query))
        .sort((a, b) => ((counts.get(b) || 0) - (counts.get(a) || 0)) || a.localeCompare(b, "ko"));
      heading("태그", visible.length);
      $("#cards").className = "cloudTags";
      $("#cards").innerHTML =
        join(
          visible,
          (t) =>
            '<a href="?tag=' + encodeURIComponent(t) + '"># ' + esc(t) +
            (counts.get(t) > 1 ? " <span>" + counts.get(t) + "</span>" : "") + "</a>",
        ) || "태그가 없어요.";
      return;
    }
    let rows = posts.filter(
      (p) =>
        match(cat, p) &&
        tagFilter.every((name) => split(p.meta.tags).includes(name)) &&
        (!q || JSON.stringify([{ ...p.meta, categories: [p.category] }, p.body]).toLowerCase().includes(q)),
    );
    if (reverse) rows.reverse();
    rows.sort((a, b) => Number(!!b.meta.pin) - Number(!!a.meta.pin));
    heading(
      tag ? "#" + tag : allPlay ? "플레이 일지·후기" : cat || (q ? "검색 결과" : "최근 기록"),
      rows.length,
    );
    $("#filters").innerHTML =
      (tag ? '<a href="/tags/">전체 태그</a>' : "") +
      btn("order", reverse ? "오래된순 ↑" : "최신순 ↓") +
      '<div class="viewModes" role="group" aria-label="보기 방식">' +
      join(["grid", "list"], (mode) => {
        const selected = list === (mode === "list");
        return '<button type="button" aria-pressed="' + selected +
          '" aria-label="' + (mode === "grid" ? "갤러리" : "목록") +
          '" ' + (selected ? "" : 'data-act="toggle"') + '>' + glyph(mode) + '</button>';
      }) + "</div>";
    const total = Math.ceil(rows.length / s.limit);
    page = Math.min(page, total || 1);
    syncURL();
    $("#cards").className = list ? "list" : tag === "스팀" ? "grid steamGallery" : "grid";
    $("#cards").innerHTML =
      join(rows.slice((page - 1) * s.limit, page * s.limit), (p) => {
        const index = posts.indexOf(p), n = index % 4;
        const score = ratings.control(index);
        const art = p.meta.lockRev
          ? '<span class="lockBadge">🔒 보호글</span>'
          : p.meta.spoiler
            ? "스포일러"
            : p.thumb
              ? '<img loading="lazy" src="' + esc(p.thumb) + '" alt="">'
              : '<div class="inkFrame"><div style="background-image:url(/assets/diary2.png);background-position:' +
                (n % 2 ? 99 : 1) +
                "% " +
                (n > 1 ? 99 : 1) +
                '%"></div></div>';
        return (
          (score ? '<div class="card rateCard">' : '<a class="card" href="' + esc(p.url) + '">') +
          '<div class="pic">' +
          art +
          '</div><div class="copy"><div><em>' +
          esc(p.category.split(sep).at(-1)) +
          "</em><small>" +
          p.date.replaceAll("-", ".") +
          "</small></div><strong>" +
          (score ? '<a class="openCard" href="' + esc(p.url) + '">' : "") +
          (p.meta.pin ? "◆ " : "") +
          esc(p.meta.title) +
          (score ? "</a>" : "") +
          "</strong>" +
          score +
          (score ? "</div></div>" : "</div></a>")
        );
      }) || "<p>아직 기록이 없습니다.</p>";
    const pager = $("#pages");
    pager.replaceChildren();
    if (total > 1) {
      const add = (n, label, icon) => {
        const button = document.createElement("button");
        button.type = "button";
        button.setAttribute("aria-label", label);
        if (icon) {
          button.innerHTML = glyph(icon);
          button.title = label;
          button.disabled = n < 1 || n > total || n === page;
        } else button.textContent = n;
        if (!icon && n === page) {
          button.className = "active";
          button.setAttribute("aria-current", "page");
        }
        button.dataset.act = "pg:" + n;
        pager.append(button);
      };
      add(1, "첫 페이지", "first");
      add(page - 1, "이전 페이지", "previous");
      const start = Math.max(1, Math.min(page - 2, total - 4));
      for (let i = start; i <= Math.min(start + 4, total); i++)
        add(i, i + "페이지");
      add(page + 1, "다음 페이지", "next");
      add(total, "마지막 페이지 (" + total + ")", "last");
    }
  }
  search.oninput = () => {
    page = 1;
    draw();
  };
  panel.onclick = (e) => {
    const a = e.target.closest("button")?.dataset.act;
    if (!a) return;
    if (a === "order") {
      reverse = !reverse;
      page = 1;
    } else if (a === "toggle") list = !list;
    else if (a.startsWith("pg:")) {
      page = +a.slice(3);
      $("#heading").scrollIntoView();
    } else return;
    draw();
  };
  readLocation();
  if (new URLSearchParams(location.search).has("search")) search.focus();
  return draw;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("taste-archive", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("drafts", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function local(method, arg) {
  return new Promise((resolve, reject) => {
    const t = db.transaction("drafts", "readwrite"),
      r = t.objectStore("drafts")[method](arg);
    t.oncomplete = () => resolve(r.result);
    t.onabort = () =>
      reject(Error("기기 저장 실패 · 브라우저 저장 공간을 확인하세요"));
  });
}
function modal(title, html) {
  const d = document.createElement("dialog");
  d.innerHTML =
    `<div class="row"><h2>${esc(title)}</h2>${btn("close", "닫기 ×")}</div>` +
    html;
  document.body.append(d);
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
const nav = [
  ["dash", "대시보드"],
  ["new", "＋ 글쓰기"],
  ["posts", "전체 게시글"],
  ["watchlist", "볼 예정"],
  ["draft", "임시저장"],
  ["trash", "휴지통"],
  ["works", "작품 관리"],
  ["stats", "감상 통계"],
  ["music", "BGM"],
  ["folders", "카테고리 관리"],
  ["banner", "배너 관리"],
  ["guestbook", "방명록 관리"],
  ["taxonomy", "태그 관리"],
  ["media", "이미지 보관함"],
  ["settings", "꾸미기 · 설정"],
  ["backup", "백업"],
];
function panel(title, html) {
  if (location.hash === "#watchlist") history.replaceState({}, "", "/admin/");
  document.body.classList.remove("writing");
  clearInterval(autosave);
  live = null;

  const home = title === "대시보드",
    folders = title === "카테고리 관리";
  const back = btn("dash", "← 관리", "adminBack");
  const primary = ["folders", "draft", "watchlist", "media"];
  const tabs = join(primary, (k) =>
    btn(k, k === "media" ? "이미지" : nav.find(([key]) => key === k)[1]),
  );
  const more = join(
    nav.filter(
      ([k]) => !primary.includes(k) && !["dash", "new", "posts"].includes(k),
    ),
    ([a, l]) => btn(a, l),
  );
  admin.innerHTML =
    (home
      ? '<div id="dashboardHead"></div><div class="row tabs">' +
        tabs +
        '<details class="more"><summary>더보기</summary><div>' +
        more +
        btn("logout", "로그아웃") +
        "</div></details></div>"
      : '<div class="row adminHeading">' +
        back +
        "<h2>" +
        esc(title) +
        "</h2></div>") + html;
  admin.className = home ? "dashboard" : folders ? "categoryManager" : "";
  if (home) {
    $("#dashboardHead").append($(".dashIntro"));
    $(".dashIntro").insertAdjacentHTML(
      "beforeend",
      btn("new", "새 글 쓰기", "phoneNew"),
    );
    $("[data-act=folders]", admin).insertAdjacentHTML(
      "afterbegin",
      glyph("folder"),
    );
    $(".phoneNew").insertAdjacentHTML("afterbegin", glyph("plus"));
  }
  scrollTo(0, 0);
}
function row(p) {
  const i = posts.indexOf(p);
  return `<div class="entry"><a href="${esc(p.url)}">${esc(p.meta.title)}<small>　${p.date} · ${esc(p.category)}</small></a>${ratings.control(i)}${btn("edit:" + i, "수정")}${btn("copy:" + i, "복제")}${btn("delete:" + i, "삭제")}</div>`;
}
// Bridge the gap between the GitHub commit and Pages. Never advance the
// editor's base revision or persist the post body or uploaded files here.
const pendingKey = "archive:publishedEdit";
function pendingEdit() {
  try {
    const edit = JSON.parse(localStorage.getItem(pendingKey));
    if (edit && Date.now() - edit.at < 600000 && /^[a-f0-9]{40}$/.test(edit.sha))
      return edit;
  } catch {}
}
function canRefreshArchive() {
  return !live && !busy && !dirty && !saving && !ratings?.unsaved &&
    !$("dialog[open]") && (!admin ? !!$("#recordList") && !$("#guestbook")
      : admin.classList.contains("dashboard") || !!$("#rows"));
}
async function publishedHead() {
  const res = await fetch("/archive-head.json?t=" + Date.now(), { cache: "no-store" });
  if (res.ok) return (await res.json()).head;
}
function refreshArchive() {
  if (!canRefreshArchive()) return;
  if (admin && $("#rows")) {
    session.archiveFilter = JSON.stringify([$("#find").value, $("#state").value, scrollY]);
    history.replaceState({}, "", "/admin/#" + $("#rows").dataset.view);
  }
  location.reload();
}
function watchEdit(edit) {
  const timer = setInterval(async () => {
    if (pendingEdit()?.sha !== edit.sha) return clearInterval(timer);
    if (document.hidden || !canRefreshArchive()) return;
    const head = await publishedHead().catch(() => null);
    if (head && head !== edit.base && canRefreshArchive()) {
      clearInterval(timer);
      refreshArchive();
    }
  }, 6000);
}
async function status(sha) {
  const el = $("#deploy");
  if (!el) return;
  try {
    const r = await call("/status", { sha });
    const msg =
      {
        success: "배포 완료",
        failure: "배포 실패",
        cancelled: "배포 취소",
        queued: "배포 대기 중",
        in_progress: "블로그에 반영 중",
      }[r.state] || "배포 상태 미확인";
    el.textContent = msg;
    if (r.link) el.href = r.link;
    if (sha && r.state === "success" && $("#fresh")) {
      const edit = pendingEdit();
      const head = edit?.sha === sha ? await publishedHead().catch(() => null) : sha;
      if (!head || head === edit?.base) {
        el.textContent = "공개 페이지 갱신 중…";
        return "waiting";
      }
      const link = $("#fresh");
      if (link) link.hidden = false;
      busy = false;
    }
    return r.state;
  } catch {
    el.textContent = "배포 상태를 확인할 수 없습니다";
  }
}
async function view(a) {
  await saveTail;
  let online = null,
    intro = "<p>현재 브라우저에만 보관됩니다.</p>";
  if (a === "draft" && cloud) {
    panel("임시저장", "<p>동기화 목록을 불러오는 중…</p>");
    const loading = admin.lastElementChild;
    try {
      online = (await call("/drafts/list")).items;
      intro =
        "<h3>모든 기기</h3>" +
        btn("draft", "새로고침") +
        (join(
          online,
          (d) =>
            `<div class="entry">${esc(d.title)}　${new Date(d.saved).toLocaleString()} ${btn("cloudOpen:" + d.id, "이어쓰기")} ${btn("cloudRemove:" + d.id + ":" + d.rev, "동기화 초안 삭제")}</div>`,
        ) || "<p>동기화된 초안이 없습니다.</p>");
    } catch (e) {
      intro =
        "<p>동기화 목록을 불러오지 못했습니다. " +
        esc(e.message) +
        "</p>" +
        btn("draft", "다시 시도");
    }
    if (!loading.isConnected) return;
    intro +=
      "<h3>이 기기에만 저장된 초안</h3><p>이전 초안은 열고 임시저장을 누르면 다른 기기에서도 볼 수 있어요.</p>";
  }
  const drafts = await local("getAll"),
    pending = drafts.filter((d) => !d.trash),
    works = posts.filter((p) => p.meta.work);
  const title = nav.find((x) => x[0] === a)?.[1];
  if (a === "banner") return bannerEditor(title);
  if (a === "watchlist") {
    panel(title, '<section id="watchlist" aria-label="내 감상 목록"></section>');
    history.replaceState({}, "", "/admin/#watchlist");
    $(".adminHeading").insertAdjacentHTML("beforeend", '<small class="onlyMe">나만 보기</small>');
    return watchlist($("#watchlist"), { call, esc, write: writeFromWatchlist });
  }
  if (a === "guestbook") {
    panel(
      title,
      '<a href="/guestbook/">방명록 보기 ↗</a><div id="notes"></div>',
    );
    return showNotes($("#notes"), true);
  }
  if (a === "new") {
    panel(
      title,
      `<div class="row pickHead"><h2>카테고리 선택</h2><button id="addCat">＋ 카테고리 추가</button><button id="manageCats" aria-expanded="false" aria-controls="writeFolders">수정 · 삭제</button></div>
    <div class="pickTree" id="pickCats">${join(tree(cats), ({name,kids}) => kids.length
      ? `<details><summary>${glyph("folder")}${esc(name)}</summary><div>${join(kids,k=>btn("start:"+name+sep+k.name,k.name))}</div></details>`
      : btn("start:" + name, name))}</div><div id="writeFolders" class="categoryManager" hidden></div>`,
    );
    const box = $("#writeFolders"),
      grid = $("#pickCats"),
      manage = $("#manageCats"),
      add = $("#addCat");
    manage.onclick = () => {
      if (
        !box.hidden &&
        dirty &&
        !confirm("저장하지 않은 카테고리 변경을 취소할까요?")
      )
        return;
      dirty = false;
      box.hidden = !box.hidden;
      grid.hidden = add.hidden = !box.hidden;
      manage.setAttribute("aria-expanded", String(!box.hidden));
      manage.textContent = box.hidden ? "수정 · 삭제" : "선택으로 돌아가기";
      box.replaceChildren();
      if (!box.hidden) manageFolders(box, true);
    };
    add.onclick = () => {
      manage.click();
      $('[data-op="new"]', box).click();
    };
    return;
  }
  if (a === "folders") {
    panel(title, "");
    return manageFolders(admin, false);
  }
  function manageFolders(container, fromWriting) {
    return folderManager({
      admin: container,
      cats,
      posts,
      esc,
      modal,
      changed: () => (dirty = true),
      save: (data) =>
        commit({ ...data, head: c.head, action: "tree" }, fromWriting).catch(
          warn,
        ),
    });
  }
  if (a === "dash") {
    const recent = pending.sort((a, b) => b.saved - a.saved)[0];
    panel(
      title,
      '<div class="dashIntro"><div class="inkFrame portrait"><div></div></div><h2>' +
        esc(s.nick === "Cherry Kiwi" ? "체리키위" : s.nick) +
        "의 보관함</h2></div>" +
        (recent
          ? '<div class="resume"><div class="inkFrame draftPic"><div></div></div><div><strong>' +
            esc(recent.title || recent.work || recent.type) +
            "</strong><small>임시저장　·　사진 " +
            (recent.body?.match(/<img |!\[/g) || []).length +
            "장</small></div>" +
            btn("resume:" + recent.id, "이어서 쓰기", "active") +
            "</div>"
          : "") +
        '<section class="recent"><div class="row"><h3>최근 작성한 글</h3>' +
        btn("posts", "전체 보기 →") +
        "</div>" +
        join(
          posts.slice(0, 4),
          (p) =>
            '<a class="recentItem" href="' +
            esc(p.url) +
            '">' +
            (p.thumb && !p.meta.spoiler
              ? '<span class="recentThumb"><img src="' +
                esc(p.thumb) +
                '" alt=""></span>'
              : "") +
            "<div>" +
            esc(p.meta.title) +
            "<small>" +
            esc(p.category) +
            " · " +
            p.date +
            "</small></div><span>›</span></a>",
        ) +
        '</section><p>최근 배포　<a id="deploy">확인 중</a></p>',
    );
    if (recent) {
      const path = thumbnail(recent, draftContent(recent));
      const photo = recent.files?.[path.slice(1)] || path;
      if (photo && /^(data:image\/|\/assets\/)/.test(photo)) {
        const img = new Image();
        img.className = "draftPic";
        img.alt = "";
        img.src = photo;
        $(".draftPic").replaceWith(img);
      }
      $(".resume button").insertAdjacentHTML("afterbegin", glyph("pen"));
    }
    if (cloud) {
      const anchor = $(".recent");
      call("/drafts/list")
        .then(({ items }) => {
          if (!anchor.isConnected || !items?.length) return;
          const latest = items.sort((a, b) => b.saved - a.saved)[0];
          if (recent && recent.saved >= latest.saved) return;
          $(".resume")?.remove();
          anchor.insertAdjacentHTML(
            "beforebegin",
            '<div class="resume"><div class="inkFrame draftPic"><div></div></div><div><strong>' +
              esc(latest.title || "제목 없음") +
              "</strong><small>동기화된 초안</small></div>" +
              btn("cloudOpen:" + latest.id, "이어서 쓰기", "active") +
              "</div>",
          );
          $(".resume button").insertAdjacentHTML("afterbegin", glyph("pen"));
        })
        .catch(() => {});
    }
    status();
  } else if (a === "draft" || a === "trash")
    panel(
      title,
      intro +
        (join(
          drafts
            .filter(
              (d) =>
                !!d.trash === (a === "trash") &&
                (!online || !d.cloudRev || d.unsynced),
            )
            .sort((x, y) => y.saved - x.saved),
          (d) =>
            `<div class="entry">${esc(d.title || d.work || d.type)}　${new Date(d.saved).toLocaleString()} ${btn("resume:" + d.id, d.trash ? "복구 편집" : d.path ? "수정 이어쓰기" : "이어쓰기")} ${btn("discard:" + d.id, "영구 삭제")}</div>`,
        ) || "비어 있습니다."),
    );
  else if (a === "works" || a === "posts") {
    panel(
      title,
      '<input id="find" placeholder="제목 · 분류 · 태그 검색"><select id="state">' +
        options(["전체", "감상 중", "감상 완료", "감상 예정", "즐겨찾기"]) +
        '</select><div id="rows"></div>',
    );
    const filter = () =>
      ($("#rows").innerHTML = join(
        (a === "works" ? works : posts).filter(
          (p) =>
            JSON.stringify({ ...p.meta, categories: [p.category] })
              .toLowerCase()
              .includes($("#find").value.toLowerCase()) &&
            ($("#state").value === "전체" ||
              p.meta.state === $("#state").value ||
              ($("#state").value === "즐겨찾기" && p.meta.favorite)),
        ),
        row,
      ));
    $("#rows").dataset.view = a;
    if (session.archiveFilter) {
      const [query, state, y] = JSON.parse(session.archiveFilter);
      delete session.archiveFilter;
      $("#find").value = query;
      $("#state").value = state;
      requestAnimationFrame(() => scrollTo(0, y));
    }
    $("#find").oninput = $("#state").onchange = filter;
    filter();
  } else if (a === "media") {
    panel(title, "");
    library(admin);
  } else if (a === "settings" || a === "taxonomy") settings(a);
  else if (a === "music") {
    panel(title, "");
    await player(true);
  } else if (a === "stats") {
    const months = uniq(posts.map((p) => p.date.slice(0, 7)));
    panel(
      "감상 통계",
      join(months, (m) => {
        const rows = posts.filter((p) => p.date.startsWith(m)),
          rated = rows.filter((p) => canRate(p.category) && p.meta.rating);
        return (
          "<details><summary>" +
          m +
          "　기록 " +
          rows.length +
          "편　평균 " +
          (rated.length
            ? (
                rated.reduce((sum, p) => sum + p.meta.rating, 0) / rated.length
              ).toFixed(1)
            : "—") +
          "</summary>" +
          join(rows, row) +
          "</details>"
        );
      }),
    );
  } else if (a === "backup") {
    const blob = new Blob([JSON.stringify({ catalog: c, drafts })], {
      type: "application/json",
    });
    panel(
      title,
      `<a download="taste-${day()}.json" href="${URL.createObjectURL(blob)}">글 · 설정 · 기기 초안과 초안 이미지 다운로드</a><p>공개 이미지는 저장소 ZIP에 포함됩니다. 초안 파일은 비공개로 보관하세요.</p><input id="restore" type="file" accept=".json"> 초안 사본 가져오기`,
    );
    $("#restore").onchange = async (e) => {
      for (let d of JSON.parse(await e.target.files[0].text()).drafts)
        await local("put", {
          ...d,
          cloudRev: null,
          unsynced: true,
          id: uid(),
          path: "",
          restore: false,
          trash: false,
          head: c.head,
        });
      view("draft");
    };
  }
}
function library(root, insert = false) {
  const box = document.createElement("div");
  root.append(box);
  box.innerHTML =
    '<input placeholder="경로 또는 사용한 글 검색"><label><input type="checkbox"> 미사용</label><div class="grid"></div>';
  const draw = () => {
    const [q, unused] = all("input", box);
    $(".grid", box).innerHTML = join(
      c.images.filter((x) => !/-thumb\./.test(x)),
      (x) => {
        const uses = posts
          .filter((p) => JSON.stringify(p).includes(x))
          .map((p) => p.meta.title);
        if (JSON.stringify(s).includes(x)) uses.push("블로그 설정");
        if (
          (unused.checked && uses.length) ||
          !(x + uses.join()).toLowerCase().includes(q.value.toLowerCase())
        )
          return "";
        return `<div><img loading="lazy" src="${esc(x)}" alt=""><small>${esc(uses.join(", ") || "미사용")}</small>${btn("url:" + x, "주소 복사")}${insert ? btn("insert:" + x, "삽입") : !uses.length && imagePath.test(x.slice(1)) ? btn("remove:" + x, "삭제") : ""}</div>`;
      },
    );
  };
  box.oninput = draw;
  draw();
}

DOMPurify.addHook("uponSanitizeAttribute", (node, a) => {
  if (a.attrName === "style")
    a.attrValue = a.attrValue
      .split(";")
      .filter(
        (x) =>
          /^\s*(color|background-color|width|font-size|text-align)\s*:\s*[#\w.%, ()-]+$/i.test(
            x,
          ) && !/url/i.test(x),
      )
      .join(";");
});
const clean = (html) =>
  DOMPurify.sanitize(html, {
    ADD_TAGS: ["iframe"],
    ADD_ATTR: ["allowfullscreen"],
    FORBID_TAGS: [
      "style",
      "form",
      "button",
      "textarea",
      "select",
      "svg",
      "math",
    ],
    FORBID_ATTR: ["srcdoc", "name", "id", "contenteditable"],
  });
DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.nodeName === "IFRAME")
    n.setAttribute("referrerpolicy", "strict-origin");
});
DOMPurify.addHook("uponSanitizeElement", (n, { tagName }) => {
  if (
    tagName === "iframe" &&
    !/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]+$/.test(
      n.getAttribute("src") || "",
    )
  )
    n.remove();
});
// Each editing session owns a draft. Only the published record has a stable ID.
function recordId(d) {
  return (d.path && posts.find(p => p.path === d.path)?.meta.id_archive) || d.id;
}
function fromPost(p, copy = false) {
  const m = p.meta;
  return {
    ...m,
    id: uid(),
    title: (copy ? "사본 · " : "") + m.title,
    type: m.type || typeFor(p.category),
    category: p.category,
    tags: split(m.tags).join(", "),
    path: copy ? "" : p.path,
    url: copy ? "" : p.url,
    date: copy ? day() : p.date,
    publishedAt: copy ? "" : kstMinute(Date.parse(m.date || p.date)),
    head: c.head,
    body: p.body,
    baseBody: p.body,
    baseUpdated: m.updated,
    files: {},
    source: true,
  };
}
const templates = {
  분석: "## 분석 대상\n\n## 시스템 구조\n\n## 설계 의도\n\n## 개선 방향",
  공부: "## 핵심 개념\n\n## 배운 점",
  결산: "## 이달의 작품\n\n## 기억에 남은 장면",
};
const commands = {
  bold: "굵게",
  italic: "기울임",
  underline: "밑줄",
  strikeThrough: "취소선",
  justifyLeft: "왼쪽",
  justifyCenter: "가운데",
  justifyRight: "오른쪽",
  insertOrderedList: "번호",
  insertUnorderedList: "목록",
  indent: "들여쓰기",
  outdent: "내어쓰기",
  insertHorizontalRule: "구분선",
  undo: "실행 취소",
  redo: "다시 실행",
  removeFormat: "서식 초기화",
};
const tools = [
  "링크",
  "내부 글",
  "표",
  "체크",
  "각주",
  "이모지",
  "접기",
  "스포일러",
  "강조",
  "YouTube",
  "2열",
  "3열",
  "비교",
];
let range,
  chosen,
  version = 0;
function kstMinute(ms = Date.now()) {
  return new Date(ms + 32400000).toISOString().slice(0, 16);
}
function arrangeEditor() {
  const get = (a) => $('[data-act="' + a + '"]', admin);
  const move = (to, ...nodes) => to.append(...nodes);
  const prefs = $(".preferences"),
    paper = $(".paper"),
    toolsBox = $("#toolbar");
  get("dash").innerHTML = glyph("back") + "<span>글쓰기</span>";
  get("dash").ariaLabel = "관리로 돌아가기";
  // The editor replaces the masthead with its own sticky toolbar.
  const themeButton = $("header .themeToggle");
  if (themeButton) get("save").before(themeButton.cloneNode(true));
  const [time, help, settings, work, rating] = [...prefs.children].slice(1);
  const [category, type, coverBtn, clearBtn, image] = [...settings.children];
  category.className = "chooseCategory";
  time.className = "pubTime";
  const coverRow = document.createElement("div");
  coverRow.className = "coverRow";
  coverRow.innerHTML = '<b>대표 이미지　<small id="coverMode"></small></b>';
  clearBtn.textContent = "자동으로 변경";
  move(coverRow, image, coverBtn, clearBtn);
  coverRow.insertAdjacentHTML("beforeend",
    '<small class="coverHint">사진 한 장을 여기로 끌어다 놓으세요</small>');
  coverRow.ondragover = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.dataTransfer.types.includes("Files")) return;
    e.dataTransfer.dropEffect = "copy";
    coverRow.classList.add("dragging");
  };
  coverRow.ondragleave = (e) => {
    if (!coverRow.contains(e.relatedTarget)) coverRow.classList.remove("dragging");
  };
  coverRow.ondrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    coverRow.classList.remove("dragging");
    const files = [...e.dataTransfer.files];
    if (files.length !== 1) return warn(Error("대표 이미지는 사진 한 장만 선택해 주세요."));
    attach(files, "cover");
  };
  coverBtn.textContent = live.cover ? "변경" : "사진 선택";
  rating.className = "ratingRow";
  const stars = document.createElement("section");
  stars.className = "starSection";
  stars.innerHTML = "<b>나의 별점</b>";
  get("star:0").textContent = "초기화";
  move(stars, $("#stars"), $("#score"), get("star:0"));
  const extra = document.createElement("details");
  extra.innerHTML = "<summary>글 유형과 표시 설정</summary>";
  move(extra, type, rating);
  const tagField = $('[data-key="tags"]');
  const tagBox = document.createElement("label");
  tagBox.className = "tagField";
  tagBox.innerHTML = glyph("tag") + " 태그 추가";
  tagField.placeholder = "쉼표로 구분";
  move(tagBox, tagField, $("#taglist"));
  move(prefs, category, stars, coverRow, work, tagBox, time, help, extra);
  if (mediaTypes.has(live.category)) {
    type.className = "chooseCategory";
    category.after(type);
    extra.firstElementChild.textContent = "표시 설정";
  }
  settings.remove();
  if (!live.path || live.lockRev) {
    category.insertAdjacentHTML(
      "afterend",
      '<label class="lockOption"><input type="checkbox" data-key="locked" ' +
        (live.locked ? "checked " : "") +
        (live.lockRev ? "disabled" : "") +
        "> 비밀번호 보호</label>",
    );
  }
  const files = $("#files"),
    row = files.parentElement;
  row.className = "assetTools";
  const strip = document.createElement("div");
  strip.className = "editStrip";
  paper.insertBefore(strip, row);
  strip.innerHTML =
    '<div class="formatMain"></div>' +
    btn("layout", "사진 배치") +
    btn("tool:링크", "링크") +
    btn("options", "더보기");
  const format = $(".formatMain");
  const block = $("#block");
  block.options[0].textContent = "본문";
  block.options[0].value = "P";
  move(format, block);
  for (const [k, label] of [
    ["bold", "B"],
    ["italic", "𝑰"],
    ["formatQuote", "❝"],
  ]) {
    if (k === "formatQuote")
      format.insertAdjacentHTML("beforeend", btn("quote", label));
    else {
      const command = get("cmd:" + k);
      command.ariaLabel = command.textContent;
      command.textContent = label;
      format.append(command);
    }
  }
  const photo = get("upload");
  photo.innerHTML = glyph("image") + "사진";
  strip.insertBefore(photo, get("layout"));
  get("layout").insertAdjacentHTML("afterbegin", glyph("split"));
  get("tool:링크").insertAdjacentHTML("afterbegin", glyph("link"));
  strip.onmousedown = (e) => {
    if (e.target.closest("button")) e.preventDefault();
  };
  toolsBox.open = false;
  toolsBox.querySelector("summary").textContent = "추가 서식";
  const extraTools = document.createElement("section");
  extraTools.className = "extraTools";
  extraTools.hidden = true;
  strip.after(extraTools);
  move(extraTools, row, toolsBox);
  const quick = document.createElement("div");
  quick.className = "phoneActions";
  quick.innerHTML =
    btn("jumpCat", live.category + " ⌄") + btn("jumpWork", "작품 정보 ＋");
  const draft = live;
  thoughtAssistant({
    quick, modal,
    read() {
      if (live !== draft || !ownerVerified || !quick.isConnected || live.category !== "내생각") return;
      const rich = $("#rich"), body = live.body || "";
      const text = live.source ? body : rich.innerText.trim();
      const preserve = live.source ? !!body.trim() :
        !!rich.querySelector(":not(p, div, br), [style], [class]");
      return { title: live.title || "", body, text, source: live.source, preserve,
        hasBody: preserve || !!text.trim() };
    },
    write(title, body) {
      live.title = $(".paper .title").value = title;
      live.body = body;
      range = null;
      mode();
      touch();
    },
  });
  strip.before(quick);
  const dock = document.createElement("nav");
  dock.className = "writeDock";
  for (const [key, label, icon] of [
    ["upload", "사진", "image"],
    ["layout", "배치", "split"],
    ["format", "서식", "pen"],
    ["tool:링크", "링크", "link"],
    ["jumpPrefs", "설정", "menu"],
  ]) {
    dock.insertAdjacentHTML("beforeend", btn(key, label));
    dock.lastElementChild.insertAdjacentHTML("afterbegin", glyph(icon));
  }
  admin.append(dock);
  const status = $("#saved");
  status.setAttribute("role", "status");
}
function renderBody(record) {
  const html = reviewBody(marked.parse(record.body), record);
  if (!foldsReview(record)) return clean(html);
  const template = document.createElement("template");
  template.innerHTML = clean(html);
  return clean(reviewSections(template.content.childNodes, record.cover,
    (node) => node.outerHTML ?? (node.nodeType === 3 ? esc(node.data) : "")));
}
function newPost(category, type = typeFor(category), values = {}) {
  const folder = mediaFolder(type);
  if (folder && category === folder.split(sep)[0] && cats.includes(folder)) category = folder;
  return editor({
    type, category,
    tags: mediaTypes.has(category) ? typeLabel(type) : "",
    id: uid(), head: c.head, files: {},
    body: s.template || (canRate(category) ? reviewTemplate : templates[type] || ""),
    source: false,
    ...values,
  });
}
function writeFromWatchlist({ type, title, completed }) {
  const group = type === "게임" ? "게임 › 후기" : mediaFolder(type) || "기타";
  const category = [group, type, group.split(sep)[0]].find(k => cats.includes(k))
    || cats.find(k => typeFor(k) === type);
  if (!category) {
    const d = modal("카테고리 선택", '<div class="types"></div>');
    for (const name of cats) {
      const b = document.createElement("button");
      b.textContent = name;
      b.onclick = () => { d.close(); start(name); };
      $(".types", d).append(b);
    }
    return;
  }
  start(category);
  function start(name) {
    history.replaceState({}, "", "/admin/");
    newPost(name, type, {
      title, work: title, state: completed ? "감상 완료" : "감상 예정",
      finished: completed ? kstMinute(completed).slice(0, 10) : "",
    });
  }
}
function editor(d) {
  if (!cats.includes(d.category)) {
    const moved = draftFolder(d.category || "", cats, d.tags, d.type);
    d.category = posts.find((p) => p.path === d.path)?.category ||
      (cats.includes(moved) ? moved : cats[0]);
    alert("기존 분류가 변경됐어요. 발행 전에 카테고리를 확인해 주세요.");
  }
  if (d.path && d.publishedAt === undefined) {
    const p = posts.find((p) => p.path === d.path);
    if (p) d.publishedAt = kstMinute(Date.parse(p.meta.date || p.date));
  }
  document.body.classList.add("writing");
  admin.className = "";
  scrollTo(0, 0);
  live = d;
  dirty = false;
  range = null;
  chosen = null;
  clearInterval(autosave);
  const f = (k, l) =>
    `<label>${l}<input data-key="${k}" value="${esc(d[k])}" type="${["started", "finished"].includes(k) ? "date" : "text"}" ${k === "work" ? 'list="worklist"' : ""}></label>`;
  admin.innerHTML = `<div class="bar row">${btn("dash", "← 관리")}<small id="saved">${cloud && d.cloudRev && !d.unsynced ? "동기화된 초안" : cloud ? "2분마다 자동 동기화" : "이 기기 초안"}</small>${btn("save", "임시저장")}${btn("preview", "미리보기")}${btn("publish", "발행", "active")}</div>
 <div id="form"><section class="preferences"><h3>기록 설정</h3><label>발행 시각 · 한국 시간<input type="datetime-local" data-key="publishedAt" max="${kstMinute()}" value="${esc(d.publishedAt)}"></label><small>비워 두면 발행할 때의 현재 시각을 사용해요.</small><div class="row"><label>카테고리<select aria-label="카테고리" data-key="category">${options(cats, d.category)}</select></label><label>글 유형<select aria-label="유형" data-key="type">${options(types, d.type)}</select></label>${btn("cover", "대표 이미지")}${btn("clearCover", "표지 해제")}<img id="cover" width="50" alt=""></div>
 <details><summary>작품 정보　·　${esc(d.type)}</summary><div class="fields">
 ${join(Object.entries(fields), ([k, l]) => (k === "state" ? `<label>감상 상태<select data-key="state">${options(["", "감상 완료", "감상 중", "감상 예정"], d.state)}</select></label>` : f(k, l)))}
 </div><datalist id="worklist">${options(uniq(posts.map((x) => x.meta.work)))}</datalist>
 </details><div class="row"><div id="stars">${join([1, 2, 3, 4, 5], (n) => btn("star:" + n, "★"))}</div><b id="score"></b>${btn("star:0", "별점 없음")}
 ${join(Object.entries(flags), ([k, l]) => `<label><input type="checkbox" data-key="${k}" ${d[k] ? "checked" : ""}> ${l}</label>`)}</div>
 </section><section class="paper"><input class="title" data-key="title" placeholder="제목을 입력하세요" value="${esc(d.title)}"><div class="row">${btn("mode", d.source ? "기본 모드" : "Markdown 모드")}<input type="file" id="files" multiple accept="image/png,image/jpeg,image/gif,image/webp" hidden>${btn("upload", "＋ 이미지")}${btn("library", "보관함")}<label><input type="checkbox" id="original"> 원본 보존</label><small id="progress"></small></div>
 <details id="toolbar" ${innerWidth > 650 ? "open" : ""}><summary>서식 도구</summary>
 <select id="block">${options(["P", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "PRE"])}</select><select id="fontSize">${options(["크기", 1, 2, 3, 4, 5, 6, 7])}</select>
 ${join(Object.entries(commands), ([k, l]) => btn("cmd:" + k, l))}
 글자<input type="color" id="foreColor"> 형광펜<input type="color" id="hiliteColor" value="#ffec99">${join(
   tools.filter((k) => k !== "링크"),
   (k) => btn("tool:" + k, k),
 )}</details>
 <div id="rich" class="prose" contenteditable="true" data-help="내용을 입력하세요. 이미지를 끌어 놓거나 Ctrl + V로 붙여넣으세요."></div>
 <textarea id="md" placeholder="Markdown · HTML 원문"></textarea>
 <input data-key="tags" list="taglist" placeholder="태그를 쉼표로 구분하세요" value="${esc(d.tags)}"><datalist id="taglist">${options(tags)}</datalist></section></div>`;
  arrangeEditor();
  const rich = $("#rich"),
    md = $("#md");
  function remember() {
    const sel = getSelection();
    if (sel.rangeCount && rich.contains(sel.anchorNode))
      range = sel.getRangeAt(0).cloneRange();
  }
  rich.onkeyup = rich.onmouseup = rich.onblur = remember;
  rich.onclick = (e) => {
    const fig = e.target.closest("figure[data-cover-label]");
    if (
      fig &&
      e.target === fig &&
      e.clientY - fig.getBoundingClientRect().top <= 36 &&
      e.clientX - fig.getBoundingClientRect().left <= 95
    ) {
      const img = $("img", fig);
      live.cover = img.dataset.src || img.getAttribute("src");
      cover();
      touch();
      return;
    }
    if (e.target.tagName === "IMG") imageDialog(e.target);
  };
  $("#toolbar").onmousedown = (e) => {
    if (e.target.tagName === "BUTTON") e.preventDefault();
  };
  for (const k of ["block", "fontSize", "foreColor", "hiliteColor"])
    $("#" + k).onchange = (e) =>
      command(k === "block" ? "formatBlock" : k, e.target.value);
  $("#form").oninput = (e) => {
    const el = e.target,
      k = el.dataset.key;
    if (k) {
      const previous = d[k];
      d[k] = el.type === "checkbox" ? el.checked : el.value;
      if (k === "publishedAt") delete d.date;
      if (k === "type") {
        const choices = mediaTypes.get(d.category);
        if (choices?.includes(previous)) {
          const labels = split(d.tags);
          const i = labels.findIndex(t => t === previous || t === typeLabel(previous));
          if (i >= 0) {
            if (choices.includes(d.type)) labels[i] = typeLabel(d.type);
            else labels.splice(i, 1);
            $('[data-key="tags"]').value = d.tags = uniq(labels).join(", ");
          }
        }
        const folder = mediaFolder(d.type);
        if (folder && choices?.includes(d.type) && cats.includes(folder))
          syncCategory(folder);
        else visibility();
      }
      if (k === "category") syncCategory(d.category, previous);
      if (k === "work") {
        const match = posts.find((p) => p.meta.work === d.work);
        if (match)
          for (const x of [
            "studio",
            "director",
            "year",
            "platform",
            "genre",
            "developer",
            "original",
          ])
            if (!d[x])
              $('[data-key="' + x + '"]').value = d[x] = match.meta[x] || "";
      }
    }
    if (el === rich || rich.contains(el)) syncRich();
    if (el === md) d.body = md.value;
    if (el === md || k === "locked" || k === "spoiler") cover();
    touch();
  };
  $("#form").onpaste = (e) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      remember();
      attach(files);
    } else if (rich.contains(e.target)) {
      e.preventDefault();
      command("insertText", e.clipboardData.getData("text/plain"));
    }
  };
  $("#form").ondragover = (e) => e.preventDefault();
  $("#form").ondrop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.files.length) attach([...e.dataTransfer.files]);
  };
  $("#files").onchange = (e) => {
    attach([...e.target.files], e.target.dataset.kind);
    e.target.value = "";
  };
  mode();
  stars();
  visibility();
  let nextSync = Date.now() + syncInterval;
  autosave = setInterval(() => {
    if (live !== d || busy || saving) return;
    const sync = cloud && Date.now() >= nextSync;
    if (sync) nextSync = Date.now() + syncInterval;
    if (dirty || (sync && d.unsynced && ownerVerified))
      save(false, !sync).catch(warn);
  }, localInterval);
}
function syncCategory(category, previous = live.category) {
  if (category !== previous) {
    const oldType = live.type;
    const next = typeFor(category);
    if (mediaTypes.has(category) || category.startsWith("게임 › ")) {
      live.type = next;
      $('[data-key="type"]').value = next;
    }
    const tags = split(live.tags);
    const index = tags.findIndex(t => t === oldType || t === typeLabel(oldType));
    if (index >= 0 && mediaTypes.has(previous) && oldType !== live.type)
      tags.splice(index, 1);
    if (mediaTypes.has(category) && !tags.includes(typeLabel(live.type))) tags.unshift(typeLabel(live.type));
    $('[data-key="tags"]').value = live.tags = tags.join(", ");
  }
  live.category = category;
  $('[data-key="category"]').value = category;
  $('[data-act="jumpCat"]').textContent = category + " ⌄";
  stars();
  visibility();
}
function visibility() {
  $(".phoneActions").classList.toggle("withThoughts", live.category === "내생각");
  $('[data-key="type"]').parentElement.hidden = mediaTypes.has(live.category) && live.category.includes(sep);
  $(".preferences .fields").previousElementSibling.textContent = "작품 정보　·　" + typeLabel(live.type);
  for (const k of ["director", "year", "episode", "studio"]) {
    const input = $('[data-key="' + k + '"]');
    input.parentElement.firstChild.nodeValue = fieldName(live.type, k);
    if (k === "year") input.placeholder = live.type === "영화" ? "1975 · 호주" : "";
  }
  for (const [k, ts] of Object.entries({
    developer: ["게임", "분석"],
    hours: ["게임", "분석"],
    director: [...videoTypes, ...readingTypes],
    episode: ["드라마", "다큐", "애니", "만화", "웹툰", "게임"],
  }))
    $('[data-key="' + k + '"]').parentElement.hidden = !ts.includes(live.type);
}
function touch() {
  dirty = true;
  version++;
  const undo = $(".thoughtUndo");
  if (undo) undo.hidden = true;
  $("#saved").textContent = "자동 저장 대기 중";
}
function stars() {
  $(".starSection").hidden = !canRate(live.category);
  all("#stars button").forEach((b, i) =>
    b.style.setProperty(
      "--fill",
      Math.min(100, Math.max(0, ((live.rating || 0) - i) * 100)) + "%",
    ),
  );
  $("#score").textContent = live.rating || "";
  $('[data-act="star:0"]').hidden = !live.rating;
}
let saveTail = Promise.resolve();
function save(required = false, localOnly = false) {
  if (!live) return Promise.resolve();
  const target = live,
    v = version,
    snap = structuredClone(target);
  const status = (msg) => {
    if (live === target && version === v) $("#saved").textContent = msg;
  };
  saving++;
  status("저장 중…");
  const task = saveTail
    .then(async () => {
      snap.cloudRev = target.cloudRev;
      snap.saved = Date.now();
      snap.unsynced = cloud;
      try {
        await local("put", snap);
      } catch (e) {
        status("기기 저장 실패");
        throw e;
      }
      target.saved = snap.saved;
      target.unsynced = cloud;
      if (live === target && version === v) dirty = false;
      if (!cloud) return status("기기 저장 " + new Date().toLocaleTimeString());
      if (localOnly)
        return status(
          ownerVerified
            ? "기기 저장 " +
                new Date().toLocaleTimeString() +
                " · 2분마다 동기화"
            : "기기 저장 완료 · 로그인 필요",
        );
      status("기기 저장 완료 · 동기화 중…");
      try {
        if (!ownerVerified) throw Error("다시 로그인하세요.");
        target.cloudRev = snap.cloudRev = await uploadDraft(
          call,
          snap,
          (n, total) => status("동기화 중 " + n + "/" + total),
        );
      } catch (e) {
        status("이 기기에만 저장됨 · " + e.message);
        if (required) throw e;
        return;
      }
      target.unsynced = snap.unsynced = false;
      try {
        await local("put", snap);
      } catch {
        return status("동기화 완료 · 기기 사본 갱신 실패");
      }
      status("동기화 완료 " + new Date().toLocaleTimeString());
    })
    .finally(() => saving--);
  saveTail = task.catch(() => {});
  return task;
}
function showImages(root) {
  for (let img of all("img", root)) {
    const path = img.getAttribute("src") || "",
      data = live?.files?.[path.slice(1)];
    if (data) {
      img.dataset.src = path;
      img.src = data;
    }
  }
}
function draftContent(draft) {
  const template = document.createElement("template");
  template.innerHTML = clean(marked.parse(draft.body || ""));
  return template.content;
}
function cover() {
  const root = live.source ? draftContent(live) : $("#rich");
  const path = live.cover || firstImage(root);
  let markedCover = false;
  for (const fig of all("#rich figure")) {
    const img = $("img", fig);
    if (!img) continue;
    const selected = !markedCover && !!path &&
      (img.dataset.src || img.getAttribute("src")) === path;
    if (selected) markedCover = true;
    fig.dataset.coverLabel = selected ? (live.cover ? "★ 대표" : "★ 자동") : "☆ 대표 지정";
    fig.toggleAttribute("data-is-cover", selected);
  }
  const el = $("#cover");
  $("#coverMode").textContent = live.locked || live.spoiler ? "목록에서 숨김"
    : live.cover ? "직접 지정" : path ? "자동 · 본문 첫 이미지" : "첫 이미지를 자동으로 사용해요";
  el.hidden = !path;
  $('[data-act="cover"]').textContent = live.cover ? "변경" : "사진 선택";
  $('[data-act="clearCover"]').hidden = !live.cover;
  const src = live.files?.[path.slice(1)] || path;
  if (!src) el.removeAttribute("src");
  else if (el.getAttribute("src") !== src) el.setAttribute("src", src);
}
function mode() {
  const d = live;
  $("#rich").hidden = $("#toolbar").hidden = d.source;
  $(".formatMain").hidden = d.source;
  $(".paper").classList.toggle("sourceMode", d.source);
  if (d.source) $(".extraTools").hidden = false;
  $("#md").hidden = !d.source;
  $('[data-act="mode"]').textContent = d.source ? "기본 모드" : "Markdown 모드";
  if (d.source) $("#md").value = d.body;
  else {
    $("#rich").innerHTML = clean(marked.parse(d.body));
    showImages($("#rich"));
  }
  cover();
}
function syncRich() {
  const copy = $("#rich").cloneNode(true);
  for (const el of all("details", copy)) el.removeAttribute("open");
  for (const img of all("img[data-src]", copy)) {
    img.setAttribute("src", img.dataset.src);
    delete img.dataset.src;
  }
  for (const fig of all("figure", copy)) {
    delete fig.dataset.coverLabel;
    fig.removeAttribute("data-is-cover");
  }
  live.body = copy.innerHTML;
  cover();
}
function command(k, v) {
  const r = $("#rich");
  r.focus();
  if (range && r.contains(range.startContainer)) {
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
  document.execCommand(k, false, v);
  if (getSelection().rangeCount)
    range = getSelection().getRangeAt(0).cloneRange();
  syncRich();
  touch();
}
function insert(html) {
  if (live.source) {
    const m = $("#md");
    m.setRangeText("\n" + html + "\n", m.selectionStart, m.selectionEnd, "end");
    live.body = m.value;
    cover();
    touch();
  } else {
    command("insertHTML", html);
    showImages($("#rich"));
  }
}
function tool(k) {
  const selection = esc(getSelection().toString()) || "내용";
  if (k === "내부 글") {
    modal(
      "글 선택",
      join(posts, (p, i) => btn("link:" + i, p.meta.title)),
    );
    return;
  }
  if (k === "링크") {
    const url = prompt("https://");
    if (/^https?:\/\//.test(url))
      insert(
        `<a href="${esc(url)}">${selection === "내용" ? esc(url) : selection}</a>`,
      );
    return;
  }
  if (k === "YouTube") {
    const id = prompt("YouTube 주소")?.match(
      /(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/,
    )?.[1];
    if (id)
      insert(
        `<iframe src="https://www.youtube-nocookie.com/embed/${id}" referrerpolicy="strict-origin" allowfullscreen></iframe>`,
      );
    return;
  }
  if (["2열", "3열", "비교"].includes(k)) {
    pick(k);
    return;
  }
  insert(
    {
      표: "<table><tbody><tr><th>항목</th><th>설명</th></tr><tr><td>1</td><td>내용</td></tr></tbody></table><p><br></p>",
      체크: "<p>☐ 할 일</p>",
      각주: "<sup>[" + esc(prompt("각주 내용") || "") + "]</sup>",
      이모지: esc(prompt("이모지", "🍒") || ""),
      강조: '<blockquote class="box">' + selection + "</blockquote>",
      접기:
        "<details open><summary>더 보기</summary><p>" +
        selection +
        "</p></details>",
      스포일러:
        "<details><summary>스포일러</summary><p>" +
        selection +
        "</p></details>",
    }[k],
  );
}
function pick(kind) {
  $("#files").dataset.kind = kind;
  $("#files").click();
}
const dataURL = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
async function photo(file, d, original) {
  const ext = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
  }[file.type];
  if (!ext || file.size > 16000000)
    throw Error("PNG, JPG, GIF, WebP 각각 16MB 이하만 지원합니다.");
  const base =
    "assets/images/posts/" + day().slice(0, 4) + "/" + recordId(d) + "/" + uid();
  const raw = await dataURL(file),
    img = new Image();
  img.src = raw;
  await img.decode();
  const convert = (limit, quality) => {
    const canvas = document.createElement("canvas"),
      ratio = Math.min(
        1,
        limit / Math.max(img.naturalWidth, img.naturalHeight),
      );
    canvas.width = Math.max(1, img.naturalWidth * ratio);
    canvas.height = Math.max(1, img.naturalHeight * ratio);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", quality);
  };
  const thumb = convert(420, 0.9);
  if (thumb.startsWith("data:image/webp"))
    d.files[base + "-thumb.webp"] = thumb;
  let path = base + "." + ext,
    value = raw;
  if (ext === "jpg" && !original) {
    const webp = convert(3840, 0.96);
    if (webp.startsWith("data:image/webp") && webp.length < raw.length) {
      value = webp;
      path = base + ".webp";
    }
  }
  d.files[path] = value;
  return "/" + path;
}
function figure(x) {
  return `<figure><img src="${esc(x)}" alt=""><figcaption></figcaption></figure>`;
}
async function attach(files, kind = "") {
  if (busy || !files.length) return;
  busy = true;
  try {
    const paths = [];
    for (const f of files) {
      $("#progress").textContent =
        `처리 중 ${paths.length + 1} / ${files.length}`;
      paths.push(await photo(f, live, $("#original").checked));
      touch();
    }
    if (kind === "cover") {
      live.cover = paths[0];
      cover();
    } else if (kind === "replace") {
      if (live.cover === (chosen.dataset.src || chosen.getAttribute("src"))) {
        live.cover = paths[0];
        cover();
      }
      chosen.src = chosen.dataset.src = paths[0];
      showImages($("#rich"));
      syncRich();
    } else {
      const col =
        kind === "3열" ? 3 : kind === "2열" || kind === "비교" ? 2 : 1;
      const html = join(paths, figure);
      insert(
        (col > 1 ? `<div class="pair n${col}">${html}</div>` : html) +
          "<p><br></p>",
      );
    }
    $("#progress").textContent = paths.length + "장 준비 완료";
    await save();
  } catch (e) {
    warn(e);
    $("#progress").textContent = "첨부 실패 · 다시 선택하세요";
  } finally {
    busy = false;
  }
}
function imageDialog(img) {
  chosen = img;
  const x = img.dataset.src || img.getAttribute("src"),
    fig = img.closest("figure");
  const m = modal(
    "이미지 편집",
    `<label>가로 폭 % <input id="width" type="number" min="5" max="100" value="${parseInt(img.style.width) || 100}"></label><select id="align">${options(["left", "center", "right"], fig?.style.textAlign || "center")}</select>
 <label>대체 텍스트<input id="alt" value="${esc(img.alt)}"></label><label>캡션<input id="caption" value="${esc(fig?.querySelector("figcaption")?.textContent)}"></label>
 ${join(["적용", "교체", "삭제", "대표 지정", "앞으로", "뒤로", "스포일러", "크게 보기"], (k) => btn("image:" + k, k))}`,
  );
  m.onclick = (e) => {
    if (!e.target.dataset.act?.startsWith("image:")) return;
    const k = e.target.textContent;
    if (k === "크게 보기") {
      const i = new Image();
      i.src = img.src;
      m.append(i);
      return;
    }
    let f = fig;
    if (!f) {
      f = document.createElement("figure");
      img.replaceWith(f);
      f.append(img);
    }
    if (k === "적용") {
      img.removeAttribute("width");
      img.style.width = Math.min(100, Math.max(5, +$("#width").value)) + "%";
      img.alt = $("#alt").value;
      f.style.textAlign = $("#align").value;
      let cap = $("figcaption", f) || document.createElement("figcaption");
      cap.textContent = $("#caption").value;
      f.append(cap);
    }
    if (k === "교체") pick("replace");
    if (k === "삭제") {
      f.remove();
      if (live.cover === x) {
        live.cover = "";
        cover();
      }
    }
    if (k === "대표 지정") {
      live.cover = x;
      cover();
    }
    if (k === "앞으로") f.previousElementSibling?.before(f);
    if (k === "뒤로") f.nextElementSibling?.after(f);
    if (k === "스포일러") {
      const box = document.createElement("details");
      box.innerHTML = "<summary>스포일러 이미지</summary>";
      f.replaceWith(box);
      box.append(f);
    }
    syncRich();
    touch();
    m.close();
  };
}

function settings(a) {
  const config = { ...s },
    files = {},
    id = uid();
  const tax = a === "taxonomy";
  panel(
    tax ? "태그 관리" : "꾸미기 · 설정",
    `<div class="fields">${join(
      Object.entries(prefs).filter(
        ([k]) =>
          !k.startsWith("banner") &&
          k !== "categories" &&
          tax === (k === "tags"),
      ),
      ([k, l]) =>
        `<label>${l}<textarea data-pref="${k}">${esc(config[k] ?? "")}</textarea>${mediaKeys.includes(k) ? `<input type="file" accept="image/*" data-photo="${k}">` : ""}</label>`,
    )}</div>
 ${tax ? join(tags, (x) => esc(x) + " " + posts.filter((p) => split(p.meta.tags).includes(x)).length + "　") : ""}
 <div class="row">${btn("sample", "미리보기")}${btn("apply", "변경 저장", "active")}</div>`,
  );
  if (tax) {
    const box = document.createElement("section");
    admin.append(box);
    box.innerHTML =
      '<h3>분류 변경 · 통합</h3><select id="kind"><option value="tags">태그</option></select> <select id="old"></select> <input id="dest" placeholder="변경하거나 합칠 이름">' +
      btn("move", "선택한 글 이동") +
      '<div id="bulk"></div>';
    const show = () => {
      const x = $("#old").value;
      $("#bulk").innerHTML = join(
        posts.filter((p) =>
          $("#kind").value === "tags"
            ? split(p.meta.tags).includes(x)
            : p.category === x,
        ),
        (p) =>
          '<label style="display:block"><input type="checkbox" checked value="' +
          esc(p.path) +
          '"> ' +
          esc(p.meta.title) +
          "</label>",
      );
    };
    const reset = () => {
      $("#old").innerHTML = options($("#kind").value === "tags" ? tags : cats);
      show();
    };
    $("#kind").onchange = reset;
    $("#old").onchange = show;
    reset();
    $('[data-act="move"]').onclick = () => {
      if (dirty) return warn(Error("먼저 목록 편집을 저장하세요."));
      const paths = all("#bulk input:checked").map((x) => x.value);
      if (paths.length && confirm(paths.length + "개 글의 분류를 변경할까요?"))
        commit({
          action: "classify",
          key: $("#kind").value,
          old: $("#old").value,
          dest: $("#dest").value,
          paths: paths.length === all("#bulk input").length ? null : paths,
          head: c.head,
        }).catch(warn);
    };
  }
  all("[data-pref]").forEach(
    (el) =>
      (el.oninput = () => {
        config[el.dataset.pref] = el.value;
        dirty = true;
      }),
  );
  all("[data-photo]").forEach(
    (el) =>
      (el.onchange = async () => {
        busy = true;
        try {
          const k = el.dataset.photo;
          el.previousElementSibling.value = config[k] = await photo(
            el.files[0],
            { files, id },
            true,
          );
          dirty = true;
        } catch (e) {
          warn(e);
        } finally {
          busy = false;
        }
      }),
  );
  $('[data-act="sample"]').onclick = () => {
    theme(config);
    const m = modal(
      config.name,
      `${coverPreview(config, files)}<h3>${esc(config.nick)}</h3><p>${esc(config.intro)}</p><p>${esc(config.bio)}</p>`,
    );
    showImagesFor(m, files);
  };
  $('[data-act="apply"]').onclick = () =>
    commit({ action: "settings", settings: config, files, head: c.head }).catch(
      warn,
    );
}
function showImagesFor(root, files) {
  for (const im of all("img", root)) {
    const k = (im.getAttribute("src") || "").slice(1);
    if (files[k]) im.src = files[k];
  }
}
async function lockProof(password, id) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    bytes.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: bytes.encode("taste-archive:" + id),
      iterations: 600000,
      hash: "SHA-256",
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
async function readProtected(p, password, showMedia = false) {
  const rev = p.meta.lockRev;
  const { token, pieces, media } =
    password === undefined
      ? await call("/locked/owner", { rev })
      : await call("/locked/open", {
          rev,
          proof: await lockProof(password, p.meta.id_archive),
          postProof: await digest(await lockProof(password, "default-v1") + ":" + p.meta.id_archive),
        });
  const parts = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < pieces) {
        const seq = next++;
        parts[seq] = (await call("/locked/part", { token, seq })).data;
      }
    }),
  );
  const data = JSON.parse(parts.join(""));
  const files = {};
  for (const [path, base64] of Object.entries(data.files || {})) {
    const mime = {
      jpg: "jpeg",
      jpeg: "jpeg",
      gif: "gif",
      png: "png",
      webp: "webp",
    }[path.split(".").pop()];
    if (mime) files[path] = "data:image/" + mime + ";base64," + base64;
  }
  return {
    ...data.notes,
    ...(showMedia ? { media } : {}),
    body: data.body,
    cover: data.cover || "",
    tags: data.tags || "",
    files,
    locked: true,
  };
}
function protectedPage(p) {
  const root = $(".prose .text");
  root.innerHTML =
    '<form class="lockedForm"><h2>비밀번호로 보호된 글이에요</h2><label>글 비밀번호<input autocomplete="off" type="password" required maxlength="128"></label><button class="active">열기</button><p role="status"></p></form>';
  const form = $("form", root),
    input = $("input", form),
    status = $("p", form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    await reveal(input.value);
  };
  async function reveal(password) {
    const buttons = all("button", form);
    buttons.forEach((b) => (b.disabled = true));
    status.textContent = "확인 중…";
    try {
      const data = { ...await readProtected(p, password, true), category: p.category };
      if (root.closest("article").hidden) return;
      const template = document.createElement("template");
      template.innerHTML = renderBody(data);
      for (const figure of template.content.querySelectorAll("figure[data-clip]")) {
        const video = document.createElement("video");
        if (!/^[a-f0-9-]{36}$/.test(figure.dataset.clip)) continue;
        video.controls = true;
        video.playsInline = true;
        video.crossOrigin = "anonymous";
        video.preload = "none";
        video.setAttribute("aria-label", figure.textContent.trim());
        video.src = api + "/locked/video/" + figure.dataset.clip + "?ticket=" + encodeURIComponent(data.media);
        video.addEventListener("error", () => {
          video.after("영상을 불러올 수 없어요. 새로고침 후 글을 다시 열어 주세요.");
        }, { once: true });
        figure.append(video);
        figure.closest("details")?.addEventListener("toggle", e => {
          if (!e.target.open) video.pause();
        });
        video.onplay = () => all("video", root).forEach(v => { if (v !== video) v.pause(); });
      }
      showImagesFor(template.content, data.files);
      input.value = "";
      root.replaceChildren(template.content);
      const article = root.closest("article");
      if (isReview(data)) {
        article.classList.add("reviewPost");
        $("h1", article).hidden = true;
        $("#info").innerHTML = reviewHeader({ ...data, title: p.meta.title });
        showImagesFor($("#info"), data.files);
      } else if (data.work || data.line)
        $("#info").innerHTML = info(data);
      $("#postTags").textContent = split(data.tags)
        .map((x) => "# " + x)
        .join("　");
      function relock() {
        window.removeEventListener("pagehide", relock);
        article.removeEventListener("leave-post", relock);
        root.replaceChildren(form);
        status.textContent = "";
        $("#info").replaceChildren();
        article.classList.remove("reviewPost");
        $("h1", article).hidden = false;
        $("#postTags").replaceChildren();
      }
      window.addEventListener("pagehide", relock);
      article.addEventListener("leave-post", relock);
    } catch (err) {
      status.textContent = err.message;
      input.select();
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }
  if (api) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ownerOpen";
    b.hidden = !ownerVerified;
    b.textContent = "관리자로 열기";
    b.onclick = () => reveal();
    form.append(b);
  }
}
async function editable(p, copy = false) {
  const d = fromPost(p, copy);
  if (!p.meta.lockRev) return d;
  const data = await readProtected(p);
  const result = { ...d, ...data, source: false };
  if (copy) delete result.lockRev;
  return result;
}
function publish() {
  if (!live.title?.trim() && !live.work?.trim())
    throw Error("제목이나 작품명을 입력하세요");
  // Existing public posts already have their publication settings in the editor.
  if (live.path && !live.restore && !live.lockRev && !live.locked) {
    const time = $('[data-key="publishedAt"]');
    time.max = kstMinute();
    if (!time.reportValidity()) return;
    live.tags = tidyTags(live.tags || "", tags);
    $('[data-key="tags"]').value = live.tags;
    return commit({ ...live, action: "save" });
  }
  const m = modal(
    "게시글 발행 설정",
    `<p>${esc(live.title || live.work)}</p>
${
  !live.path || live.lockRev
    ? `<label class="lockOption"><input id="protectedMode" type="checkbox" ${live.locked ? "checked" : ""} ${live.lockRev ? "disabled" : ""}> 비밀번호 보호</label>
<div id="lockOptions" ${live.locked ? "" : "hidden"}><small>제목, 카테고리, 발행일은 공개돼요. 본문과 첨부 파일은 비밀번호로 보호돼요.</small><label>${live.lockRev ? "새 비밀번호 · 비워 두면 기존 비밀번호 유지" : "글 비밀번호 · 비워 두면 기본 비밀번호 사용"}<input type="password" id="lockPass" autocomplete="new-password" minlength="6" maxlength="128" placeholder="직접 지정할 때만 6자 이상"></label><label>비밀번호 확인<input type="password" id="lockCheck" autocomplete="new-password" maxlength="128"></label></div>`
    : ""
}<label>카테고리<select id="pubcat">${options(cats, live.category)}</select></label>
 <label>태그<input id="pubtags" value="${esc(live.tags)}"></label><label>발행 시각 · 한국 시간<input id="pubtime" type="datetime-local" max="${kstMinute()}" value="${esc(live.publishedAt)}"></label><small>비워 두면 지금 시각으로 발행합니다. 예약 발행은 지원하지 않아요.</small>
 <span id="pubCover">대표 이미지 · ${esc($("#coverMode").textContent)}</span>　${live.pin ? "상단 고정" : ""}　${live.spoiler ? "스포일러" : ""}
 <p id="publicNote" ${live.locked ? "hidden" : ""}>공개로 발행한 내용은 저장소 이력에 남습니다.</p>${btn("confirm", "발행하기", "active")}`,
  );
  const protection = $("#protectedMode", m);
  if (protection)
    protection.onchange = () => {
      live.locked = protection.checked;
      cover();
      $("#pubCover", m).textContent = "대표 이미지 · " + $("#coverMode").textContent;
      touch();
      $('[data-key="locked"]').checked = live.locked;
      $("#lockOptions", m).hidden = !live.locked;
      $("#publicNote", m).hidden = live.locked;
    };
  $('[data-act="confirm"]', m).onclick = async () => {
    if (busy) return;
    const t = $("#pubtime");
    t.max = kstMinute();
    if (!t.reportValidity()) return;
    let proof;
    if (live.locked) {
      const password = $("#lockPass", m).value;
      if (password && password.trim().length < 6)
        return warn(Error("글 비밀번호를 6자 이상 입력해 주세요."));
      if (password !== $("#lockCheck", m).value)
        return warn(Error("비밀번호가 서로 달라요."));
      if (password) proof = await lockProof(password, recordId(live));
    }
    live.publishedAt = t.value;
    live.tags = tidyTags($("#pubtags").value, tags);
    syncCategory($("#pubcat").value);
    for (const k of ["category", "tags", "publishedAt"])
      $('[data-key="' + k + '"]').value = live[k];
    m.close();
    try {
      await commit({
        ...live,
        proof,
        privateFields: live.locked
          ? Object.fromEntries(
              [
                ...Object.keys(fields),
                ...Object.keys(flags),
                "type",
                "rating",
              ].map((k) => [k, live[k]]),
            )
          : undefined,
        date: live.publishedAt ? live.date : undefined,
        action: "save",
      });
    } catch (e) {
      warn(e);
    }
  };
}
async function commit(d, fromWriting = false) {
  if (busy) return;
  busy = true;
  const m = modal(
    "저장 중",
    '<p id="step">기기 사본 확인 중…</p><progress></progress>',
  );
  $("button", m).hidden = true;
  m.oncancel = (e) => e.preventDefault();
  try {
    const editing = d.action === "save" && d.path && !d.restore;
    if (live) {
      // Publishing never requires a successful cloud draft upload.
      await save(true, true);
      d.cloudRev = live.cloudRev;
    }
    const files = {},
      refs = JSON.stringify([d.body, d.cover, d.settings]);
    for (const [path, data] of Object.entries(d.files || {}))
      if (
        refs.includes(path.split("/").pop().split(".")[0].replace("-thumb", ""))
      )
        files[path] = data.split(",")[1];
    $("#step").textContent = Object.keys(files).length
      ? "이미지와 글을 전송 중입니다…"
      : "저장소에 반영 중입니다…";
    const payload = { ...d, files, instant: d.action === "save" && !d.restore };
    if (editing) {
      payload.id = recordId(d);
      // Cleanup of the independent edit draft is conditional on its own revision.
      delete payload.cloudRev;
    }
    const { sha, draftRemoved, instant } = await call("/commit", payload).catch(async error => {
      // An unrelated deployment can change the repository revision mid-edit.
      // Retry once only if the public post and its category are still identical.
      if (!payload.instant || error.status !== 409 || !/다른 변경|버전 충돌/.test(error.message)) throw error;
      const { catalog: latest } = await readCatalog("?t=" + Date.now());
      const before = posts.find(p => p.path === d.path);
      const next = latest.posts.find(p => p.path === d.path);
      if (latest.head === d.head) throw error;
      if (editing ? (!before || !next ||
          before.body !== next.body || before.category !== next.category ||
          JSON.stringify(before.meta) !== JSON.stringify(next.meta))
          : latest.posts.some(p => p.meta.id_archive === d.id)) throw error;
      payload.head = d.head = latest.head;
      return call("/commit", payload);
    });
    dirty = false;
    if (live && live.id === d.id) live.unsynced = false;
    clearInterval(autosave);
    if (d.action === "save") await local("delete", d.id).catch(() => {});
    if (editing && d.cloudRev) {
      call("/drafts/remove", {id: d.id, rev: d.cloudRev}).catch(() => {
        if (m.isConnected) m.insertAdjacentHTML("beforeend",
          "<p>동기화 초안은 그대로 남아 있어요. 발행한 글에는 영향이 없어요.</p>");
      });
    }
    localStorage.lastDeploy = sha;
    if (instant) {
      const url = editing ? posts.find(p => p.path === d.path).url : readerUrl(d.id);
      m.innerHTML = `<h2>발행 완료</h2><p id="deploy">${esc(d.category)} · ${d.locked ? "비밀번호로 보호된 글을 발행했어요." : "블로그에 바로 반영했어요."}</p>
        <a id="fresh" href="${esc(url)}">블로그에서 확인 ↗</a>　<a href="/admin/">관리로 돌아가기</a>`;
      return;
    }
    if (d.action === "save" && d.path) {
      localStorage.setItem(pendingKey, JSON.stringify({
        sha, base: d.head, path: d.path, category: d.category, at: Date.now(),
      }));
    }
    m.innerHTML = `<h2>저장 완료</h2>${draftRemoved === false ? "<p>동기화 초안이 남아 있습니다. 최신 내용을 확인하세요.</p>" : ""}<p>${esc(sha.slice(0, 8))} · <a id="deploy">배포 확인 중…</a></p><a hidden id="fresh" href="${esc(d.action === "save" ? d.url || "/record/" + d.id + "/" : "/")}">블로그에서 확인 ↗</a>　<a href="/admin/">관리로 돌아가기</a>`;
    busy = false;
    if (d.action === "save" && d.path) {
      $("h2", m).insertAdjacentHTML("afterend",
        "<p>저장한 카테고리 · <strong>" + esc(d.category) +
        "</strong></p><p>관리 목록에 적용했어요. 공개 배포가 끝나면 아래에 글 링크가 표시돼요.</p>");
    }
    if (fromWriting) {
      $("#fresh").href = "/admin/?updated=" + encodeURIComponent(sha) + "#new";
      $("#fresh").textContent = "글쓰기로 돌아가기 →";
    }
    for (let i = 0; i < 36 && m.isConnected; i++) {
      const state = await status(sha);
      if (["failure", "cancelled"].includes(state) && pendingEdit()?.sha === sha)
        localStorage.removeItem(pendingKey);
      if (["success", "failure", "cancelled"].includes(state)) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
  } catch (e) {
    m.close();
    throw e;
  } finally {
    busy = false;
  }
}
async function action(e) {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  const key = b.dataset.act,
    a = key.split(":")[0],
    v = key.slice(a.length + 1),
    p = v === "post" ? current : posts?.[+v];
  if (a === "close") return b.closest("dialog").close();
  if (a === "login") return login();
  if (busy) return;
  if (a === "logout") {
    if (ratings && !ratings.leave()) return;
    if (live && (dirty || live.unsynced)) await save();
    await saveTail;
    await call("/logout");
    clearOwner(true);
    dirty = false;
    if (readingPost()) {
      if (current?.meta.lockRev) {
        $(".shelves article")?.dispatchEvent(new Event("leave-post"));
        location.reload();
      }
      return;
    }
    go("/");
    return;
  }
  if (!ownerVerified) {
    if (live && a === "save") return save();
    if (admin)
      throw Error("세션이 끝났습니다. 초안을 저장하고 다시 로그인하세요.");
    return;
  }
  if (
    nav.some(([k]) => k === a) ||
    ["edit", "copy", "delete", "draft"].includes(a)
  ) {
    if (!admin && !(a === "delete" && current && p === current))
      return go("/admin/#" + a + (v && p?.path ? ":" + encodeURIComponent(p.path) : ""));
    if (!p && ["edit", "copy", "delete"].includes(a))
      throw Error("글을 찾지 못했어요. 새로고침 후 다시 확인해 주세요.");
    if (ratings && !ratings.leave()) return;
    if (saving) await saveTail;
    if (live && (dirty || live.unsynced)) await save();
    if (dirty && !confirm("저장하지 않은 변경을 두고 이동할까요?")) return;
    dirty = false;
    if (nav.some(([k]) => k === a)) return view(a);
    if (a === "delete") {
      if (
        !confirm(
          "「" + p.meta.title + "」 글을 삭제할까요?\n이 브라우저의 휴지통에 보관하고 첨부 파일은 유지해요.",
        )
      ) {
        if (b.dataset.fromPost) location.replace(p.url);
        return;
      }
      db ??= await openDB();
      const trash = {
        ...(await editable(p)),
        id: uid(),
        trash: true,
        saved: Date.now(),
      };
      await local("put", trash);
      return commit({ action: "delete", path: p.path, head: c.head });
    }
    return editor(await editable(p, a === "copy"));
  }
  switch (a) {
    case "start": {
      if (!cats.includes(v)) return;
      return newPost(v);
    }
    case "discard":
      if (
        confirm("기기에서 영구 삭제할까요?") &&
        confirm("복구할 수 없습니다. 삭제하시겠어요?")
      ) {
        await local("delete", v);
        return view("dash");
      }
      break;
    case "cloudRemove": {
      const [id, rev] = v.split(":");
      if (
        !confirm("모든 기기의 동기화 목록에서 초안과 첨부 이미지를 삭제할까요?")
      )
        return;
      await call("/drafts/remove", { id, rev });
      const cached = await local("get", id);
      if (cached?.cloudRev === rev && !cached.unsynced)
        await local("delete", id);
      return view("draft");
    }
    case "cloudOpen":
    case "resume": {
      const cached = await local("get", v);
      const d = a === "cloudOpen" ? await downloadDraft(call, v) : cached;
      if (!b.isConnected) return;
      if (
        a === "cloudOpen" &&
        cached &&
        (!cached.cloudRev || cached.unsynced)
      ) {
        await local("put", {
          ...cached,
          title: "기기 사본 · " + (cached.title || cached.work || cached.type),
          id: uid(),
          path: cached.path || "",
          url: cached.url || "",
          cloudRev: null,
          unsynced: true,
        });
      }
      if (a === "cloudOpen") await local("put", d);
      if (a === "resume" && cloud && d.unsynced && !d.path) {
        const remote = (await call("/drafts/list")).items.find(
          (row) => row.id === v,
        );
        if ((remote?.rev || null) !== (d.cloudRev || null)) {
          if (
            !confirm(
              "다른 기기에서 변경 또는 삭제된 초안입니다. 새 글 사본으로 열까요?",
            )
          )
            return;
          d.id = uid();
          d.cloudRev = null;
          d.path = "";
          d.url = "";
        }
      }
      // Older clients saved local edits under the published ID. Keep their
      // original path and recovery copy, even if a different cloud draft exists.
      if (d.path && !d.trash && d.id === posts.find(p => p.path === d.path)?.meta.id_archive) {
        d.id = uid();
        d.cloudRev = null;
      }
      if (d.trash) {
        if (posts.some((x) => x.path === d.path))
          throw Error("원본이 아직 공개 상태입니다. 배포 후 새로고침하세요.");
        d.restore = true;
        d.trash = false;
        d.head = c.head;
      } else if (d.head !== c.head) {
        if (
          d.path &&
          (posts.find((p) => p.path === d.path)?.body !== d.baseBody ||
            posts.find((p) => p.path === d.path)?.meta.updated !==
              d.baseUpdated)
        ) {
          if (!confirm("원본 변경 가능성이 있어 사본으로 엽니다. 계속할까요?"))
            return;
          d.path = "";
          d.url = "";
          d.id = uid();
          d.cloudRev = null;
        }
        d.head = c.head;
      }
      return editor(d);
    }
    case "jumpWork":
    case "jumpCat":
    case "jumpPrefs": {
      const target =
        a === "jumpWork"
          ? $(".preferences details")
          : a === "jumpCat"
            ? $('[data-key="category"]')
            : $(".preferences");
      if (a === "jumpWork") target.open = true;
      target.scrollIntoView({ block: "start" });
      if (a === "jumpCat") target.focus({ preventScroll: true });
      break;
    }
    case "layout": {
      const m = modal(
        "사진 배치",
        ["2열", "3열", "비교"].map((k) => btn("tool:" + k, k)).join(" "),
      );
      m.addEventListener("click", (ev) => {
        if (ev.target.closest('[data-act^="tool:"]')) m.close();
      });
      break;
    }
    case "quote":
      command("formatBlock", "BLOCKQUOTE");
      break;
    case "options":
    case "format": {
      const more = $(".extraTools");
      more.hidden = !more.hidden;
      $(".paper").classList.toggle("showFormat", !more.hidden);
      $("#toolbar").open = !more.hidden;
      if (!more.hidden) $(".editStrip").scrollIntoView({ block: "center" });
      break;
    }
    case "save":
      return save();
    case "mode":
      if (
        live.source &&
        /[{][{%]|<(?!\/?(?:p|div|img|figure|figcaption|h[1-4]|br|strong|b|em|u|a)\b)[a-z]/i.test(
          live.body,
        ) &&
        !confirm(
          "지원하지 않는 서식이 있을 수 있습니다. 기본 모드에서 본문을 변경하면 변환됩니다. 원문을 기기에 저장하고 진행할까요?",
        )
      )
        return;
      if (live.source) {
        await save();
        if (live.path && !live.originalSaved) {
          await local("put", {
            ...live,
            cloudRev: null,
            unsynced: true,
            id: uid(),
            title: "원문 · " + live.title,
          });
          live.originalSaved = true;
        }
      }
      live.source = !live.source;
      range = null;
      mode();
      break;
    case "preview": {
      const intro = isReview(live)
        ? '<article class="reviewPost">' + reviewHeader(live)
        : `<article><h1>${esc(live.title || live.work)}</h1>${info(live)}`;
      const body = renderBody(live);
      const m = modal(
        "미리보기",
        `${intro}<div class="prose">${body}</div></article>`,
      );
      showImages(m);
      break;
    }
    case "publish":
      return publish();
    case "clearCover":
      live.cover = "";
      cover();
      touch();
      break;
    case "star":
      if (!canRate(live.category)) return;
      live.rating =
        +v -
        (+v &&
        e.clientX &&
        e.clientX - b.getBoundingClientRect().left < b.offsetWidth / 2
          ? 0.5
          : 0);
      stars();
      touch();
      break;
    case "cmd":
      command(v);
      break;
    case "tool":
      tool(v);
      break;
    case "link":
      b.closest("dialog").close();
      insert(`<a href="${esc(p.url)}">${esc(p.meta.title)}</a>`);
      break;
    case "cover":
    case "upload":
      pick(a);
      break;
    case "library":
      library(modal("이미지 보관함", ""), true);
      break;
    case "insert":
      b.closest("dialog").close();
      insert(figure(v));
      break;
    case "url":
      await navigator.clipboard.writeText(location.origin + v);
      b.textContent = "복사 완료";
      break;
    case "remove":
      if (
        confirm("기기 초안의 참조도 확인했나요? 공개 이미지 삭제를 진행할까요?")
      ) {
        if (JSON.stringify(await local("getAll")).includes(v))
          throw Error("초안이나 휴지통에서 사용 중입니다.");
        await commit({ action: "removeImage", path: v.slice(1), head: c.head });
      }
      break;
  }
}
function warn(e) {
  alert(e.message || String(e));
}
$("#openMenu").onclick = () =>
  modal(
    "메뉴",
    '<nav class="menuLinks"><a href="/">홈</a><a href="/tags/">태그</a><a href="/guestbook/">방명록</a><a href="mailto:' +
      esc(document.body.dataset.email) +
      '">메일</a><a href="/admin/">관리</a><a href="/admin/#new">글쓰기</a><a href="/about/">소개</a></nav>',
  );
const readerUrl = id => "/record/?id=" + encodeURIComponent(id);
async function readCatalog(suffix) {
  const [catalog, delta] = await Promise.all([
    fetch("/catalog.json" + suffix, {cache:"no-store"}).then(r => r.json()),
    api?.startsWith("https://") || api === "/sync"
      ? fetch(api + "/live", {cache:"no-store", credentials:"omit", signal:AbortSignal.timeout(4500)})
          .then(r => r.ok ? r.json() : null).catch(() => null)
      : null,
  ]);
  const existing = new Set(catalog.posts.map(p => p.path));
  const changed = applyEdits(catalog, delta);
  for (const p of catalog.posts)
    if (!existing.has(p.path)) p.url = readerUrl(p.meta.id_archive);
  return {catalog, changed, assets: changed.size ? delta.assets : {}};
}

function renderEdits(changed, assets) {
  if (!changed.size) return;
  // New images live at immutable GitHub URLs until the next static build.
  // Keep the canonical path for editing, including for images in the rich editor.
  const src = path => assets[path] ?
    "https://raw.githubusercontent.com/cherry-kiwi/cherry-kiwi.github.io/" + assets[path] + path : path;
  document.addEventListener("error", e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const path = img.getAttribute("src");
    if (assets[path]) {
      img.dataset.src = path;
      img.src = src(path);
    }
  }, true);
  const images = new Set(c.images);
  for (const p of posts) {
    if (!changed.has(p.path)) continue;
    const cover = thumbnail(p.meta, draftContent(p));
    const small = cover.replace(/\.[^.]+$/, "-thumb.webp");
    p.thumb = src(images.has(small) ? small : cover);
  }
  if (!current) return;
  const article = $(".shelves article");
  if (!article) return;
  const nav = $(".postNav", article);
  if (nav) nav.outerHTML = postNavigation(posts)(current);
  if (!changed.has(current.path)) return;
  const d = {...current.meta, category:current.category, body:current.body};
  const review = !d.lockRev && isReview(d);
  if (d.category === "게임 › 후기") d.rating = gameScore(d,d.body);
  article.classList.toggle("reviewPost", review);
  document.title = d.title + " · " + s.name;
  const infoBox = $("#info",article);
  article.querySelector(":scope > h1")?.remove();
  infoBox.innerHTML = review ? reviewHeader(d) : "";
  if (!review) {
    const title = document.createElement("h1");
    title.textContent = d.title;
    infoBox.before(title);
  }
  const time = $(".entryBar time",article);
  time.textContent = current.date.replaceAll("-", ".") + " " + (d.date.slice(11,16) || "00:00");
  const prose = $(".prose",article);
  if (prose.parentElement.tagName === "DETAILS") prose.parentElement.replaceWith(prose);
  if (d.spoiler) {
    const spoiler = document.createElement("details");
    spoiler.innerHTML = "<summary>스포일러 포함 · 본문 펼치기</summary>";
    prose.before(spoiler);
    spoiler.append(prose);
  }
  $(".text",prose).innerHTML = d.lockRev ? "" : renderBody(d);
  for (const img of all("img", article)) {
    const path = img.getAttribute("src");
    if (assets[path]) img.src = src(path);
  }
}
async function init() {
  let redraw;
  const edit = pendingEdit();
  const suffix = edit || localStorage.lastDeploy ? "?t=" + Date.now() : "";
  const {catalog, changed, assets} = await readCatalog(suffix);
  c = catalog;
  s = c.settings;
  posts = c.posts;
  if (edit && c.head === edit.base) {
    const saved = posts.find(p => p.path === edit.path);
    if (saved && split(s.categories).includes(edit.category)) {
      saved.category = edit.category;
      saved.meta.categories = [edit.category];
    }
    watchEdit(edit);
  }
  for (const p of posts) {
    if (p.category === "게임 › 후기" && p.meta.rating == null) {
      const score = gameScore(p.meta, p.body);
      if (score) p.meta.rating = score;
    }
  }
  cats = uniq([...split(s.categories), ...posts.map((x) => x.category)]);
  tags = uniq([...split(s.tags), ...posts.flatMap((x) => split(x.meta.tags))]);
  current = posts.find((p) => p.path === document.body.dataset.path);
  if (document.body.dataset.path === "record/index.html") {
    const id = location.pathname === "/record/"
      ? new URLSearchParams(location.search).get("id")
      : location.pathname.match(/^\/record\/([a-f0-9-]{36})\/?$/)?.[1];
    current = id && posts.find(p => p.meta.id_archive === id);
    if (!current) {
      document.title = "글을 찾을 수 없어요";
      $(".shelves article").innerHTML = '<h1>글을 찾을 수 없어요</h1><p>주소를 확인하거나 잠시 후 다시 열어 주세요.</p><a href="/">홈으로 돌아가기</a>';
      return;
    }
    if (!changed.has(current.path) && location.pathname === "/record/") {
      location.replace(current.url + location.hash);
      return;
    }
    changed.add(current.path);
    document.body.dataset.path = current.path;
    $('link[rel="canonical"]').href = current.url;
  }
  renderEdits(changed, assets);
  theme(s);
  if ($("#recordList")) {
    redraw = shelf();
    ratings?.restore();
  }
  if ($("#guestbook")) bookForm();
  if (current && $("#info")) {
    if (current.meta.lockRev) protectedPage(current);
    else if (isReview({ ...current.meta, category: current.category })) {
      const crumb = $("#crumb");
      crumb.insertAdjacentHTML("afterbegin", glyph("folder"));
      $(".entryBar").prepend(crumb);
      $("#postTags").after($("#back"));
    } else if (
      current.meta.work ||
      current.meta.line ||
      Object.keys(fields).some((k) => current.meta[k]) ||
      current.meta.favorite ||
      current.meta.best ||
      current.meta.again
    )
      $("#info").innerHTML = info(current.meta);
    if (current.meta.series !== "Game Insight Night") $("#related").innerHTML = join(
      posts.filter(
        (p) =>
          p !== current &&
          ((current.meta.work && p.meta.work === current.meta.work) ||
            (current.meta.series && p.meta.series === current.meta.series)),
      ),
      (p) => `<p><a href="${esc(p.url)}">↗ ${esc(p.meta.title)}</a></p>`,
    );
  }
  let error = "", verified;
  try {
    const q = new URLSearchParams(location.search);
    if (admin && !q.has("code")) {
      // Entering the dashboard afresh cancels an abandoned post action.
      delete session.afterLogin;
      if (["#new", "#draft", "#folders", "#banner", "#guestbook", "#watchlist"].includes(location.hash)
          || /^#(?:edit|delete):/.test(location.hash))
        session.afterLogin = location.hash;
    }
    if (admin && q.has("code")) {
      history.replaceState({}, "", "/admin/");
      if (!session.state || q.get("state") !== session.state)
        throw Error("로그인 검증 실패");
      delete session.state;
      const exchange = () =>
        call("/exchange", { code: q.get("code"), verifier: session.verifier });
      try {
        const result = await exchange().catch(async (e) => {
          if (!e.exchangePending || !(e.retryAfter > 0 && e.retryAfter <= 240))
            throw e;
          localStorage.githubRetryAt = Date.now() + e.retryAfter * 1000;
          admin.innerHTML =
            '<section class="signin"><h2>GitHub 로그인</h2><p role="status"></p></section>';
          await waitForGithub(true);
          return exchange();
        });
        session.ticket = result.id;
        verified = result;
        rememberExpiry(result.expires);
        localStorage.removeItem("githubRetryAt");
        const back = postReturn(q.get("state")) || ratingReturn(q.get("state"));
        if (back) {
          delete session.afterLogin;
          location.replace(back);
          return;
        }
      } finally {
        delete session.verifier;
      }
    } else {
      if (q.has("error")) throw Error("로그인이 취소되었습니다.");
      const previous = sharedUntil();
      if (session.ticket || previous > Date.now()) {
        verified = await call("/session");
        if (verified.cookie) delete session.ticket;
        if (previous && previous !== sharedUntil()) {
          // Ignore an in-flight result if another tab logged out or switched sessions.
          delete session.ticket;
          location.reload();
          return;
        }
        rememberExpiry(verified.expires);
      }
    }
  } catch (e) {
    error = e.message;
    if (e.status === 429) {
      localStorage.githubRetryAt = Date.now() + (e.retryAfter || 60) * 1000;
      if ((session.ticket || sharedUntil() > Date.now()) && admin) {
        admin.innerHTML =
          '<section class="signin"><h2>GitHub 연결</h2><p></p><button disabled data-act="login">다시 확인</button></section>';
        const button = $('[data-act="login"]');
        button.removeAttribute("data-act");
        await waitForGithub(false);
        button.disabled = false;
        button.onclick = () => location.reload();
        return;
      }
    }
  }
  if (!verified || error) {
    sessionChecked = true;
    homeLogin();
    if (admin)
      admin.innerHTML = `<section class="signin"><img src="/assets/cherry.svg" width="68"><h2>${esc(s.name)} 관리</h2><p>${esc(error || (api === "/lab" ? "체험판 실행 창에 표시된 전용 주소로 접속하세요." : api ? "등록된 운영자만 로그인할 수 있습니다." : "GitHub 인증 서버 연결 전입니다. AUTH_SETUP.md를 확인하세요."))}</p>${api && api !== "/lab" ? btn("login", "GitHub 로그인", "active") : ""}</section>`;
    if (admin && !error && /^#(?:edit|delete):/.test(session.afterLogin)) {
      const [operation, path] = session.afterLogin.slice(1).split(":");
      const target = posts.find(p => encodeURIComponent(p.path) === path);
      if (target) {
        const verb = operation === "edit" ? "수정" : "삭제";
        $(".signin p", admin).textContent =
          "「" + target.meta.title + "」 글을 " + verb + "하려면 관리자로 로그인해 주세요.";
      }
    }
    if (admin && loginCooldown()) waitForGithub(false);
    return;
  }
  if (admin) ratings ??= quickRatings(c, call, esc, login);
  displayOwner(true);
  $("#login").textContent = "관리";
  redraw?.();
  $("#quick").innerHTML =
    btn("new", "글쓰기") +
    btn("dash", "관리") +
    (current && $("#recordList")?.hidden ? btn("copy:" + posts.indexOf(current), "복제") : "") +
    btn("draft", "초안") +
    btn("watchlist", "볼 예정") +
    btn("logout", "로그아웃");
  if (readingPost()) restorePost();
  if (admin) {
    $("#quick").innerHTML = "";
    window.addEventListener("hashchange", () => {
      const key = location.hash.slice(1);
      if (!nav.some(([a]) => key === a)) return;
      history.replaceState({}, "", "/admin/");
      const b = document.createElement("button");
      b.dataset.act = key;
      action({ target: b }).catch(warn);
    });
    db = await openDB();
    const [a, path] = (location.hash || session.afterLogin || "")
      .slice(1)
      .split(":");
    delete session.afterLogin;
    if (
      a &&
      (nav.some(([key]) => key === a) || ["edit", "copy", "delete"].includes(a))
    ) {
      history.replaceState({}, "", "/admin/");
      const b = document.createElement("button");
      if (a === "delete") b.dataset.fromPost = "true";
      b.dataset.act =
        a + ":" + posts.findIndex((p) => p.path === decodeURIComponent(path));
      return action({ target: b });
    }
    await view("dash");
  }
}
window.addEventListener("storage", e => {
  if (e.key === ownerKey || e.key === null) syncTabs();
  if (e.key === "lastDeploy" && e.newValue !== c?.head) refreshArchive();
  if (e.key === pendingKey) refreshArchive();
});
window.addEventListener("pageshow", e => {
  if (e.persisted) syncTabs();
  if (e.persisted && c && pendingEdit()?.base === c.head) refreshArchive();
});
window.addEventListener("beforeunload", (e) => {
  if (dirty || busy || saving || ratings?.unsaved) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && live && !busy && (dirty || (live.unsynced && !saving)))
    save().catch(warn);
});
document.addEventListener("click", (e) => action(e).catch(warn));
init().catch((e) => {
  if (admin) admin.textContent = e.message;
  else console.error(e);
});

function coverPreview(config, files) {
  const frame = (cls, key) => {
    const src = config[key];
    return (
      '<div class="inkFrame ' +
      cls +
      '">' +
      (src
        ? '<img alt="" src="' + esc(files[src.slice(1)] || src) + '">'
        : "<div></div>") +
      "</div>"
    );
  };
  return (
    '<div class="sliceDemo diaryCover">' +
    frame("inkFace", "bannerCenter") +
    frame("inkCat", "bannerLeft") +
    frame("inkCinema", "bannerRight") +
    "</div>"
  );
}
function bannerEditor(title) {
  const config = { ...s, banner: "" },
    upload = { files: {}, id: uid() };
  const slots = ["bannerLeft", "bannerCenter", "bannerRight"];
  panel(
    title,
    '<div id="coverPreview"></div><p>이미지는 가운데를 기준으로 잘려요. 세 칸 합계 16MB 이하로 선택해 주세요.</p><div class="bannerInputs">' +
      join(
        slots,
        (k) =>
          "<fieldset><legend>" +
          prefs[k] +
          '</legend><input type="file" aria-label="' +
          prefs[k] +
          ' 이미지" accept="image/jpeg,image/png,image/webp,image/gif"><button>기본 그림으로</button></fieldset>',
      ) +
      '</div><button class="active" id="saveBanner" disabled>배너 저장</button>',
  );
  const preview = $("#coverPreview"),
    saveBtn = $("#saveBanner"),
    fields = all(".bannerInputs fieldset");
  function refresh() {
    preview.innerHTML = coverPreview(config, upload.files);
    dirty = slots.some((k) => (config[k] || "") !== (s[k] || "")) || !!s.banner;
    saveBtn.disabled = !dirty;
    fields.forEach((el, i) => ($("button", el).disabled = !config[slots[i]]));
  }
  fields.forEach((el, i) => {
    const input = $("input", el),
      k = slots[i];
    $("button", el).onclick = () => {
      config[k] = "";
      input.value = "";
      refresh();
    };
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      fields.forEach((f) => (f.disabled = true));
      saveBtn.disabled = true;
      try {
        const path = await photo(file, upload, true);
        if (preview.isConnected) config[k] = path;
      } catch (e) {
        input.value = "";
        warn(e);
      } finally {
        fields.forEach((f) => (f.disabled = false));
        if (preview.isConnected) refresh();
      }
    };
  });
  saveBtn.onclick = () =>
    commit({
      action: "settings",
      settings: config,
      files: upload.files,
      head: c.head,
    }).catch(warn);
  refresh();
}
function bookForm() {
  const form = $("#noteForm"),
    status = $("[role=status]", form),
    submit = $("button", form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = "보내는 중…";
    try {
      await call("/guestbook/write", Object.fromEntries(new FormData(form)));
      form.reset();
      status.textContent = "잘 받았어요. 승인 후 방명록에 보여요.";
    } catch (err) {
      status.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  };
  showNotes($("#notes"), false);
}
async function showNotes(root, manage, offset = 0) {
  root.textContent = "불러오는 중…";
  try {
    const { items, more } = await call(
      manage ? "/guestbook/admin" : "/guestbook/list",
      { offset },
    );
    root.innerHTML =
      join(
        items,
        (n) =>
          '<section class="bookNote"><strong>' +
          esc(n.name) +
          "</strong> <small>" +
          new Date(n.created).toLocaleString("ko-KR") +
          (manage ? (n.approved ? " · 공개" : " · 승인 대기") : "") +
          "</small><p>" +
          esc(n.message) +
          "</p>" +
          (manage
            ? (n.approved
                ? ""
                : '<button data-choice="approve">승인</button>') +
              ' <button data-choice="delete">삭제</button>'
            : "") +
          "</section>",
      ) || "<p>아직 남겨진 글이 없어요.</p>";
    if (manage)
      all(".bookNote", root).forEach((el, i) =>
        all("button", el).forEach(
          (b) =>
            (b.onclick = async () => {
              const action = b.dataset.choice;
              if (action === "delete" && !confirm("이 글을 삭제할까요?"))
                return;
              b.disabled = true;
              try {
                await call("/guestbook/moderate", { id: items[i].id, action });
                await showNotes(
                  root,
                  true,
                  items.length === 1 ? Math.max(0, offset - 20) : offset,
                );
              } catch (e) {
                warn(e);
                b.disabled = false;
              }
            }),
        ),
      );
    for (const [label, next] of [
      ["이전", offset - 20],
      ["다음", offset + 20],
    ]) {
      if (next < 0 || (next > offset && !more)) continue;
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = () => {
        showNotes(root, manage, next);
        root.scrollIntoView();
      };
      root.append(b);
    }
  } catch (err) {
    root.textContent = err.message;
  }
}
