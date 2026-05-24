/**
 * App-level fallback defaults.
 *
 * Note: real defaults live in settings (loaded from %APPDATA%\wmux\config.toml
 * via the settingsStore). These constants are only used when the settings
 * store hasn't loaded yet OR when the user hasn't set anything.
 */

/**
 * Fallback cwd for new tabs when the user hasn't set settings.defaultCwd.
 * Override per-machine in Settings → Behavior → Default working directory.
 * Set to `undefined` to let the shell pick its own start dir (home).
 */
export const FALLBACK_CWD: string | undefined = "D:\\HAFIZH_MIGRASI\\KODING HAFIZH";
