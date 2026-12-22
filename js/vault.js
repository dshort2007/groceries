// The lock on the Passwords page. Everything saved there is scrambled on
// this device, with a key made from the family's passphrase, before it goes
// anywhere. Supabase, the copy kept on each device and the Backup file only
// ever hold the scrambled version, and the passphrase itself is never saved.
// The catch is the usual one: forget the passphrase and nothing can open it.
//
// It uses the browser's built-in cryptography (no added code):
//   PBKDF2  turns the passphrase into a key, deliberately slowly, so
//           guessing passphrases one after another is impractical
//   AES-GCM scrambles each entry, and notices if it's been tampered with
// No screen code here, so it can be tested (tests/vault.test.js).

const subtle = globalThis.crypto.subtle;
export const ROUNDS = 600000;
const CHECK = 'dchome-vault';

const toText = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const toBytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

// The key for a passphrase. `salt` is a random value stored beside the
// data, so the same passphrase gives a different key for every family.
export async function makeKey(passphrase, salt, rounds = ROUNDS) {
  const material = await subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: toBytes(salt), iterations: rounds }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Scramble anything that can be written as JSON. Returns { iv, data }.
export async function lock(key, value) {
  const iv = random(12);
  const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  return { iv: toText(iv), data: toText(data) };
}

// The reverse. Throws if the key is wrong or the data was altered.
export async function unlock(key, sealed) {
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: toBytes(sealed.iv) }, key, toBytes(sealed.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// Set up a new vault: what to store so the passphrase can be checked later.
export async function createVault(passphrase, rounds = ROUNDS) {
  const salt = toText(random(16));
  const key = await makeKey(passphrase, salt, rounds);
  return { key, settings: { salt, rounds, check: await lock(key, CHECK) } };
}

// The key, if the passphrase is right; null if it isn't.
export async function openVault(passphrase, settings) {
  const key = await makeKey(passphrase, settings.salt, settings.rounds);
  try {
    return (await unlock(key, settings.check)) === CHECK ? key : null;
  } catch {
    return null;
  }
}

// A random password: letters and numbers in groups, easy to read and type.
// Look-alikes (0/O, 1/l/I) are left out.
export function makePassword(groups = 4) {
  const letters = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = () => {
    // Throw away values that would favour the first few letters.
    for (;;) {
      const [n] = random(1);
      if (n < 256 - (256 % letters.length)) return letters[n % letters.length];
    }
  };
  return Array.from({ length: groups }, () => Array.from({ length: 5 }, pick).join('')).join('-');
}
