/**
 * App-level fallback defaults.
 *
 * Note: real defaults live in settings (loaded from %APPDATA%\wmux\config.toml
 * via the settingsStore). These constants are only used when the settings
 * store hasn't loaded yet OR when the user hasn't set anything.
 */

/** Hard-coded fallback when no settings.defaultCwd and no home dir available. */
export const FALLBACK_CWD: string | undefined = undefined;
