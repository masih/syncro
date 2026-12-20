import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateRoomKey(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64Url(raw);
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return new Uint8Array(digest);
}

async function hkdfAes256Key(
  ikm: Uint8Array,
  saltStr: string,
  infoStr: string
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    ikm as unknown as BufferSource,
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );
  const enc = new TextEncoder();
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode(saltStr),
      info: enc.encode(infoStr),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Derive the room-level AES-256-GCM transport key from the 256-bit room secret. */
export async function deriveRoomTransportKey(roomKeyB64: string, roomId: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(roomKeyB64);
  return hkdfAes256Key(raw, `syncro-v2:${roomId}`, 'room-transport-aes256gcm');
}

/** Derive an opaque relay routing tag so public relays never observe the plaintext roomId. */
export async function deriveOpaqueRelayTag(roomKeyB64: string, roomId: string): Promise<string> {
  const enc = new TextEncoder();
  const roomKeyBytes = base64UrlToBytes(roomKeyB64);
  const idBytes = enc.encode(`syncro-relay-tag-v2:${roomId}`);
  const combined = new Uint8Array(roomKeyBytes.length + idBytes.length);
  combined.set(roomKeyBytes, 0);
  combined.set(idBytes, roomKeyBytes.length);
  const hash = await sha256Bytes(combined);
  return `sq_${bytesToBase64Url(hash.slice(0, 16))}`;
}

/** Derive a forward-secret AES-256-GCM session key combining the room secret + ML-KEM-768 shared secret. */
export async function derivePqSessionKey(
  roomKeyB64: string,
  mlkemSharedSecret: Uint8Array,
  roomId: string,
  peerClientId: string
): Promise<CryptoKey> {
  const roomKeyBytes = base64UrlToBytes(roomKeyB64);
  const ikm = new Uint8Array(roomKeyBytes.length + mlkemSharedSecret.length);
  ikm.set(roomKeyBytes, 0);
  ikm.set(mlkemSharedSecret, roomKeyBytes.length);
  return hkdfAes256Key(ikm, `syncro-pq-v2:${roomId}`, `mlkem768-session:${peerClientId}`);
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return bytesToBase64Url(combined);
}

export async function decryptJson<T>(key: CryptoKey, ciphertextB64: string): Promise<T | null> {
  try {
    const combined = base64UrlToBytes(ciphertextB64);
    if (combined.length < 13) return null;
    const iv = combined.slice(0, 12);
    const data = combined.slice(12);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null;
  }
}

// --- ML-KEM-768 (NIST FIPS 203) Post-Quantum Key Encapsulation ---

export interface KemKeypair {
  publicKeyB64: string;
  secretKey: Uint8Array;
}

export function generateKemKeypair(): KemKeypair {
  const { publicKey, secretKey } = ml_kem768.keygen();
  return { publicKeyB64: bytesToBase64Url(publicKey), secretKey };
}

export function kemEncapsulate(publicKeyB64: string): {
  cipherTextB64: string;
  sharedSecret: Uint8Array;
} {
  const pk = base64UrlToBytes(publicKeyB64);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(pk);
  return { cipherTextB64: bytesToBase64Url(cipherText), sharedSecret };
}

export function kemDecapsulate(cipherTextB64: string, secretKey: Uint8Array): Uint8Array {
  const ct = base64UrlToBytes(cipherTextB64);
  return ml_kem768.decapsulate(ct, secretKey);
}

// --- ML-DSA-65 (NIST FIPS 204) Post-Quantum Facilitator Authority Signatures ---

export interface FacilitatorIdentity {
  publicKeyB64: string;
  secretKeyB64: string;
  fingerprint: string;
}

export async function generateFacilitatorIdentity(): Promise<FacilitatorIdentity> {
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const fpHash = await sha256Bytes(publicKey);
  return {
    publicKeyB64: bytesToBase64Url(publicKey),
    secretKeyB64: bytesToBase64Url(secretKey),
    fingerprint: bytesToBase64Url(fpHash.slice(0, 12)),
  };
}

