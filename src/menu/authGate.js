/**
 * SHA-256 passcode verification & persistent access cookie helper for the
 * Airwolf pre-flight security gate.
 */

const ACCESS_COOKIE_NAME = 'airwolf_access';
const ACCESS_HASH_HEX = '82a1930bd1eea4d1d608e59e027c2d5c69ed633b87b94c2ede3325d6b7f3e431';

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hasAccessCookie() {
  return document.cookie.split(';').some((c) => c.trim() === `${ACCESS_COOKIE_NAME}=1`);
}

export function setAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=1; max-age=31536000; path=/; SameSite=Lax`;
}

export function clearAccessCookie() {
  document.cookie = `${ACCESS_COOKIE_NAME}=; max-age=0; path=/; SameSite=Lax`;
}

export async function verifyPasscode(rawInput) {
  const entered = (rawInput || '').trim().toLowerCase();
  try {
    return (await sha256Hex(entered)) === ACCESS_HASH_HEX;
  } catch {
    return false;
  }
}
