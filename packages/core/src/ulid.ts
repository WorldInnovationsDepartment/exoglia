// ULIDs: 48-bit millisecond timestamp + 80 random bits, Crockford base32, 26 upper-case chars.
// No dependency; randomness from an injected source or crypto.getRandomValues.

export const ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const MAX_TIME = 2 ** 48 - 1;

export type Clock = () => number;
export type RandomSource = (bytes: Uint8Array) => void;

export type UlidFactoryOptions = {
  /** Epoch milliseconds. Default: `Date.now`. */
  now?: Clock;
  /** Fills the given array with random bytes. Default: `crypto.getRandomValues`. */
  random?: RandomSource;
};

/** True for a 26-character upper-case Crockford base32 ULID whose time fits 48 bits. */
export function isUlid(s: unknown): s is string {
  return typeof s === "string" && ULID_RE.test(s);
}

/** Epoch milliseconds encoded in a ULID. Throws on an invalid ULID. */
export function ulidTime(id: string): number {
  if (!isUlid(id)) throw new Error(`not a ULID: ${JSON.stringify(id)}`);
  let t = 0;
  for (let i = 0; i < 10; i++) t = t * 32 + ULID_ALPHABET.indexOf(id[i]!);
  return t;
}

function encodeTime(ms: number): string {
  let out = "";
  let t = ms;
  for (let i = 0; i < 10; i++) {
    const r = t % 32;
    out = ULID_ALPHABET[r]! + out;
    t = (t - r) / 32;
  }
  return out;
}

/** Encodes 10 bytes (80 bits) as 16 base32 characters. */
function encodeRandom(bytes: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ULID_ALPHABET[(acc >> bits) & 31]!;
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

/** Adds one to an 80-bit big-endian number in place; returns false on overflow. */
function increment(bytes: Uint8Array): boolean {
  for (let i = bytes.length - 1; i >= 0; i--) {
    if (bytes[i]! < 255) {
      bytes[i]! += 1;
      return true;
    }
    bytes[i] = 0;
  }
  return false;
}

const defaultRandom: RandomSource = (bytes) => {
  crypto.getRandomValues(bytes);
};

/**
 * Returns a ULID generator that is strictly monotonic: every id sorts after the previous one,
 * even when minted in the same millisecond or when the clock goes backwards (the last time is
 * kept and the random part incremented; on overflow the time advances by 1 ms).
 */
export function createUlidFactory(options: UlidFactoryOptions = {}): () => string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom;
  let lastTime = -1;
  const rand = new Uint8Array(10);
  return () => {
    let t = Math.floor(now());
    if (!Number.isFinite(t) || t < 0 || t > MAX_TIME) throw new Error(`clock out of ULID range: ${t}`);
    if (t > lastTime) {
      random(rand);
      lastTime = t;
    } else if (!increment(rand)) {
      lastTime += 1;
      if (lastTime > MAX_TIME) throw new Error("ULID time overflow");
      random(rand);
    }
    t = lastTime;
    return encodeTime(t) + encodeRandom(rand);
  };
}
