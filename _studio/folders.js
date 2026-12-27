export const sep = " › ";
export function tree(names) {
  const roots = [];
  for (const path of names) {
    const [name, child] = path.split(sep);
    let node = roots.find((g) => g.name === name);
    if (!node) {
      node = { name, kids: [], sources: [name] };
      roots.push(node);
    }
    if (child) node.kids.push({ name: child, sources: [path] });
  }
  return roots;
}
export function flat(groups) {
  return groups.flatMap((g) => [
    [g.name, g],
    ...g.kids.map((k) => [g.name + sep + k.name, k]),
  ]);
}
export function folderManager({
  admin,
  cats,
  posts,
  esc,
  modal,
  save,
  changed,
}) {
  const groups = tree(cats);
  const size = (o) =>
    posts.filter((p) => o.sources.includes(p.category)).length;
  const box = document.createElement("div");
  admin.append(box);
  function draw() {
    const line = (o, i, j = -1) => {
      const a = j === -1 ? groups : groups[i].kids,
        n = j === -1 ? i : j;
      return `<div class="folderRow ${j < 0 ? "root" : ""}" data-i="${i}" data-j="${j}"><strong>${j < 0 ? '<img width="18" alt="" src="/assets/folder.svg">' : "└"}　${esc(o.name)} (${size(o) + (o.kids || []).reduce((v, x) => v + size(x), 0)})</strong><button data-op="up" aria-label="위로" ${n ? "" : "disabled"}>↑</button><button data-op="down" aria-label="아래로" ${n + 1 < a.length ? "" : "disabled"}>↓</button><button data-op="edit">수정</button><button data-op="remove">삭제</button></div>`;
    };
    box.innerHTML =
      '<div class="row treeTools"><button data-op="new">＋ 카테고리 추가</button><button class="active" data-op="save">저장하기</button></div>' +
      groups
        .map(
          (g, i) =>
            '<section class="folderBox">' +
            line(g, i) +
            g.kids.map((k, j) => line(k, i, j)).join("") +
            '<button data-i="' +
            i +
            '" data-op="child">＋ 하위 카테고리 추가</button></section>',
        )
        .join("");
  }
  box.onclick = (e) => {
    const b = e.target.closest("[data-op]");
    if (!b) return;
    const op = b.dataset.op,
      r = b.closest("[data-i]")?.dataset,
      i = Number(r?.i),
      j = Number(r?.j),
      child = j >= 0 || op === "child",
      list = child ? groups[i].kids : groups,
      n = j >= 0 ? j : i,
      obj = op === "child" ? null : list[n];
    function refresh() {
      changed();
      draw();
    }
    if (op === "save") {
      const pairs = flat(groups);
      return save({
        names: pairs.map(([k]) => k),
        moves: pairs.flatMap(([k, o]) => o.sources.map((old) => [old, k])),
      });
    }
    if (op === "up" || op === "down") {
      const t = n + (op === "up" ? -1 : 1);
      [list[n], list[t]] = [list[t], list[n]];
      refresh();
      box
        .querySelectorAll(".folderBox")
        [child ? i : t].querySelectorAll(".folderRow")
        [child ? t + 1 : 0].scrollIntoView({ block: "nearest" });
      return;
    }
    if (op === "remove") {
      if (!child && groups.length === 1) {
        modal("삭제할 수 없어요", "상위 카테고리를 먼저 추가해 주세요.");
        return;
      }
      const affected = [obj, ...(obj.kids || [])],
        count = affected.reduce((v, x) => v + size(x), 0),
        targets = flat(groups).filter(([, o]) => !affected.includes(o));
      const m = modal(
        esc(obj.name) + " 삭제",
        (affected.length > 1 ? "<p>하위 카테고리도 함께 삭제됩니다.</p>" : "") +
          (count
            ? "<label>글 " +
              count +
              '개를 옮길 곳<select required><option value="">선택하세요</option>' +
              targets
                .map(
                  ([k], t) =>
                    '<option value="' + t + '">' + esc(k) + "</option>",
                )
                .join("") +
              "</select></label>"
            : "") +
          '<p>글과 이미지는 삭제되지 않습니다.</p><button class="active">삭제하기</button>',
      );
      m.querySelector(".active").onclick = () => {
        const select = m.querySelector("select");
        if (select && !select.reportValidity()) return;
        if (count)
          targets[+select.value][1].sources.push(
            ...affected.flatMap((o) => o.sources),
          );
        list.splice(n, 1);
        m.close();
        refresh();
      };
      return;
    }
    const m = modal(
      (child ? "하위 " : "") + "카테고리 " + (obj ? "수정" : "추가"),
      "<form>" +
        (child
          ? "<label>상위 폴더<select>" +
            groups
              .map(
                (g, t) =>
                  '<option value="' +
                  t +
                  '" ' +
                  (t === i ? "selected" : "") +
                  ">" +
                  esc(g.name) +
                  "</option>",
              )
              .join("") +
            "</select></label>"
          : "") +
        '<label>이름<input maxlength="50" required value="' +
        esc(obj?.name || "") +
        '"></label><p role="alert"></p><button class="active">적용</button></form>',
    );
    m.querySelector("input").select();
    m.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      const name = m.querySelector("input").value.trim(),
        to = child ? groups[+m.querySelector("select").value].kids : groups;
      if (
        !name ||
        /[,，›{}]/.test(name) ||
        name === "전체" ||
        to.some((o) => o !== obj && o.name === name)
      ) {
        m.querySelector("[role=alert]").textContent =
          "중복된 이름이나 쉼표, 중괄호, › 는 사용할 수 없어요.";
        return;
      }
      if (obj) {
        obj.name = name;
        if (to !== list) {
          list.splice(n, 1);
          to.push(obj);
        }
      } else to.push({ name, sources: [], ...(!child ? { kids: [] } : {}) });
      m.close();
      refresh();
      if (!obj)
        box
          .querySelectorAll(".folderBox")
          [
            child ? +m.querySelector("select").value : groups.length - 1
          ].scrollIntoView({ block: "nearest" });
    };
  };
  draw();
}
