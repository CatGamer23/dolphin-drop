/**
 * Resolves a stored theme preference into a concrete `"light"` or `"dark"` theme name.
 *
 * @param {"light" | "dark" | "system" | string} pref - User theme preference.
 * @returns {"light" | "dark" | string} Concrete theme identifier applied to the document.
 */
function resolveTheme(pref) {
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    return pref === "system" ? (dark ? "dark" : "light") : pref;
}

/**
 * Applies the resolved theme and stored preference to `document.documentElement.dataset`.
 *
 * @param {"light" | "dark" | "system" | string} pref - User theme preference to apply.
 * @returns {void}
 */
function applyTheme(pref) {
    document.documentElement.dataset.theme = resolveTheme(pref);
    document.documentElement.dataset.themePref = pref;
}

// Apply stored theme before CSS paints to prevent light/dark flash
applyTheme(localStorage.getItem("dd_theme") ?? "system");
