import { uploadDraft, downloadDraft } from "./draft-codec.js";
import { player } from "./player.js";
import { marked } from "marked";
import DOMPurify from "dompurify";
import {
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
  join(list, (x) => `<option ${v === x ? "selected" : ""}>${esc(x)}</option>`);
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
  db,
  dirty = false,
  busy = false,
  saving = 0,
  live,
  autosave;
async function call(path, data = {}) {
  if (!api)
    throw Error("GitHub 인증 서버 연결 전입니다. AUTH_SETUP.md를 확인하세요.");
  const init = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (session.ticket || ""),
    },
    body: JSON.stringify(data),
  };
  const res =
    path === "/commit"
      ? await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", api + path);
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
    delete session.ticket;
    $("#quick").innerHTML = "";
  }
  if (!res.ok)
    throw Object.assign(Error(val.error || "요청 실패"), {
      status: res.status,
    });
  return val;
}
async function login() {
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
function rating(n) {
  return n ? "★ " + Number(n).toFixed(1) : "";
}
function info(d) {
  return `<div class="facts">${d.cover ? `<img src="${esc(d.cover)}" alt="표지">` : ""}<div><strong>${esc(d.work)}　${rating(d.rating)}</strong>
 <p>${esc(d.line)}</p><small>${join(
   Object.keys(fields).filter((k) => d[k] && !["work", "line"].includes(k)),
   (k) => esc(fields[k] + " " + d[k]) + "　",
 )}${join(
   ["best", "again", "favorite"].filter((k) => d[k]),
   (k) => "♥ " + flags[k] + " ",
 )}</small>
 <p>${join(split(d.tags), (x) => `<a href="/tags/?tag=${encodeURIComponent(x)}">#${esc(x)}</a> `)}</p></div></div>`;
}
function shelf() {
  let cat = "",
    tag = new URLSearchParams(location.search).get("tag") || "",
    page = 1,
    list = document.body.dataset.layout === "blog",
    works = false;
  $("#notice").innerHTML = join(
    ["notice", "current", "playing", "recommended"].filter((k) => s[k]),
    (k) => `<p><b>${prefs[k]}</b>　${esc(s[k])}</p>`,
  );
  const draw = () => {
    const q = $("#search").value.toLowerCase();
    let rows = posts
      .filter(
        (p) =>
          (!cat || p.category === cat) &&
          (!tag || split(p.meta.tags).includes(tag)) &&
          JSON.stringify([p.meta, p.body]).toLowerCase().includes(q) &&
          (!works || p.meta.work || p.thumb),
      )
      .sort((a, b) => Number(!!b.meta.pin) - Number(!!a.meta.pin));
    if (works)
      rows = rows.filter(
        (p, i) =>
          !p.meta.work ||
          rows.findIndex((x) => x.meta.work === p.meta.work) === i,
      );
    $("#cats").innerHTML =
      "<h4>▤　카테고리</h4>" +
      join(["", ...cats], (x) =>
        btn(
          "cat:" + x,
          (x || "전체 기록") +
            "　" +
            posts.filter((p) => !x || p.category === x).length,
          x === cat ? "active" : "",
        ),
      );
    $("#heading").textContent =
      "✦ " +
      (tag
        ? "#" + tag
        : cat || (works ? "작품 보관함" : list ? "기록 목록" : "최근 기록")) +
      "　" +
      rows.length;
    $("#filters").innerHTML =
      btn("grid", "▦ 갤러리", !list && !works ? "active" : "") +
      btn("works", "작품 표지", works ? "active" : "") +
      btn("list", "☰ 목록", list ? "active" : "") +
      btn("random", "⤨ 랜덤 기록") +
      (document.body.dataset.layout === "tags"
        ? "<div>" +
          join(tags, (x) =>
            btn(
              "tag:" + x,
              "#" +
                x +
                " " +
                posts.filter((p) => split(p.meta.tags).includes(x)).length,
              x === tag ? "active" : "",
            ),
          ) +
          "</div>"
        : "");
    $("#cards").className = list ? "list" : works ? "covers" : "grid";
    $("#cards").innerHTML =
      join(
        rows.slice((page - 1) * s.limit, page * s.limit),
        (p) =>
          `<a href="${esc(p.url)}" class="card"><div class="pic">${p.thumb && !p.meta.spoiler ? `<img loading="lazy" src="${esc(p.thumb)}" alt="">` : p.meta.spoiler ? "스포일러" : "✦"}<em>${esc(p.category)}</em></div><small>${p.meta.pin ? "◆ " : ""}${p.date.replaceAll("-", ".")}　${rating(p.meta.rating)}</small><strong>${esc((works && p.meta.work) || p.meta.title)}</strong>${esc(p.meta.line)}</a>`,
      ) || "<p>아직 기록이 없습니다.</p>";
    $("#pages").innerHTML = join(
      Array.from({ length: Math.ceil(rows.length / s.limit) }, (_, i) => i + 1),
      (n) => btn("page:" + n, n, n === page ? "active" : ""),
    );
  };
  $("#search").oninput = () => {
    page = 1;
    draw();
  };
  $(".shelves").onclick = (e) => {
    const a = e.target.dataset.act;
    if (!a) return;
    const v = a.slice(a.indexOf(":") + 1);
    page = 1;
    if (a.startsWith("cat:")) {
      cat = v;
      tag = "";
    }
    if (a.startsWith("tag:")) tag = tag === v ? "" : v;
    if (a.startsWith("page:")) {
      page = +v;
      $("#heading").scrollIntoView();
    }
    if (["works", "grid", "list"].includes(a)) {
      works = a === "works";
      list = a === "list";
    }
    if (a === "random" && posts.length)
      go(posts[Math.floor(Math.random() * posts.length)].url);
    draw();
  };
  draw();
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
  ["draft", "임시저장"],
  ["trash", "휴지통"],
  ["works", "작품 관리"],
  ["stats", "감상 통계"],
  ["music", "BGM"],
  ["taxonomy", "분류 관리"],
  ["media", "이미지 보관함"],
  ["settings", "꾸미기 · 설정"],
  ["backup", "백업"],
];
function panel(title, html) {
  clearInterval(autosave);
  live = null;
  admin.innerHTML = `<div class="row bar">${join(nav, ([a, l]) => btn(a, l, l === title ? "active" : ""))}</div><h2>${esc(title)}</h2>${html}`;
}
function row(p) {
  const i = posts.indexOf(p);
  return `<div class="entry"><a href="${esc(p.url)}">${esc(p.meta.title)}<small>　${p.date} · ${esc(p.category)}　${rating(p.meta.rating)}</small></a>${btn("edit:" + i, "수정")}${btn("copy:" + i, "복제")}${btn("delete:" + i, "삭제")}</div>`;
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
    if (sha && r.state === "success") {
      $("#fresh").hidden = false;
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
  if (a === "dash") {
    const stats = [
      ["공개", posts.length],
      ["기기 초안", pending.length],
      [
        "이번 달",
        posts.filter((x) => x.date.startsWith(day().slice(0, 7))).length,
      ],
      ["감상 중", works.filter((x) => x.meta.state === "감상 중").length],
    ];
    panel(
      title,
      `<div class="stats">${join(stats, ([l, n]) => `<div>${l}<h2>${n}</h2></div>`)}</div><p>최근 배포　<a id="deploy">확인 중</a></p><h3>최근 작성</h3>${join(posts.slice(0, 5), row)}<h3>최근 수정</h3>${join(
        posts
          .filter((x) => x.meta.updated)
          .sort((x, y) => y.meta.updated.localeCompare(x.meta.updated))
          .slice(0, 4),
        row,
      )}<h3>최근 감상</h3>${join(works.sort((x, y) => String(y.meta.finished || y.date).localeCompare(x.meta.finished || x.date)).slice(0, 4), row)}<h3>감상 중</h3>${join(
        works.filter((x) => x.meta.state === "감상 중"),
        row,
      )}${join(types, (t) => t + " " + works.filter((p) => p.meta.type === t).length + "　")}<p>비공개 · 예약 발행은 지원하지 않습니다.</p>`,
    );
    status();
  } else if (a === "new")
    panel(
      title,
      '<h2>무엇을 기록할까요?</h2><div class="types">' +
        join(types, (t) => btn("start:" + t, t)) +
        "</div>",
    );
  else if (a === "draft" || a === "trash")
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
            `<div class="entry">${esc(d.title || d.work || d.type)}　${new Date(d.saved).toLocaleString()} ${btn("resume:" + d.id, d.trash ? "복구 편집" : "이어쓰기")} ${btn("discard:" + d.id, "영구 삭제")}</div>`,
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
            JSON.stringify(p.meta)
              .toLowerCase()
              .includes($("#find").value.toLowerCase()) &&
            ($("#state").value === "전체" ||
              p.meta.state === $("#state").value ||
              ($("#state").value === "즐겨찾기" && p.meta.favorite)),
        ),
        row,
      ));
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
          rated = rows.filter((p) => p.meta.rating);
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
DOMPurify.addHook("uponSanitizeElement", (n, { tagName }) => {
  if (
    tagName === "iframe" &&
    !/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]+$/.test(
      n.getAttribute("src") || "",
    )
  )
    n.remove();
});
function fromPost(p, copy = false) {
  const m = p.meta;
  return {
    ...m,
    id: copy ? uid() : m.id_archive || uid(),
    title: (copy ? "사본 · " : "") + m.title,
    type: m.type || (/Analysis|UI/.test(p.category) ? "분석" : "공부"),
    category: p.category,
    tags: split(m.tags).join(", "),
    path: copy ? "" : p.path,
    url: copy ? "" : p.url,
    date: copy ? day() : p.date,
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
function editor(d) {
  live = d;
  dirty = false;
  range = null;
  chosen = null;
  clearInterval(autosave);
  const f = (k, l) =>
    `<label>${l}<input data-key="${k}" value="${esc(d[k])}" type="${["started", "finished"].includes(k) ? "date" : "text"}" ${k === "work" ? 'list="worklist"' : ""}></label>`;
  admin.innerHTML = `<div class="bar row">${btn("dash", "← 관리")}<small id="saved">${cloud && d.cloudRev && !d.unsynced ? "동기화된 초안" : "이 기기 초안"}</small>${btn("save", "임시저장")}${btn("preview", "미리보기")}${btn("publish", "발행", "active")}</div>
 <div id="form"><div class="row"><select aria-label="카테고리" data-key="category">${options(uniq([d.category, ...cats]), d.category)}</select><select aria-label="유형" data-key="type">${options(types, d.type)}</select>${btn("mode", d.source ? "기본 모드" : "Markdown 모드")}${btn("cover", "대표 이미지")}${btn("clearCover", "표지 해제")}<img id="cover" width="50" alt=""></div>
 <input class="title" data-key="title" placeholder="제목을 입력하세요" value="${esc(d.title)}">
 <details ${!d.path ? "open" : ""}><summary>작품 정보　·　${esc(d.type)}</summary><div class="fields">
 ${join(Object.entries(fields), ([k, l]) => (k === "state" ? `<label>감상 상태<select data-key="state">${options(["", "감상 완료", "감상 중", "감상 예정"], d.state)}</select></label>` : f(k, l)))}
 </div><datalist id="worklist">${options(uniq(posts.map((x) => x.meta.work)))}</datalist>
 <div class="row"><div id="stars">${join([1, 2, 3, 4, 5], (n) => btn("star:" + n, "★"))}</div><b id="score"></b>${btn("star:0", "별점 없음")}
 ${join(Object.entries(flags), ([k, l]) => `<label><input type="checkbox" data-key="${k}" ${d[k] ? "checked" : ""}> ${l}</label>`)}</div></details>
 <div class="row"><input type="file" id="files" multiple accept="image/png,image/jpeg,image/gif,image/webp" hidden>${btn("upload", "＋ 이미지")}${btn("library", "보관함")}<label><input type="checkbox" id="original"> 원본 보존</label><small id="progress"></small></div>
 <details id="toolbar" ${innerWidth > 650 ? "open" : ""}><summary>서식 도구</summary>
 <select id="block">${options(["P", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "PRE"])}</select><select id="fontSize">${options(["크기", 1, 2, 3, 4, 5, 6, 7])}</select>
 ${join(Object.entries(commands), ([k, l]) => btn("cmd:" + k, l))}
 글자<input type="color" id="foreColor"> 형광펜<input type="color" id="hiliteColor" value="#ffec99">${join(tools, (k) => btn("tool:" + k, k))}</details>
 <div id="rich" class="prose" contenteditable="true" data-help="내용을 입력하세요. 이미지를 끌어 놓거나 Ctrl + V로 붙여넣으세요."></div>
 <textarea id="md" placeholder="Markdown · HTML 원문"></textarea>
 <input data-key="tags" list="taglist" placeholder="태그를 쉼표로 구분하세요" value="${esc(d.tags)}"><datalist id="taglist">${options(tags)}</datalist></div>`;
  const rich = $("#rich"),
    md = $("#md");
  function remember() {
    const sel = getSelection();
    if (sel.rangeCount && rich.contains(sel.anchorNode))
      range = sel.getRangeAt(0).cloneRange();
  }
  rich.onkeyup = rich.onmouseup = rich.onblur = remember;
  rich.onclick = (e) => {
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
      d[k] = el.type === "checkbox" ? el.checked : el.value;
      if (k === "type") visibility();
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
  cover();
  autosave = setInterval(() => {
    if (dirty && !busy && !saving) save().catch(warn);
  }, 12000);
}
function visibility() {
  for (const [k, ts] of Object.entries({
    developer: ["게임", "분석"],
    hours: ["게임", "분석"],
    director: ["영화", "드라마", "애니"],
    episode: ["드라마", "애니", "만화", "게임"],
  }))
    $('[data-key="' + k + '"]').parentElement.hidden = !ts.includes(live.type);
}
function touch() {
  dirty = true;
  version++;
  $("#saved").textContent = "변경사항 저장 전";
}
function stars() {
  all("#stars button").forEach((b, i) =>
    b.style.setProperty(
      "--fill",
      Math.min(100, Math.max(0, ((live.rating || 0) - i) * 100)) + "%",
    ),
  );
  $("#score").textContent = live.rating || "–";
}
let saveTail = Promise.resolve();
function save(required = false) {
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
      status("기기 저장 완료 · 동기화 중…");
      try {
        if (!session.ticket) throw Error("다시 로그인하세요.");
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
function cover() {
  const el = $("#cover");
  el.hidden = !live.cover;
  if (live.cover) el.src = live.files[live.cover.slice(1)] || live.cover;
}
function mode() {
  const d = live;
  $("#rich").hidden = $("#toolbar").hidden = d.source;
  $("#md").hidden = !d.source;
  $('[data-act="mode"]').textContent = d.source ? "기본 모드" : "Markdown 모드";
  if (d.source) $("#md").value = d.body;
  else {
    $("#rich").innerHTML = clean(marked.parse(d.body));
    showImages($("#rich"));
  }
}
function syncRich() {
  const copy = $("#rich").cloneNode(true);
  for (const el of all("details", copy)) el.removeAttribute("open");
  for (const img of all("img[data-src]", copy)) {
    img.setAttribute("src", img.dataset.src);
    delete img.dataset.src;
  }
  live.body = copy.innerHTML;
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
      /(?:v=|youtu\.be\/|embed\/)([\w-]{11})/,
    )?.[1];
    if (id)
      insert(
        `<iframe src="https://www.youtube-nocookie.com/embed/${id}" allowfullscreen></iframe>`,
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
    "assets/images/posts/" + day().slice(0, 4) + "/" + d.id + "/" + uid();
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
    if (k === "삭제") f.remove();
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
    tax ? "분류 관리" : "꾸미기 · 설정",
    `<div class="fields">${join(
      Object.entries(prefs).filter(
        ([k]) => tax === ["tags", "categories"].includes(k),
      ),
      ([k, l]) =>
        `<label>${l}<textarea data-pref="${k}">${esc(config[k] ?? "")}</textarea>${mediaKeys.includes(k) ? `<input type="file" accept="image/*" data-photo="${k}">` : ""}</label>`,
    )}</div>
 ${tax ? join(cats, (x) => `<p>${esc(x)} · ${posts.filter((p) => p.category === x).length}</p>`) + join(tags, (x) => esc(x) + " " + posts.filter((p) => split(p.meta.tags).includes(x)).length + "　") : ""}
 <div class="row">${btn("sample", "미리보기")}${btn("apply", "변경 저장", "active")}</div>`,
  );
  if (tax) {
    const box = document.createElement("section");
    admin.append(box);
    box.innerHTML =
      '<h3>분류 변경 · 통합</h3><select id="kind"><option value="categories">카테고리</option><option value="tags">태그</option></select> <select id="old"></select> <input id="dest" placeholder="변경하거나 합칠 이름">' +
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
      `<img src="${esc(config.banner || "/assets/room.png")}"><h3>${esc(config.nick)}</h3><p>${esc(config.intro)}</p><p>${esc(config.bio)}</p>`,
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
    const k = im.getAttribute("src").slice(1);
    if (files[k]) im.src = files[k];
  }
}
function publish() {
  if (!live.title?.trim() && !live.work?.trim())
    throw Error("제목이나 작품명을 입력하세요");
  const m = modal(
    "게시글 발행 설정",
    `<p>공개 · ${esc(live.title || live.work)}</p><label>카테고리<select id="pubcat">${options(uniq([live.category, ...cats]), live.category)}</select></label>
 <label>태그<input id="pubtags" value="${esc(live.tags)}"></label><p>발행일 · 한국 시간 ${esc(live.date || day())}</p>
 ${live.cover ? "대표 이미지 지정됨" : "대표 이미지 없음"}　${live.pin ? "상단 고정" : ""}　${live.spoiler ? "스포일러" : ""}
 <p>공개 저장소 이력에 남습니다. 비공개 · 예약 · 댓글 미연결</p>${btn("confirm", "발행하기", "active")}`,
  );
  $('[data-act="confirm"]', m).onclick = async () => {
    if (busy) return;
    live.category = $("#pubcat").value;
    live.tags = split($("#pubtags").value).join(", ");
    for (const k of ["category", "tags"])
      $('[data-key="' + k + '"]').value = live[k];
    m.close();
    try {
      await commit({ ...live, action: "save" });
    } catch (e) {
      warn(e);
    }
  };
}
async function commit(d) {
  if (busy) return;
  busy = true;
  const m = modal(
    "저장 중",
    '<p id="step">기기 사본 확인 중…</p><progress></progress>',
  );
  $("button", m).hidden = true;
  m.oncancel = (e) => e.preventDefault();
  try {
    if (live) {
      await save(true);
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
    const { sha, draftRemoved } = await call("/commit", { ...d, files });
    dirty = false;
    clearInterval(autosave);
    if (d.action === "save") await local("delete", d.id).catch(() => {});
    localStorage.lastDeploy = sha;
    m.innerHTML = `<h2>저장 완료</h2>${draftRemoved === false ? "<p>동기화 초안이 남아 있습니다. 최신 내용을 확인하세요.</p>" : ""}<p>${esc(sha.slice(0, 8))} · <a id="deploy">배포 확인 중…</a></p><a hidden id="fresh" href="${esc(d.action === "save" ? d.url || "/record/" + d.id + "/" : "/")}">블로그에서 확인 ↗</a>　<a href="/admin/">관리로 돌아가기</a>`;
    for (let i = 0; i < 36 && m.isConnected; i++) {
      if (["success", "failure", "cancelled"].includes(await status(sha)))
        break;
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
    p = posts?.[+v];
  if (a === "close") return b.closest("dialog").close();
  if (a === "login") return login();
  if (busy) return;
  if (a === "logout") {
    if (live && dirty) await save();
    await saveTail;
    await call("/logout");
    delete session.ticket;
    dirty = false;
    go("/");
    return;
  }
  if (!session.ticket) {
    if (live && a === "save") return save();
    if (admin)
      throw Error("세션이 끝났습니다. 초안을 저장하고 다시 로그인하세요.");
    return;
  }
  if (
    nav.some(([k]) => k === a) ||
    ["edit", "copy", "delete", "draft"].includes(a)
  ) {
    if (!admin)
      return go("/admin/#" + a + ":" + encodeURIComponent(p?.path || ""));
    if (saving) await saveTail;
    if (dirty && !confirm("저장하지 않은 변경을 두고 이동할까요?")) return;
    dirty = false;
    if (nav.some(([k]) => k === a)) return view(a);
    if (a === "delete") {
      if (
        !confirm(
          "공개 글을 삭제하고 이 브라우저 휴지통에 보관할까요? 이미지는 유지됩니다.",
        )
      )
        return;
      const trash = {
        ...fromPost(p),
        id: uid(),
        trash: true,
        saved: Date.now(),
      };
      await local("put", trash);
      return commit({ action: "delete", path: p.path, head: c.head });
    }
    return editor(fromPost(p, a === "copy"));
  }
  switch (a) {
    case "start":
      return editor({
        type: v,
        category: v,
        id: uid(),
        head: c.head,
        files: {},
        body: s.template || templates[v] || "",
        source: false,
      });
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
          path: "",
          url: "",
          cloudRev: null,
          unsynced: true,
        });
      }
      if (a === "cloudOpen") await local("put", d);
      if (a === "resume" && cloud && d.unsynced) {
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
      const m = modal(
        "미리보기",
        `<article><h1>${esc(live.title || live.work)}</h1>${info(live)}<div class="prose">${clean(marked.parse(live.body))}</div></article>`,
      );
      showImages(m);
      break;
    }
    case "publish":
      publish();
      break;
    case "clearCover":
      live.cover = "";
      cover();
      touch();
      break;
    case "star":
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
async function init() {
  c = await (await fetch("/catalog.json", { cache: "no-store" })).json();
  s = c.settings;
  posts = c.posts;
  cats = uniq([...split(s.categories), ...posts.map((x) => x.category)]);
  tags = uniq([...split(s.tags), ...posts.flatMap((x) => split(x.meta.tags))]);
  current = posts.find((p) => p.path === document.body.dataset.path);
  theme(s);
  if ($("#cards")) {
    shelf();
    player().catch(() => {});
  }
  if (current && $("#info")) {
    $("#info").innerHTML = info(current.meta);
    $("#related").innerHTML = join(
      posts.filter(
        (p) =>
          p !== current &&
          ((current.meta.work && p.meta.work === current.meta.work) ||
            (current.meta.series && p.meta.series === current.meta.series)),
      ),
      (p) => `<p><a href="${esc(p.url)}">↗ ${esc(p.meta.title)}</a></p>`,
    );
  }
  let error = "";
  try {
    const q = new URLSearchParams(location.search);
    if (admin && q.has("code")) {
      history.replaceState({}, "", "/admin/");
      if (!session.state || q.get("state") !== session.state)
        throw Error("로그인 검증 실패");
      delete session.state;
      session.ticket = (
        await call("/exchange", {
          code: q.get("code"),
          verifier: session.verifier,
        })
      ).id;
      delete session.verifier;
    }
    if (q.has("error")) throw Error("로그인이 취소되었습니다.");
    if (session.ticket) await call("/session");
  } catch (e) {
    error = e.message;
    delete session.ticket;
  }
  if (!session.ticket) {
    if (admin)
      admin.innerHTML = `<section class="signin"><img src="/assets/drawer.svg" width="68"><h2>${esc(s.name)} 관리</h2><p>${esc(error || (api === "/lab" ? "체험판 실행 창에 표시된 전용 주소로 접속하세요." : api ? "등록된 운영자만 로그인할 수 있습니다." : "GitHub 인증 서버 연결 전입니다. AUTH_SETUP.md를 확인하세요."))}</p>${api && api !== "/lab" ? btn("login", "GitHub 로그인", "active") : ""}</section>`;
    return;
  }
  $("#login").textContent = "관리 ↗";
  $("#quick").innerHTML =
    btn("new", "글쓰기") +
    btn("dash", "관리") +
    (current
      ? join(["edit", "copy", "delete"], (a, i) =>
          btn(a + ":" + posts.indexOf(current), ["수정", "복제", "삭제"][i]),
        )
      : "") +
    btn("draft", "초안") +
    btn("logout", "로그아웃");
  if (admin) {
    db = await openDB();
    const [a, path] = location.hash.slice(1).split(":");
    if (a) {
      history.replaceState({}, "", "/admin/");
      const b = document.createElement("button");
      b.dataset.act =
        a + ":" + posts.findIndex((p) => p.path === decodeURIComponent(path));
      return action({ target: b });
    }
    await view("dash");
  }
}
window.addEventListener("beforeunload", (e) => {
  if (dirty || busy || saving) {
    e.preventDefault();
    e.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && live && dirty && !busy) save().catch(warn);
});
document.addEventListener("click", (e) => action(e).catch(warn));
init().catch((e) => {
  if (admin) admin.textContent = e.message;
  else console.error(e);
});
