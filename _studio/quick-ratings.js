import { isReview, reviewScore } from "./review.js";

// Mount only after the owner session is verified. Keep edits across searches,
// pagination and changes of list layout, independently of any editor drafts.
export function quickRatings(catalog, call, esc) {
  const pending = new Map();
  const tray = document.createElement("div");
  tray.className = "ratingTray";
  tray.hidden = true;
  tray.innerHTML =
    '<span role="status"></span><button type="button">취소</button><button type="button" class="active">별점 저장</button>';
  document.body.append(tray);
  const [message, cancel, save] = tray.children;
  let saving = false,
    deploying = false,
    notice = "",
    timer;

  function control(i) {
    const p = catalog.posts[i];
    if (p.meta.lockRev) return "";
    const value = pending.get(p) ?? Number(p.meta.rating || 0);
    const choices = Array.from(
      { length: 11 },
      (_, j) =>
        '<option value="' +
        j / 2 +
        '"' +
        (j / 2 === value ? " selected" : "") +
        ">" +
        (j ? (j / 2).toFixed(1) + "점" : "미평가") +
        "</option>",
    ).join("");
    return (
      '<div class="rateSlot' +
      (pending.has(p) ? " changed" : "") +
      '" data-rate="' +
      i +
      '"><div class="rateControl">' +
      '<div class="rateView" data-value="' +
      value +
      '">' +
      view(p, value) +
      "</div>" +
      '<select aria-label="' +
      esc(p.meta.title) +
      ' 별점 수정"' +
      (saving ? " disabled" : "") +
      ">" +
      choices +
      "</select></div></div>"
    );
  }
  function view(p, value) {
    const m = p.meta;
    if (
      !value &&
      !m.rating &&
      !isReview(m) &&
      !m.work &&
      !["게임", "애니", "독서"].includes(m.type)
    )
      return '<span class="addRating" title="별점 추가">☆</span>';
    return reviewScore({ rating: value }, true);
  }
  function update() {
    clearTimeout(timer);
    const count = pending.size;
    tray.hidden = !count && !notice && !saving;
    cancel.hidden = save.hidden = !count;
    cancel.disabled = saving;
    save.disabled = saving || deploying || !sessionStorage.ticket;
    message.textContent = saving
      ? "별점 저장 중…"
      : notice ||
        (deploying ? "이전 별점 반영 중…" : "별점 " + count + "개 변경");
    if (!count && notice)
      timer = setTimeout(() => {
        notice = "";
        tray.hidden = true;
      }, 4200);
    for (const slot of document.querySelectorAll("[data-rate]")) {
      const p = catalog.posts[slot.dataset.rate];
      const value = pending.get(p) ?? Number(p.meta.rating || 0);
      const select = slot.querySelector("select");
      select.disabled = saving || !sessionStorage.ticket;
      select.value = String(value);
      slot.classList.toggle("changed", pending.has(p));
      const output = slot.querySelector(".rateView");
      if (output.dataset.value !== String(value)) {
        output.dataset.value = String(value);
        output.innerHTML = view(p, value);
      }
    }
  }
  function change(slot, value) {
    if (saving || !sessionStorage.ticket) return;
    const p = catalog.posts[slot.dataset.rate];
    if (value === Number(p.meta.rating || 0)) pending.delete(p);
    else pending.set(p, value);
    notice = "";
    update();
  }
  // Each half of a star is a separate target. The number opens a native
  // picker so every half-step and clearing are also accessible by keyboard.
  document.addEventListener("click", (e) => {
    const star = e.target.closest(".rateView .reviewScore > span");
    if (!star) return;
    const box = star.getBoundingClientRect();
    const index = [...star.parentElement.children].indexOf(star);
    change(
      star.closest("[data-rate]"),
      index + (e.clientX < box.left + box.width / 2 ? 0.5 : 1),
    );
  });
  document.addEventListener("change", (e) => {
    if (e.target.matches(".rateControl select"))
      change(e.target.closest("[data-rate]"), Number(e.target.value));
  });
  function reset() {
    pending.clear();
    notice = "";
    update();
  }
  cancel.onclick = reset;

  async function checkDeployment(sha) {
    // Another commit needs the matching Pages catalog. Do not block browsing.
    for (let i = 0; i < 36; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const status = await call("/status", { sha }).catch(() => null);
      if (status?.state === "success") return "블로그에 별점을 반영했어요.";
      if (["failure", "cancelled"].includes(status?.state))
        return "별점은 저장됐지만 배포가 중단됐어요. 관리에서 확인해 주세요.";
      if (!sessionStorage.ticket) break;
    }
    return "배포 상태를 관리에서 확인해 주세요.";
  }
  save.onclick = async () => {
    if (saving || deploying || !pending.size || !sessionStorage.ticket) return;
    saving = true;
    update();
    try {
      const ratings = [...pending].map(([p, rating]) => ({
        path: p.path,
        rating,
      }));
      const { sha } = await call("/commit", {
        action: "ratings",
        head: catalog.head,
        ratings,
      });
      for (const [p, rating] of pending) p.meta.rating = rating;
      pending.clear();
      catalog.head = sha;
      localStorage.lastDeploy = sha;
      notice = "별점을 저장했어요. 블로그에 반영 중이에요.";
      deploying = true;
      checkDeployment(sha).then((text) => {
        deploying = false;
        notice = pending.size ? "" : text;
        update();
      });
    } catch (err) {
      notice = !sessionStorage.ticket
        ? "로그인이 만료됐어요. 다시 로그인해 주세요."
        : err.message;
    } finally {
      saving = false;
      update();
    }
  };
  return {
    control,
    get unsaved() {
      return pending.size > 0;
    },
    leave() {
      if (saving) return false;
      if (!pending.size) return true;
      if (!confirm("저장하지 않은 별점 변경을 취소할까요?")) return false;
      reset();
      return true;
    },
  };
}
