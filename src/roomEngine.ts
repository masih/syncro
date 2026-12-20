import {
  BUILTIN_TEMPLATES,
  type ActionItem,
  type Card,
  type CardGroup,
  type Column,
  type Comment,
  type MoodRating,
  type ParticipantStat,
  type PresenceUser,
  type RetroBoardState,
  type RetroPhase,
  type RetroSettings,
  type RetroSummary,
  type TemplateColumn,
  type TimerState,
} from '../shared/types';

export interface SealedBlob {
  ciphertext: string;
  commitment: string;
}

export interface InternalCard {
  id: string;
  columnId: string;
  groupId: string | null;
  authorId: string;
  authorName: string;
  authorColor: string;
  text: string;
  sealed?: SealedBlob | null;
  reactions: Record<string, string[]>;
  createdAt: string;
}

export interface VoteCommitEntry {
  commitment: string;
  count: number;
}

export interface InternalGroup {
  id: string;
  columnId: string;
  title: string;
  createdAt: string;
}

export interface InternalVote {
  id: string;
  clientId: string;
  targetType: 'card' | 'group';
  targetId: string;
}

export interface RetroRoom {
  id: string;
  title: string;
  date: string;
  templateName: string;
  phase: RetroPhase;
  status: 'active' | 'closed';
  settings: RetroSettings;
  focusedItemId: string | null;
  focusedItemType: 'card' | 'group' | null;
  timer: TimerState;
  summary: RetroSummary | null;
  columns: Column[];
  groups: InternalGroup[];
  cards: InternalCard[];
  votes: InternalVote[];
  voteCommits?: Record<string, VoteCommitEntry>;
  comments: Comment[];
  actionItems: ActionItem[];
  moodRatings: MoodRating[];
}

export type RoomAction =
  | { type: 'set_phase'; phase: RetroPhase }
  | { type: 'rename_room'; title: string }
  | { type: 'rename_column'; columnId: string; name: string; prompt?: string }
  | { type: 'update_settings'; patch: Partial<RetroSettings> }
  | { type: 'set_focus'; itemId: string | null; itemType: 'card' | 'group' | null }
  | { type: 'timer'; action: 'start' | 'pause' | 'reset'; durationSec?: number }
  | { type: 'set_mood'; rating: number; note?: string }
  | { type: 'add_card'; cardId?: string; columnId: string; text: string; sealed?: SealedBlob }
  | {
      type: 'update_card';
      cardId: string;
      text?: string;
      sealed?: SealedBlob;
      columnId?: string;
      groupId?: string | null;
    }
  | { type: 'reveal_card'; cardId: string; text: string; commitment: string }
  | { type: 'delete_card'; cardId: string }
  | { type: 'react_card'; cardId: string; emoji: string }
  | { type: 'create_group'; groupId?: string; columnId: string; title: string; cardIds: string[] }
  | { type: 'rename_group'; groupId: string; title: string }
  | { type: 'delete_group'; groupId: string }
  | { type: 'merge_group'; groupId: string }
  | { type: 'vote'; targetType: 'card' | 'group'; targetId: string; delta: number }
  | { type: 'commit_votes'; commitment: string; count: number }
  | { type: 'reveal_votes'; votes: { targetType: 'card' | 'group'; targetId: string }[] }
  | { type: 'add_comment'; commentId?: string; targetType: 'card' | 'group'; targetId: string; text: string }
  | { type: 'delete_comment'; commentId: string }
  | { type: 'add_action'; actionId?: string; title: string; ownerName?: string | null; sourceCardId?: string | null }
  | { type: 'update_action'; actionId: string; title: string; ownerName?: string | null }
  | { type: 'delete_action'; actionId: string };

export function isFacilitatorOnlyAction(action: RoomAction): boolean {
  return (
    action.type === 'set_phase' ||
    action.type === 'rename_room' ||
    action.type === 'rename_column' ||
    action.type === 'update_settings' ||
    action.type === 'set_focus' ||
    action.type === 'timer' ||
    action.type === 'merge_group'
  );
}

export interface Actor {
  clientId: string;
  name: string;
  avatarColor: string;
  role: 'facilitator' | 'participant';
}

const AVATAR_COLORS = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#e11d48',
  '#7c3aed',
  '#0891b2',
  '#4f46e5',
  '#db2777',
];

const MOOD_EMOJIS: Record<number, string> = {
  1: '😫',
  2: '😕',
  3: '😐',
  4: '🙂',
  5: '🤩',
};

