(() => {
  const pref = localStorage.getItem("dd_theme") ?? "system";
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = pref === "system" ? (dark ? "dark" : "light") : pref;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = pref;
})();
