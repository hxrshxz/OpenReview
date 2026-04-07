/**
 * Color support detection.
 *
 * picocolors already respects `NO_COLOR` and `TERM=dumb` natively.
 * This module adds support for the `--no-color` CLI flag by setting
 * `process.env.NO_COLOR` before any picocolors calls.
 */

/** Returns `true` when colour output should be suppressed. */
export function isColorDisabled(): boolean {
  return (
    process.env['NO_COLOR'] != null && process.env['NO_COLOR'] !== '' ||
    process.env['TERM'] === 'dumb'
  );
}

/** Returns `true` when colour output is enabled. */
export function isColorEnabled(): boolean {
  return !isColorDisabled();
}

/**
 * Call once — before any picocolors import is evaluated — when the
 * `--no-color` flag is present on the command line.
 */
export function disableColor(): void {
  process.env['NO_COLOR'] = '1';
}