function randomSlug(len = 10): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export function newId(prefix = ''): string {
  return `${prefix}${randomSlug(10)}`;
}

export function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function createRoom(params: {
  title: string;
  date?: string;
  templateId?: string;
  customColumns?: TemplateColumn[];
  anonymous?: boolean;
  votesPerUser?: number;
  includeCheckin?: boolean;
  crdtEnabled?: boolean;
}): RetroRoom {
  const tpl =
    BUILTIN_TEMPLATES.find((t) => t.id === params.templateId) ?? BUILTIN_TEMPLATES[0];
  const includeCheckin = params.includeCheckin !== false;
  const id = `syncro-${randomSlug(10)}`;
  const colsSource =
    params.customColumns && params.customColumns.length > 0 ? params.customColumns : tpl.columns;
  const templateName =
    params.customColumns && params.customColumns.length > 0
      ? colsSource.map((c) => c.name.trim()).filter(Boolean).join(' / ') || tpl.name
      : tpl.name;

  return {
    id,
    title: params.title.trim(),
    date: params.date || new Date().toISOString().slice(0, 10),
    templateName,
    phase: includeCheckin ? 'checkin' : 'write',
    status: 'active',
    settings: {
      anonymous: Boolean(params.anonymous),
      votesPerUser: Math.max(1, Math.min(10, Number(params.votesPerUser) || 3)),
      includeCheckin,
      cardsRevealed: false,
      votesRevealed: false,
      crdtEnabled: params.crdtEnabled !== false,
    },
    focusedItemId: null,
    focusedItemType: null,
    timer: {
      durationSec: 300,
      remainingSec: 300,
      running: false,
      endAt: null,
    },
    summary: null,
    columns: colsSource.map((c) => ({
      id: newId('col_'),
      name: c.name.trim() || 'Column',
      color: c.color,
      prompt: c.prompt.trim(),
    })),
    groups: [],
    cards: [],
    votes: [],
    voteCommits: {},
    comments: [],
    actionItems: [],
    moodRatings: [],
  };
}

export function generateSummary(room: RetroRoom, participantCount: number): RetroSummary {
  const colMap = new Map(room.columns.map((c) => [c.id, c.name]));
  const voteTotals = new Map<string, number>();
  for (const v of room.votes) {
    const key = `${v.targetType}:${v.targetId}`;
    voteTotals.set(key, (voteTotals.get(key) ?? 0) + 1);
  }

  const participants = new Set<string>();
  for (const c of room.cards) participants.add(c.authorId);
  for (const v of room.votes) participants.add(v.clientId);
  for (const m of room.moodRatings) participants.add(m.clientId);

  const themes: RetroSummary['topThemes'] = [];
  for (const g of room.groups) {
    const gCards = room.cards.filter((c) => c.groupId === g.id).map((c) => c.text);
    const notes = room.comments
      .filter((cm) => cm.targetType === 'group' && cm.targetId === g.id)
      .map((cm) => ({ authorName: cm.authorName, text: cm.text }));
    themes.push({
      id: g.id,
      type: 'group',
      title: g.title,
      columnName: colMap.get(g.columnId) ?? '',
      votes: voteTotals.get(`group:${g.id}`) ?? 0,
      cards: gCards,
      notes,
    });
  }

  for (const c of room.cards.filter((card) => !card.groupId)) {
    const notes = room.comments
      .filter((cm) => cm.targetType === 'card' && cm.targetId === c.id)
      .map((cm) => ({ authorName: cm.authorName, text: cm.text }));
    themes.push({
      id: c.id,
      type: 'card',
      title: c.text,
      columnName: colMap.get(c.columnId) ?? '',
      votes: voteTotals.get(`card:${c.id}`) ?? 0,
      cards: [c.text],
      notes,
    });
  }

  themes.sort((a, b) => b.votes - a.votes);

  const boardByColumn: RetroSummary['boardByColumn'] = room.columns.map((col) => {
    const colGroups = room.groups
      .filter((g) => g.columnId === col.id)
      .map((g) => ({
        title: g.title,
        cards: room.cards.filter((c) => c.groupId === g.id).map((c) => c.text),
      }));
    const ungrouped = room.cards
      .filter((c) => c.columnId === col.id && !c.groupId)
      .map((c) => c.text);
    return { columnName: col.name, groups: colGroups, ungrouped };
  });

  const avgMood =
    room.moodRatings.length > 0
      ? Number(
          (
            room.moodRatings.reduce((acc, m) => acc + m.rating, 0) / room.moodRatings.length
          ).toFixed(2)
        )
      : null;

  return {
    generatedAt: new Date().toISOString(),
    title: room.title,
    date: room.date,
    templateName: room.templateName,
    participantCount: Math.max(participants.size, participantCount),
    cardCount: room.cards.length,
    averageMood: avgMood,
    moodCount: room.moodRatings.length,
    moodNotes: room.moodRatings
      .filter((m) => m.note.trim().length > 0)
      .map((m) => ({ emoji: m.emoji, rating: m.rating, note: m.note })),
    topThemes: themes.slice(0, 12),
    boardByColumn,
    actionItems: room.actionItems.map((a) => ({
      id: a.id,
      title: a.title,
      ownerName: a.ownerName,
    })),
  };
}

