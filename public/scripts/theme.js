function resolveTheme(pref) {
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    return pref === "system" ? (dark ? "dark" : "light") : pref;
}

function applyTheme(pref) {
    document.documentElement.dataset.theme = resolveTheme(pref);
    document.documentElement.dataset.themePref = pref;
}

// Apply stored theme before CSS paints to prevent light/dark flash
applyTheme(localStorage.getItem("dd_theme") ?? "system");
