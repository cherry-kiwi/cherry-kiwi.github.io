// Run in the head, before the first paint and independently of the post catalog.
(() => {
  const key = "taste-archive.theme";
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const tint = document.querySelector('meta[name="theme-color"]');
  let preference;

  function render() {
    const dark = preference ? preference === "dark" : system.matches;
    root.dataset.theme = dark ? "dark" : "light";
    tint.content = dark ? "#1b191f" : "#fffefd";
    document.querySelectorAll(".themeToggle").forEach((button) => {
      button.setAttribute("aria-pressed", String(dark));
      button.title = dark ? "라이트 모드로 전환" : "다크 모드로 전환";
    });
  }
  function restore() {
    try {
      const value = localStorage.getItem(key);
      preference = value === "dark" || value === "light" ? value : null;
    } catch { /* Storage may be disabled. Keep this page's selection. */ }
    render();
  }
  restore();
  document.addEventListener("DOMContentLoaded", render, { once: true });
  document.addEventListener("click", (event) => {
    if (!event.target.closest("button.themeToggle")) return;
    preference = root.dataset.theme === "dark" ? "light" : "dark";
    render();
    try { localStorage.setItem(key, preference); } catch { /* Session only. */ }
  });
  system.addEventListener("change", render);
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) restore();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restore();
  });
})();
