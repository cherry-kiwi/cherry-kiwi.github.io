import { watchTypes } from "./shared.js";

const label = (type) => (type === "독서" ? "책" : type);
const choices = (type) =>
  watchTypes
    .map(
      (t) =>
        '<option value="' +
        t +
        '"' +
        (t === type ? " selected" : "") +
        ">" +
        label(t) +
        "</option>",
    )
    .join("");

export function watchlist(root, { call, esc, write }) {
  const $ = (sel) => root.querySelector(sel);
  let items = [],
    finished = false,
    editing = "",
    ready = false;
  const inputs = (item = {}) =>
    '<select name="type" aria-label="작품 종류">' +
    choices(item.type) +
    "</select>" +
    '<input name="work" aria-label="작품 제목" required maxlength="180" autocomplete="off" placeholder="작품 제목" value="' +
    esc(item.title) +
    '">';
  root.innerHTML =
    '<form class="watchAdd">' +
    inputs() +
    '<button type="submit">＋ 추가</button></form>' +
    '<div class="watchTools"><div>' +
    '<button type="button" data-list="next"></button>' +
    '<button type="button" data-list="finished"></button></div>' +
    '<select aria-label="종류별 보기"><option value="">전체 종류</option>' +
    choices() +
    "</select>" +
    '<button type="button" data-list="refresh">새로고침</button></div>' +
    '<p role="status"></p><ul></ul>';
  const add = $(".watchAdd"),
    filter = $(".watchTools select"),
    list = $("ul"),
    status = $("[role=status]");
  function render() {
    const count = items.filter((x) => x.completed).length;
    for (const [k, text, active] of [
      ["next", "볼 예정 " + (items.length - count), !finished],
      ["finished", "감상 완료 " + count, finished],
    ]) {
      const b = $('[data-list="' + k + '"]');
      b.textContent = text;
      b.setAttribute("aria-pressed", active);
    }
    const visible = items
      .filter(
        (x) =>
          !!x.completed === finished &&
          (!filter.value || x.type === filter.value),
      )
      .sort((a, b) =>
        finished ? b.completed - a.completed : b.added - a.added,
      );
    list.innerHTML = visible
      .map((item) => {
        const title = esc(item.title);
        const body =
          editing === item.id
            ? '<form class="watchEdit">' +
              inputs(item) +
              '<button class="watchRemove" type="button" data-list="remove">삭제</button>' +
              '<button type="button" data-list="cancel">취소</button><button type="submit">저장</button></form>'
            : '<label><input type="checkbox" ' +
              (finished ? "checked " : "") +
              'aria-label="' +
              title +
              (finished ? " 다시 볼 예정으로 이동" : " 감상 완료") +
              '">' +
              "<span>" +
              label(item.type) +
              "</span><strong>" +
              title +
              "</strong></label>" +
              '<div><button type="button" data-list="write">감상 쓰기</button>' +
              '<button type="button" data-list="edit">수정</button></div>';
        return '<li data-id="' + esc(item.id) + '">' + body + "</li>";
      })
      .join("");
    if (ready && !visible.length)
      list.innerHTML =
        '<li class="watchEmpty"><div class="inkFrame" aria-hidden="true"><div></div></div>' +
        (filter.value
          ? "이 종류에 해당하는 작품이 없어요."
          : finished
            ? "다 본 작품에 체크하면 여기에 모여요."
            : "다음에 볼 작품을 추가해 보세요.") +
        "</li>";
    sync();
  }
  function sync() {
    const waiting = root.getAttribute("aria-busy") === "true";
    for (const el of root.querySelectorAll("button, input, select")) {
      el.disabled =
        waiting ||
        (!ready && el.dataset.list !== "refresh") ||
        (!!editing && !el.closest(".watchEdit"));
    }
  }
  async function run(action, data, success) {
    if (root.getAttribute("aria-busy") === "true") return;
    root.setAttribute("aria-busy", "true");
    sync();
    status.textContent = action === "list" ? "불러오는 중…" : "저장 중…";
    try {
      const result = await call("/watchlist/" + action, data);
      if (!root.isConnected) return;
      status.textContent = "";
      success(result);
      render();
    } catch (e) {
      status.textContent = e.message;
      if (action === "update" && !editing) render();
    } finally {
      root.setAttribute("aria-busy", "false");
      sync();
    }
  }
  function refresh() {
    return run("list", {}, (result) => {
      items = result.items;
      ready = true;
    });
  }
  const find = (el) => items.find((x) => x.id === el.closest("li")?.dataset.id);
  function update(item, type, title, done) {
    return run(
      "update",
      { id: item.id, rev: item.rev, type, title, done },
      (result) => {
        items[items.indexOf(item)] = result.item;
        if (editing && filter.value) filter.value = type;
        editing = "";
        if (done !== finished)
          status.textContent = done
            ? "감상 완료로 옮겼어요."
            : "볼 예정으로 옮겼어요.";
      },
    );
  }
  root.onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target,
      field = form.elements.work;
    const title = field.value.trim(),
      type = form.elements.type.value;
    if (!title) {
      status.textContent = "작품 제목을 입력해 주세요.";
      field.focus();
      return;
    }
    if (form === add) {
      await run("add", { type, title }, ({ item }) => {
        items.unshift(item);
        finished = false;
        if (filter.value) filter.value = type;
        field.value = "";
      });
      field.focus();
    } else await update(find(form), type, title, finished);
  };
  root.onchange = (e) => {
    const field = e.target;
    if (field === filter) {
      status.textContent = "";
      render();
    } else if (field.type === "checkbox") {
      const item = find(field);
      update(item, item.type, item.title, field.checked);
    }
  };
  root.onclick = (e) => {
    const op = e.target.closest("[data-list]")?.dataset.list;
    if (!op) return;
    const item = find(e.target);
    status.textContent = "";
    if (op === "refresh") return refresh();
    if (op === "write") return write(item);
    if (op === "remove") {
      if (!confirm("‘" + item.title + "’을 목록에서 삭제할까요?")) return;
      return run("remove", { id: item.id, rev: item.rev }, () => {
        items = items.filter((x) => x !== item);
        editing = "";
      });
    }
    if (op === "next" || op === "finished") finished = op === "finished";
    editing = op === "edit" ? item.id : "";
    render();
    if (editing) $(".watchEdit input").focus();
  };
  render();
  return refresh();
}
