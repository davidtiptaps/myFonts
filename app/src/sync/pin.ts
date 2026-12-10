// Sync PIN: a 4-digit code set in Settings. Only a salted SHA-256 hash is stored
// on the iPad (to check what you type before contacting the server); the PIN itself
// is kept in memory for the session once entered, and sent to the server over HTTPS
// in the X-MyFonts-Pin header. The server stores its own salted hash (deliverable 9).

export interface PinRecord {
  salt: string;
  hash: string;
}

export const PIN_PATTERN = /^\d{4}$/;

export function isValidPin(pin: string): boolean {
  return PIN_PATTERN.test(pin);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function digest(salt: string, pin: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
}

export async function makePinRecord(pin: string): Promise<PinRecord> {
  if (!isValidPin(pin)) throw new Error('A PIN is exactly 4 digits.');
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await digest(salt, pin) };
}

export async function checkPin(record: PinRecord, pin: string): Promise<boolean> {
  return isValidPin(pin) && (await digest(record.salt, pin)) === record.hash;
}

/** The PIN typed this session. Cleared when the app is closed, never persisted. */
let sessionPin: string | null = null;
export const getSessionPin = (): string | null => sessionPin;
export const setSessionPin = (pin: string | null): void => {
  sessionPin = pin;
};