export async function verifyPubKeyFingerprint(
  publicKeyB64: string,
  expectedFingerprint: string
): Promise<boolean> {
  if (!expectedFingerprint) return true;
  try {
    const pk = base64UrlToBytes(publicKeyB64);
    const fpHash = await sha256Bytes(pk);
    const actual = fpHash.slice(0, 12);
    const expected = base64UrlToBytes(expectedFingerprint);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function signFacilitatorCommand(secretKeyB64: string, payload: unknown): string {
  const sk = base64UrlToBytes(secretKeyB64);
  const msg = new TextEncoder().encode(JSON.stringify(payload));
  const sig = ml_dsa65.sign(msg, sk);
  return bytesToBase64Url(sig);
}

export function verifyFacilitatorCommand(
  publicKeyB64: string,
  payload: unknown,
  signatureB64: string
): boolean {
  try {
    const pk = base64UrlToBytes(publicKeyB64);
    const sig = base64UrlToBytes(signatureB64);
    const msg = new TextEncoder().encode(JSON.stringify(payload));
    return ml_dsa65.verify(sig, msg, pk);
  } catch {
    return false;
  }
}

// --- Commit-Reveal Cryptography (Blind Cards & Blind Votes) ---

export interface SealedCardResult {
  ciphertext: string;
  commitment: string;
  cardKeyB64: string;
}

/**
 * Seal a card's plaintext locally before Write reveal:
 * - Encrypts { text, salt } with a fresh 256-bit AES-GCM key held only by the author
 * - Produces a binding SHA-256 commitment over (salt || text) so the author cannot swap text on reveal
 */
export async function sealCardText(plainText: string): Promise<SealedCardResult> {
  const cardKeyRaw = new Uint8Array(32);
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(cardKeyRaw);
  crypto.getRandomValues(saltBytes);
  const saltB64 = bytesToBase64Url(saltBytes);

  const commitInput = new TextEncoder().encode(`syncro-card-commit-v1:${saltB64}:${plainText}`);
  const commitHash = await sha256Bytes(commitInput);
  const commitment = bytesToBase64Url(commitHash);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    cardKeyRaw as unknown as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const ciphertext = await encryptJson(aesKey, { text: plainText, salt: saltB64 });

  return {
    ciphertext,
    commitment,
    cardKeyB64: bytesToBase64Url(cardKeyRaw),
  };
}

/**
 * Decrypt and verify a sealed card using the author's released cardKey.
 * Returns the verified plaintext, or null if decryption or SHA-256 commitment check fails.
 */
export async function unsealCardText(
  ciphertext: string,
  expectedCommitment: string,
  cardKeyB64: string
): Promise<string | null> {
  try {
    const keyRaw = base64UrlToBytes(cardKeyB64);
    const aesKey = await crypto.subtle.importKey(
      'raw',
      keyRaw as unknown as BufferSource,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const payload = await decryptJson<{ text: string; salt: string }>(aesKey, ciphertext);
    if (!payload || typeof payload.text !== 'string' || typeof payload.salt !== 'string') {
      return null;
    }
    const commitInput = new TextEncoder().encode(
      `syncro-card-commit-v1:${payload.salt}:${payload.text}`
    );
    const actualHash = await sha256Bytes(commitInput);
    const expectedHash = base64UrlToBytes(expectedCommitment);
    if (!constantTimeEqual(actualHash, expectedHash)) return null;
    return payload.text;
  } catch {
    return null;
  }
}

export interface BlindVoteEntry {
  targetType: 'card' | 'group';
  targetId: string;
}

function canonicalVotesString(votes: BlindVoteEntry[]): string {
  const sorted = [...votes].sort((a, b) =>
    `${a.targetType}:${a.targetId}`.localeCompare(`${b.targetType}:${b.targetId}`)
  );
  return JSON.stringify(sorted);
}

/** Create a binding SHA-256 commitment over a participant's blind votes. */
export async function commitVotes(votes: BlindVoteEntry[]): Promise<{
  commitment: string;
  saltB64: string;
  count: number;
}> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const saltB64 = bytesToBase64Url(saltBytes);
  const input = new TextEncoder().encode(
    `syncro-vote-commit-v1:${saltB64}:${canonicalVotesString(votes)}`
  );
  const hash = await sha256Bytes(input);
  return {
    commitment: bytesToBase64Url(hash),
    saltB64,
    count: votes.length,
  };
}

/** Verify revealed blind votes against the previously committed SHA-256 hash. */
export async function verifyVotesCommitment(
  votes: BlindVoteEntry[],
  saltB64: string,
  expectedCommitment: string
): Promise<boolean> {
  try {
    const input = new TextEncoder().encode(
      `syncro-vote-commit-v1:${saltB64}:${canonicalVotesString(votes)}`
    );
    const actualHash = await sha256Bytes(input);
    const expectedHash = base64UrlToBytes(expectedCommitment);
    return constantTimeEqual(actualHash, expectedHash);
  } catch {
    return false;
  }
}
