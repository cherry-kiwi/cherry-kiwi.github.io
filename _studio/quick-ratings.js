import { isReview, reviewScore } from "./review.js";

// Keep an explicit, short-lived selection through GitHub's same-tab redirect.
// The callback never writes a rating. It only restores the list for review.
const returnKey = "ratingLogin";
function selection() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(returnKey));
    if (draft && Array.isArray(draft.rows) && draft.expires > Date.now())
      return draft;
  } catch {}
  sessionStorage.removeItem(returnKey);
}
export function ratingReturn(state) {
  const draft = selection();
  if (!state || draft?.state !== state) return;
  const url = new URL(draft.href, location.origin);
  if (
    url.origin !== location.origin ||
    !["/", "/tags/", "/blog/"].includes(url.pathname)
  )
    return;
  draft.state = null;
  sessionStorage.setItem(returnKey, JSON.stringify(draft));
  return url.pathname + url.search;
}

// Anyone can try the visible stars. Only a verified owner may commit changes.
export function quickRatings(catalog, call, esc, login) {
  const pending = new Map();
  const tray = document.createElement("div");
  tray.className = "ratingTray";
  tray.hidden = true;
  tray.innerHTML =
    '<span role="status"></span><button type="button">취소</button><button type="button" class="active">별점 저장</button>';
  document.body.append(tray);
  const [message, cancel, save] = tray.children;
  let owner = false,
    leaving = false,
    signingIn = false,
    saving = false,
    deploying = false,
    notice = "",
    timer;

  const canSave = () => owner && !!sessionStorage.ticket;
  function control(i) {
    const p = catalog.posts[i];
    if (p.meta.lockRev) return "";
    if (
      !owner &&
      !isReview(p.meta) &&
      !p.meta.rating &&
      p.category !== "게임 › 후기"
    )
      return "";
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
      '"><div class="rateControl" title="별을 눌러 선택 · 숫자를 눌러 변경 또는 미평가">' +
      '<div class="rateView" data-value="' +
      value +
      '">' +
      view(p, value) +
      "</div>" +
      '<select aria-label="' +
      esc(p.meta.title) +
      ' 별점 수정"' +
      (saving || signingIn ? " disabled" : "") +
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
    cancel.disabled = saving || signingIn;
    save.disabled = saving || deploying || signingIn;
    save.textContent = canSave() ? "별점 저장" : "관리자 로그인";
    message.textContent = signingIn
      ? "로그인 연결 중…"
      : saving
        ? "별점 저장 중…"
        : notice ||
          (deploying
            ? "이전 별점 반영 중…"
            : !canSave()
              ? "로그인 후 저장"
              : "별점 " + count + "개 변경");
    if (!count && notice)
      timer = setTimeout(() => {
        notice = "";
        tray.hidden = true;
      }, 4200);
    for (const slot of document.querySelectorAll("[data-rate]")) {
      const p = catalog.posts[slot.dataset.rate];
      const value = pending.get(p) ?? Number(p.meta.rating || 0);
      const select = slot.querySelector("select");
      select.disabled = saving || signingIn;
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
    if (saving || signingIn) return;
    const p = catalog.posts[slot.dataset.rate];
    if (value === Number(p.meta.rating || 0)) pending.delete(p);
    else pending.set(p, value);
    notice = "";
    update();
  }
  // Each half of a star is a separate target. The number opens a native
  // picker so every half-step and clearing are also accessible by keyboard.
  function starValue(star, x) {
    const box = star.getBoundingClientRect();
    const index = [...star.parentElement.children].indexOf(star);
    return index + (x < box.left + box.width / 2 ? 0.5 : 1);
  }
  const starSelector = ".rateView .reviewScore > span";
  document.addEventListener("pointermove", (e) => {
    if (saving || signingIn || e.pointerType !== "mouse") return;
    const star = e.target.closest(starSelector);
    if (!star) return;
    const score = star.parentElement;
    const value = starValue(star, e.clientX);
    if (score.dataset.preview === String(value)) return;
    score.dataset.preview = value;
    const preview = document.createElement("div");
    preview.innerHTML = reviewScore({ rating: value }, true);
    const next = preview.firstElementChild;
    // Keep the hit targets intact between pointerdown and click.
    for (let i = 0; i < 5; i++)
      score.children[i].replaceChildren(...next.children[i].childNodes);
    score.lastElementChild.textContent = value.toFixed(1);
  });
  document.addEventListener("pointerout", (e) => {
    const score = e.target.closest(".rateView [data-preview]");
    if (!score || score.contains(e.relatedTarget)) return;
    const output = score.closest(".rateView");
    output.innerHTML = reviewScore(
      { rating: Number(output.dataset.value) },
      true,
    );
  });
  document.addEventListener("click", (e) => {
    const star = e.target.closest(starSelector);
    if (!star) return;
    const slot = star.closest("[data-rate]");
    const value = starValue(star, e.clientX);
    if (star.parentElement.hasAttribute("data-preview"))
      slot.querySelector(".rateView").dataset.value = "";
    change(slot, value);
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
    if (saving || signingIn || deploying || !pending.size) return;
    if (!canSave()) {
      signingIn = true;
      update();
      try {
        await login((state) => {
          sessionStorage.setItem(
            returnKey,
            JSON.stringify({
              state,
              href: location.pathname + location.search,
              y: scrollY,
              expires: Date.now() + 15 * 60_000,
              rows: [...pending].map(([p, value]) => [
                p.path,
                Number(p.meta.rating || 0),
                value,
              ]),
            }),
          );
          leaving = true;
        });
      } catch (err) {
        leaving = false;
        notice = err.message;
      } finally {
        signingIn = false;
        update();
      }
      return;
    }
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
    authorize() {
      owner = true;
      update();
    },
    restore() {
      const draft = selection();
      if (
        draft?.state !== null ||
        draft.href !== location.pathname + location.search
      )
        return;
      sessionStorage.removeItem(returnKey);
      const posts = new Map(catalog.posts.map((p) => [p.path, p]));
      let skipped = false;
      for (const [path, original, value] of draft.rows) {
        const p = posts.get(path);
        if (
          !p ||
          p.meta.lockRev ||
          Number(p.meta.rating || 0) !== original ||
          !Number.isInteger(value * 2) ||
          value < 0 ||
          value > 5
        ) {
          skipped = true;
          continue;
        }
        pending.set(p, value);
      }
      if (skipped) notice = "그사이 바뀐 글은 제외했어요.";
      update();
      requestAnimationFrame(() => scrollTo(0, draft.y));
    },
    get unsaved() {
      return !leaving && pending.size > 0;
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
