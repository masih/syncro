import {
  formatSummaryMarkdown,
  type RetroSummary,
  type SavedRetroOutcome,
} from '../shared/types';

const CLIENT_ID_KEY = 'syncro_tab_client_id';
const DISPLAY_NAME_KEY = 'syncro_display_name';
const SAVED_OUTCOMES_KEY = 'syncro_saved_outcomes_v1';
const HOSTED_ROOM_PREFIX = 'syncro_host_room:';

export function getClientId(): string {
  try {
    let id = sessionStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `c_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      sessionStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return `c_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function getStoredName(): string {
  try {
    return localStorage.getItem(DISPLAY_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredName(name: string) {
  try {
    localStorage.setItem(DISPLAY_NAME_KEY, name);
  } catch {
    // ignore
  }
}

export function getSavedOutcomes(): SavedRetroOutcome[] {
  try {
    const raw = localStorage.getItem(SAVED_OUTCOMES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRetroOutcome(roomId: string, summary: RetroSummary): SavedRetroOutcome {
  const outcome: SavedRetroOutcome = {
    id: roomId,
    title: summary.title,
    date: summary.date,
    templateName: summary.templateName,
    savedAt: new Date().toISOString(),
    summary,
    markdown: formatSummaryMarkdown(summary),
  };
  try {
    const existing = getSavedOutcomes().filter((x) => x.id !== roomId);
    const next = [outcome, ...existing].slice(0, 50);
    localStorage.setItem(SAVED_OUTCOMES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return outcome;
}

export function deleteSavedOutcome(id: string): SavedRetroOutcome[] {
  const next = getSavedOutcomes().filter((x) => x.id !== id);
  try {
    localStorage.setItem(SAVED_OUTCOMES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function downloadMarkdownFile(title: string, date: string, markdown: string) {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'retro';
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${date}-${slug}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

export function saveHostedRoomData(roomId: string, json: string) {
  try {
    sessionStorage.setItem(`${HOSTED_ROOM_PREFIX}${roomId}`, json);
  } catch {
    // ignore
  }
}

export function loadHostedRoomData(roomId: string): string | null {
  try {
    return sessionStorage.getItem(`${HOSTED_ROOM_PREFIX}${roomId}`);
  } catch {
    return null;
  }
}

export function isHostedRoom(roomId: string): boolean {
  return loadHostedRoomData(roomId) !== null;
}

const FAC_ID_PREFIX = 'syncro_fac_pq:';
const SEALED_CARDS_PREFIX = 'syncro_sealed_cards:';
const BLIND_VOTES_PREFIX = 'syncro_blind_votes:';
const CRDT_STATE_PREFIX = 'syncro_crdt_state:';

export interface StoredFacilitatorIdentity {
  publicKeyB64: string;
  secretKeyB64: string;
  fingerprint: string;
}

export function saveFacilitatorIdentity(roomId: string, id: StoredFacilitatorIdentity) {
  try {
    sessionStorage.setItem(`${FAC_ID_PREFIX}${roomId}`, JSON.stringify(id));
  } catch {
    // ignore
  }
}

export function loadFacilitatorIdentity(roomId: string): StoredFacilitatorIdentity | null {
  try {
    const raw = sessionStorage.getItem(`${FAC_ID_PREFIX}${roomId}`);
    return raw ? (JSON.parse(raw) as StoredFacilitatorIdentity) : null;
  } catch {
    return null;
  }
}

export interface SealedCardSecret {
  cardKeyB64: string;
  plainText: string;
  commitment: string;
}

export function loadSealedCardSecrets(roomId: string): Record<string, SealedCardSecret> {
  try {
    const raw = sessionStorage.getItem(`${SEALED_CARDS_PREFIX}${roomId}`);
    return raw ? (JSON.parse(raw) as Record<string, SealedCardSecret>) : {};
  } catch {
    return {};
  }
}

export function saveSealedCardSecrets(roomId: string, map: Record<string, SealedCardSecret>) {
  try {
    sessionStorage.setItem(`${SEALED_CARDS_PREFIX}${roomId}`, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export interface BlindVoteStash {
  votes: { targetType: 'card' | 'group'; targetId: string }[];
  saltB64: string;
  commitment: string;
  revealed: boolean;
}

export function loadBlindVoteStash(roomId: string): BlindVoteStash | null {
  try {
    const raw = sessionStorage.getItem(`${BLIND_VOTES_PREFIX}${roomId}`);
    return raw ? (JSON.parse(raw) as BlindVoteStash) : null;
  } catch {
    return null;
  }
}

export function saveBlindVoteStash(roomId: string, stash: BlindVoteStash | null) {
  try {
    if (!stash) sessionStorage.removeItem(`${BLIND_VOTES_PREFIX}${roomId}`);
    else sessionStorage.setItem(`${BLIND_VOTES_PREFIX}${roomId}`, JSON.stringify(stash));
  } catch {
    // ignore
  }
}

export function saveCrdtState(roomId: string, stateB64: string) {
  try {
    sessionStorage.setItem(`${CRDT_STATE_PREFIX}${roomId}`, stateB64);
  } catch {
    // ignore
  }
}

export function loadCrdtState(roomId: string): string | null {
  try {
    return sessionStorage.getItem(`${CRDT_STATE_PREFIX}${roomId}`);
  } catch {
    return null;
  }
}
