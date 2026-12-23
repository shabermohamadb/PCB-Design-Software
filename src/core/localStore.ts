/**
 * FLOZ ECA - Small settings kept by the browser
 * Private windows and strict privacy settings can block this storage. The program then works with
 * its defaults and forgets the setting at the end, which is reported once on the console.
 */

let reported = false;
function blocked(err: unknown) {
  if (!reported) console.warn('Settings cannot be kept on this device:', err);
  reported = true;
}

export function readLocal(key: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch (err) {
    blocked(err);
    return null;
  }
}

/** False when the setting could not be kept */
export function writeLocal(key: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    blocked(err);
    return false;
  }
}