export function buildBoardState(
  room: RetroRoom,
  viewerClientId: string,
  viewerRole: 'facilitator' | 'participant',
  presence: PresenceUser[],
  localPlaintexts?: Record<string, string>,
  localBlindVotes?: { targetType: 'card' | 'group'; targetId: string }[]
): RetroBoardState {
  const showAllCards = room.settings.cardsRevealed || room.phase !== 'write';
  const showVotes =
    room.settings.votesRevealed ||
    room.phase === 'discuss' ||
    room.phase === 'actions' ||
    room.phase === 'close';

  const voteTotals = new Map<string, number>();
  const myVotesMap = new Map<string, number>();
  let myVotesUsed = 0;

  for (const v of room.votes) {
    const key = `${v.targetType}:${v.targetId}`;
    voteTotals.set(key, (voteTotals.get(key) ?? 0) + 1);
    if (v.clientId === viewerClientId) {
      myVotesUsed += 1;
      myVotesMap.set(key, (myVotesMap.get(key) ?? 0) + 1);
    }
  }

  // During blind voting before reveal, overlay the viewer's own locally sealed votes
  if (!showVotes && localBlindVotes && localBlindVotes.length > 0 && myVotesUsed === 0) {
    for (const v of localBlindVotes) {
      const key = `${v.targetType}:${v.targetId}`;
      myVotesUsed += 1;
      myVotesMap.set(key, (myVotesMap.get(key) ?? 0) + 1);
    }
  }

  const cards: Card[] = room.cards.map((c) => {
    const isMine = c.authorId === viewerClientId;
    const isStillSealed = Boolean(c.sealed) && !c.text;
    const resolvedText =
      c.text || (isMine && localPlaintexts?.[c.id]) || (showAllCards && isStillSealed ? 'Unlocking sealed card...' : '');
    const hidden = (!showAllCards && !isMine) || (isStillSealed && !isMine);
    const key = `card:${c.id}`;
    return {
      id: c.id,
      columnId: c.columnId,
      groupId: c.groupId,
      text: hidden ? '' : resolvedText,
      hidden,
      isMine,
      authorName: room.settings.anonymous || hidden ? null : c.authorName,
      authorColor: room.settings.anonymous || hidden ? null : c.authorColor,
      reactions: hidden ? {} : c.reactions,
      voteCount: showVotes ? (voteTotals.get(key) ?? 0) : null,
      myVotes: myVotesMap.get(key) ?? 0,
      createdAt: c.createdAt,
    };
  });

  const groups: CardGroup[] = room.groups.map((g) => {
    const key = `group:${g.id}`;
    return {
      id: g.id,
      columnId: g.columnId,
      title: g.title,
      voteCount: showVotes ? (voteTotals.get(key) ?? 0) : null,
      myVotes: myVotesMap.get(key) ?? 0,
      createdAt: g.createdAt,
    };
  });

  let remainingSec = room.timer.remainingSec;
  if (room.timer.running && room.timer.endAt) {
    remainingSec = Math.max(0, Math.ceil((room.timer.endAt - Date.now()) / 1000));
  }

  // Per-participant participation stats (safe during blind Write & Vote: uses only counts, never content/targets)
  const moodSet = new Set(room.moodRatings.map((m) => m.clientId));
  const cardCounts = new Map<string, number>();
  for (const c of room.cards) {
    cardCounts.set(c.authorId, (cardCounts.get(c.authorId) ?? 0) + 1);
  }
  const revealedVoteCounts = new Map<string, number>();
  for (const v of room.votes) {
    revealedVoteCounts.set(v.clientId, (revealedVoteCounts.get(v.clientId) ?? 0) + 1);
  }
  const maxVotes = room.settings.votesPerUser;
  const participantStats: ParticipantStat[] = presence.map((p) => {
    let used = revealedVoteCounts.get(p.clientId) ?? 0;
    if (!showVotes) {
      const committed = room.voteCommits?.[p.clientId]?.count ?? 0;
      if (committed > used) used = committed;
      if (p.clientId === viewerClientId && localBlindVotes && localBlindVotes.length > used) {
        used = localBlindVotes.length;
      }
    }
    const clampedUsed = Math.min(maxVotes, used);
    return {
      clientId: p.clientId,
      name: p.name,
      avatarColor: p.avatarColor,
      role: p.role,
      checkedIn: moodSet.has(p.clientId),
      cardsCount: room.settings.anonymous ? 0 : (cardCounts.get(p.clientId) ?? 0),
      votesUsed: clampedUsed,
      votesLeft: Math.max(0, maxVotes - clampedUsed),
      isWriting: p.isWriting,
    };
  });

  return {
    id: room.id,
    title: room.title,
    date: room.date,
    templateName: room.templateName,
    phase: room.phase,
    status: room.status,
    settings: { ...room.settings },
    focusedItemId: room.focusedItemId,
    focusedItemType: room.focusedItemType,
    timer: { ...room.timer, remainingSec },
    summary: room.summary,
    myRole: viewerRole,
    myVotesUsed,
    columns: room.columns,
    groups,
    cards,
    comments: room.comments,
    actionItems: room.actionItems,
    moodRatings: room.moodRatings,
    presence,
    participantStats,
  };
}

