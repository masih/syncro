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
