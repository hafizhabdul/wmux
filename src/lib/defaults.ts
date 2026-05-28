/**
 * App-level fallback defaults.
 *
 * Note: real defaults live in settings (loaded from %APPDATA%\wmux\config.toml
 * via the settingsStore). These constants are only used when the settings
 * store hasn't loaded yet OR when the user hasn't set anything.
 */

/**
 * Fallback cwd for new tabs when the user hasn't set settings.defaultCwd.
 * `undefined` lets the shell pick its own start dir (home) — the portable
 * default. Each user sets their preferred folder in
 * Settings → Behavior → Default working directory (persisted per-machine).
 */
export const FALLBACK_CWD: string | undefined = undefined;