export function applyRoomAction(
  room: RetroRoom,
  actor: Actor,
  action: RoomAction,
  participantCount: number
): boolean {
  const isFac = actor.role === 'facilitator';

  switch (action.type) {
    case 'set_phase': {
      if (!isFac) return false;
      if (room.status === 'closed' && action.phase !== 'close') return false;
      room.phase = action.phase;
      if (action.phase !== 'checkin' && action.phase !== 'write') {
        room.settings.cardsRevealed = true;
      }
      if (action.phase === 'discuss' || action.phase === 'actions' || action.phase === 'close') {
        room.settings.votesRevealed = true;
      }
      if (action.phase === 'close') {
        room.status = 'closed';
        room.timer.running = false;
        room.timer.endAt = null;
        room.summary = generateSummary(room, participantCount);
      }
      return true;
    }

    case 'update_settings': {
      if (!isFac || room.status === 'closed') return false;
      if (typeof action.patch.cardsRevealed === 'boolean') {
        room.settings.cardsRevealed = action.patch.cardsRevealed;
      }
      if (typeof action.patch.votesRevealed === 'boolean') {
        room.settings.votesRevealed = action.patch.votesRevealed;
      }
      if (typeof action.patch.votesPerUser === 'number') {
        room.settings.votesPerUser = Math.max(1, Math.min(10, action.patch.votesPerUser));
      }
      return true;
    }

    case 'set_focus': {
      if (!isFac || room.status === 'closed') return false;
      room.focusedItemId = action.itemId;
      room.focusedItemType = action.itemType;
      return true;
    }

    case 'timer': {
      if (!isFac || room.status === 'closed') return false;
      if (action.action === 'start') {
        const secs = Math.max(
          5,
          action.durationSec ??
            (room.timer.remainingSec > 0 ? room.timer.remainingSec : room.timer.durationSec)
        );
        room.timer = {
          durationSec: action.durationSec ?? room.timer.durationSec,
          remainingSec: secs,
          running: true,
          endAt: Date.now() + secs * 1000,
        };
      } else if (action.action === 'pause') {
        const rem =
          room.timer.running && room.timer.endAt
            ? Math.max(0, Math.ceil((room.timer.endAt - Date.now()) / 1000))
            : room.timer.remainingSec;
        room.timer = { ...room.timer, remainingSec: rem, running: false, endAt: null };
      } else if (action.action === 'reset') {
        const dur = Math.max(10, action.durationSec ?? room.timer.durationSec);
        room.timer = { durationSec: dur, remainingSec: dur, running: false, endAt: null };
      }
      return true;
    }

    case 'set_mood': {
      if (room.status === 'closed') return false;
      const rating = Math.max(1, Math.min(5, Math.round(action.rating)));
      const next: MoodRating = {
        clientId: actor.clientId,
        userName: actor.name,
        rating,
        emoji: MOOD_EMOJIS[rating] || '😐',
        note: (action.note || '').trim().slice(0, 140),
      };
      const idx = room.moodRatings.findIndex((m) => m.clientId === actor.clientId);
      if (idx >= 0) room.moodRatings[idx] = next;
      else room.moodRatings.push(next);
      return true;
    }

    case 'add_card': {
      if (room.status === 'closed') return false;
      const hasSealed = Boolean(action.sealed?.ciphertext && action.sealed?.commitment);
      if (!hasSealed && !action.text.trim()) return false;
      const id = action.cardId || newId('card_');
      if (room.cards.some((c) => c.id === id)) return false;
      room.cards.push({
        id,
        columnId: action.columnId,
        groupId: null,
        authorId: actor.clientId,
        authorName: actor.name,
        authorColor: actor.avatarColor,
        text: hasSealed ? '' : action.text.trim(),
        sealed: hasSealed ? action.sealed : null,
        reactions: {},
        createdAt: new Date().toISOString(),
      });
      return true;
    }

    case 'update_card': {
      if (room.status === 'closed') return false;
      const card = room.cards.find((c) => c.id === action.cardId);
      if (!card) return false;
      if (action.sealed?.ciphertext && action.sealed?.commitment) {
        if (card.authorId !== actor.clientId && !isFac) return false;
        card.sealed = action.sealed;
        card.text = '';
      } else if (typeof action.text === 'string') {
        if (card.authorId !== actor.clientId && !isFac) return false;
        if (action.text.trim()) {
          card.text = action.text.trim();
          card.sealed = null;
        }
      }
      if (typeof action.columnId === 'string') card.columnId = action.columnId;
      if (action.groupId !== undefined) card.groupId = action.groupId;
      return true;
    }

    case 'reveal_card': {
      const card = room.cards.find((c) => c.id === action.cardId);
      if (!card || !card.sealed) return false;
      if (card.sealed.commitment !== action.commitment) return false;
      card.text = action.text.trim();
      card.sealed = null;
      return true;
    }

    case 'delete_card': {
      if (room.status === 'closed') return false;
      const idx = room.cards.findIndex((c) => c.id === action.cardId);
      if (idx < 0) return false;
      if (room.cards[idx].authorId !== actor.clientId && !isFac) return false;
      room.cards.splice(idx, 1);
      room.votes = room.votes.filter(
        (v) => !(v.targetType === 'card' && v.targetId === action.cardId)
      );
      return true;
    }

    case 'react_card': {
      if (room.status === 'closed' || !action.emoji) return false;
      const card = room.cards.find((c) => c.id === action.cardId);
      if (!card) return false;
      const list = card.reactions[action.emoji] || [];
      if (list.includes(actor.clientId)) {
        const next = list.filter((u) => u !== actor.clientId);
        if (next.length === 0) delete card.reactions[action.emoji];
        else card.reactions[action.emoji] = next;
      } else {
        card.reactions[action.emoji] = [...list, actor.clientId];
      }
      return true;
    }

    case 'create_group': {
      if (room.status === 'closed') return false;
      const groupId = action.groupId || newId('grp_');
      if (room.groups.some((g) => g.id === groupId)) return false;
      room.groups.push({
        id: groupId,
        columnId: action.columnId,
        title: action.title.trim() || 'Theme',
        createdAt: new Date().toISOString(),
      });
      for (const cid of action.cardIds) {
        const c = room.cards.find((card) => card.id === cid);
        if (c) {
          c.groupId = groupId;
          c.columnId = action.columnId;
        }
      }
      return true;
    }

    case 'rename_group': {
      if (room.status === 'closed' || !action.title.trim()) return false;
      const g = room.groups.find((gr) => gr.id === action.groupId);
      if (!g) return false;
      g.title = action.title.trim();
      return true;
    }

    case 'delete_group': {
      if (room.status === 'closed') return false;
      for (const c of room.cards) {
        if (c.groupId === action.groupId) c.groupId = null;
      }
      room.groups = room.groups.filter((g) => g.id !== action.groupId);
      room.votes = room.votes.filter(
        (v) => !(v.targetType === 'group' && v.targetId === action.groupId)
      );
      return true;
    }

    case 'merge_group': {
      if (!isFac || room.status === 'closed') return false;
      const group = room.groups.find((g) => g.id === action.groupId);
      if (!group) return false;
      const gCards = room.cards.filter((c) => c.groupId === group.id);
      if (gCards.length < 2) return false;
      const primary = gCards[0];
      primary.text = gCards.map((c) => c.text).join('\n• ');
      primary.groupId = null;
      const removeIds = new Set(gCards.slice(1).map((c) => c.id));
      room.cards = room.cards.filter((c) => !removeIds.has(c.id));
      room.groups = room.groups.filter((g) => g.id !== group.id);
      return true;
    }

    case 'vote': {
      if (room.status === 'closed') return false;
      if (action.delta > 0) {
        const used = room.votes.filter((v) => v.clientId === actor.clientId).length;
        if (used >= room.settings.votesPerUser) return false;
        room.votes.push({
          id: newId('vote_'),
          clientId: actor.clientId,
          targetType: action.targetType,
          targetId: action.targetId,
        });
        return true;
      }
      if (action.delta < 0) {
        const idx = room.votes.findIndex(
          (v) =>
            v.clientId === actor.clientId &&
            v.targetType === action.targetType &&
            v.targetId === action.targetId
        );
        if (idx < 0) return false;
        room.votes.splice(idx, 1);
        return true;
      }
      return false;
    }

    case 'commit_votes': {
      if (room.status === 'closed') return false;
      if (!room.voteCommits) room.voteCommits = {};
      room.voteCommits[actor.clientId] = {
        commitment: action.commitment,
        count: Math.max(0, Math.min(room.settings.votesPerUser, action.count)),
      };
      return true;
    }

    case 'reveal_votes': {
      const capped = action.votes.slice(0, room.settings.votesPerUser);
      room.votes = room.votes.filter((v) => v.clientId !== actor.clientId);
      for (let i = 0; i < capped.length; i++) {
        room.votes.push({
          id: `vote_${actor.clientId}_${i}`,
          clientId: actor.clientId,
          targetType: capped[i].targetType,
          targetId: capped[i].targetId,
        });
      }
      if (room.voteCommits) delete room.voteCommits[actor.clientId];
      return true;
    }

    case 'rename_room': {
      if (actor.role !== 'facilitator' || room.status === 'closed') return false;
      const nextTitle = action.title.trim();
      if (!nextTitle || nextTitle === room.title) return false;
      room.title = nextTitle;
      return true;
    }

    case 'rename_column': {
      if (actor.role !== 'facilitator' || room.status === 'closed') return false;
      const col = room.columns.find((c) => c.id === action.columnId);
      if (!col) return false;
      const nextName = action.name.trim();
      if (!nextName) return false;
      col.name = nextName;
      if (typeof action.prompt === 'string') col.prompt = action.prompt.trim();
      room.templateName = room.columns.map((c) => c.name).join(' / ');
      return true;
    }

    case 'add_comment': {
      if (room.status === 'closed' || !action.text.trim()) return false;
      const id = action.commentId || newId('cmt_');
      if (room.comments.some((c) => c.id === id)) return false;
      room.comments.push({
        id,
        targetType: action.targetType,
        targetId: action.targetId,
        authorName: actor.name,
        text: action.text.trim(),
        createdAt: new Date().toISOString(),
      });
      return true;
    }

    case 'delete_comment': {
      if (room.status === 'closed') return false;
      const before = room.comments.length;
      room.comments = room.comments.filter((c) => c.id !== action.commentId);
      return room.comments.length !== before;
    }

    case 'add_action': {
      if (room.status === 'closed' || !action.title.trim()) return false;
      const id = action.actionId || newId('act_');
      if (room.actionItems.some((a) => a.id === id)) return false;
      room.actionItems.push({
        id,
        title: action.title.trim(),
        ownerName: action.ownerName?.trim() || null,
        sourceCardId: action.sourceCardId || null,
      });
      return true;
    }

    case 'update_action': {
      if (room.status === 'closed') return false;
      const item = room.actionItems.find((a) => a.id === action.actionId);
      if (!item) return false;
      const nextTitle = action.title.trim();
      if (!nextTitle) return false;
      item.title = nextTitle;
      item.ownerName = action.ownerName?.trim() || null;
      return true;
    }

    case 'delete_action': {
      if (room.status === 'closed') return false;
      room.actionItems = room.actionItems.filter((a) => a.id !== action.actionId);
      return true;
    }
  }
}
