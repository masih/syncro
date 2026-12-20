import * as Y from 'yjs';
import type {
  ActionItem,
  Column,
  Comment,
  MoodRating,
  RetroPhase,
  RetroSettings,
  RetroSummary,
  TimerState,
} from '../shared/types';
import {
  applyRoomAction,
  isFacilitatorOnlyAction,
  type Actor,
  type InternalCard,
  type InternalGroup,
  type InternalVote,
  type RetroRoom,
  type RoomAction,
  type VoteCommitEntry,
} from './roomEngine';
import { base64UrlToBytes, bytesToBase64Url } from './pqCrypto';

/**
 * Global CRDT feature flag:
 * - Enabled by default
 * - Can be disabled at build time with VITE_ENABLE_CRDT=false
 * - Can be overridden per-page via ?crdt=0 / ?crdt=false (or ?crdt=1 / ?crdt=true)
 */
export function getDefaultCrdtFlag(): boolean {
  try {
    const search = new URLSearchParams(window.location.search);
    const q = search.get('crdt');
    if (q === '0' || q === 'false') return false;
    if (q === '1' || q === 'true') return true;
  } catch {
    // ignore
  }
  const envVal = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_ENABLE_CRDT;
  if (envVal === 'false' || envVal === '0') return false;
  return true;
}

export interface FacilitatorControlState {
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
}

export interface SignedControlRecord {
  seq: number;
  action: RoomAction;
  publicKeyB64: string;
  signatureB64: string;
}

/**
 * Hardened Yjs-backed CRDT room store.
 * - Peer-writable collections (cards, groups, votes, comments, actions, moods) live in Y.Doc.
 * - Facilitator-controlled authority state (phase, status, settings, focus, timer, summary) is
 *   isolated outside Y.Doc and can ONLY be initialized/mutated by ML-DSA-65-verified commands,
 *   preventing any peer from forging phase/reveal/close transitions via raw Yjs updates.
 */
export class CrdtRoomStore {
  readonly doc: Y.Doc;
  private facState: FacilitatorControlState | null = null;
  private facSeq = -1;
  private readonly cards: Y.Map<InternalCard>;
  private readonly groups: Y.Map<InternalGroup>;
  private readonly votes: Y.Map<InternalVote>;
  private readonly voteCommits: Y.Map<VoteCommitEntry>;
  private readonly comments: Y.Map<Comment>;
  private readonly actions: Y.Map<ActionItem>;
  private readonly moods: Y.Map<MoodRating>;

  constructor() {
    this.doc = new Y.Doc();
    this.cards = this.doc.getMap<InternalCard>('cards');
    this.groups = this.doc.getMap<InternalGroup>('groups');
    this.votes = this.doc.getMap<InternalVote>('votes');
    this.voteCommits = this.doc.getMap<VoteCommitEntry>('voteCommits');
    this.comments = this.doc.getMap<Comment>('comments');
    this.actions = this.doc.getMap<ActionItem>('actions');
    this.moods = this.doc.getMap<MoodRating>('moods');
  }

  hasMeta(): boolean {
    return this.facState !== null;
  }

  getFacilitatorState(): FacilitatorControlState | null {
    return this.facState ? structuredClone(this.facState) : null;
  }

  getFacSeq(): number {
    return this.facSeq;
  }

  /**
   * Set Facilitator-controlled state ONLY from an ML-DSA-65-verified snapshot or local Host init.
   * Enforces strict sequence monotonicity and terminal `closed` / reveal immutability so stale
   * or out-of-order peer snapshots can never revert phase, reveal state, or closed status.
   */
  setVerifiedFacilitatorState(state: FacilitatorControlState, seq: number): boolean {
    if (this.facState !== null && seq <= this.facSeq) {
      return false;
    }
    if (this.facState?.status === 'closed' && state.status !== 'closed') {
      return false;
    }
    const next = structuredClone(state);
    if (this.facState?.settings.cardsRevealed) next.settings.cardsRevealed = true;
    if (this.facState?.settings.votesRevealed) next.settings.votesRevealed = true;
    this.facState = next;
    this.facSeq = seq;
    return true;
  }

  initFromRoom(room: RetroRoom, initialSeq = Date.now()): void {
    this.facSeq = initialSeq;
    this.facState = {
      id: room.id,
      title: room.title,
      date: room.date,
      templateName: room.templateName,
      phase: room.phase,
      status: room.status,
      settings: structuredClone(room.settings),
      focusedItemId: room.focusedItemId,
      focusedItemType: room.focusedItemType,
      timer: structuredClone(room.timer),
      summary: structuredClone(room.summary),
      columns: structuredClone(room.columns),
    };

    this.doc.transact(() => {
      for (const c of room.cards) this.cards.set(c.id, c);
      for (const g of room.groups) this.groups.set(g.id, g);
      for (const v of room.votes) this.votes.set(v.id, v);
      for (const [cid, vc] of Object.entries(room.voteCommits || {})) {
        this.voteCommits.set(cid, vc);
      }
      for (const cm of room.comments) this.comments.set(cm.id, cm);
      for (const a of room.actionItems) this.actions.set(a.id, a);
      for (const m of room.moodRatings) this.moods.set(m.clientId, m);
    }, 'init');
  }

  toRetroRoom(): RetroRoom | null {
    if (!this.facState) return null;

    const cardsList: InternalCard[] = [];
    this.cards.forEach((v) => {
      if (v) cardsList.push(structuredClone(v));
    });
    cardsList.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

    const groupsList: InternalGroup[] = [];
    this.groups.forEach((v) => {
      if (v) groupsList.push(structuredClone(v));
    });
    groupsList.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

    const votesList: InternalVote[] = [];
    this.votes.forEach((v) => {
      if (v) votesList.push(structuredClone(v));
    });

    const voteCommitsObj: Record<string, VoteCommitEntry> = {};
    this.voteCommits.forEach((v, k) => {
      if (v) voteCommitsObj[k] = structuredClone(v);
    });

    const commentsList: Comment[] = [];
    this.comments.forEach((v) => {
      if (v) commentsList.push(structuredClone(v));
    });
    commentsList.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

    const actionsList: ActionItem[] = [];
    this.actions.forEach((v) => {
      if (v) actionsList.push(structuredClone(v));
    });

    const moodsList: MoodRating[] = [];
    this.moods.forEach((v) => {
      if (v) moodsList.push(structuredClone(v));
    });

    return {
      ...structuredClone(this.facState),
      groups: groupsList,
      cards: cardsList,
      votes: votesList,
      voteCommits: voteCommitsObj,
      comments: commentsList,
      actionItems: actionsList,
      moodRatings: moodsList,
    };
  }

  /**
   * Apply a RoomAction to the store and return any incremental Yjs binary update (base64url).
   * Facilitator-only actions update the isolated `facState` (caller must verify ML-DSA-65 first).
   */
  applyAction(actor: Actor, action: RoomAction, participantCount: number): string | null {
    const before = this.toRetroRoom();
    if (!before || !this.facState) return null;
    if (isFacilitatorOnlyAction(action) && actor.role !== 'facilitator') return null;

    const next = structuredClone(before);
    const changed = applyRoomAction(next, actor, action, participantCount);
    if (!changed) return null;

    if (actor.role === 'facilitator') {
      this.facState = {
        ...this.facState,
        title: next.title,
        templateName: next.templateName,
        columns: structuredClone(next.columns),
        phase: next.phase,
        status: next.status,
        settings: structuredClone(next.settings),
        focusedItemId: next.focusedItemId,
        focusedItemType: next.focusedItemType,
        timer: structuredClone(next.timer),
        summary: structuredClone(next.summary),
      };
    }

    let capturedUpdate: Uint8Array | null = null;
    const onUpdate = (u: Uint8Array) => {
      capturedUpdate = capturedUpdate ? Y.mergeUpdates([capturedUpdate, u]) : u;
    };
    this.doc.on('update', onUpdate);
    try {
      this.doc.transact(() => {
        syncYMap(this.cards, before.cards, next.cards, (c) => c.id);
        syncYMap(this.groups, before.groups, next.groups, (g) => g.id);
        syncYMap(this.votes, before.votes, next.votes, (v) => v.id);
        syncYMap(this.comments, before.comments, next.comments, (c) => c.id);
        syncYMap(this.actions, before.actionItems, next.actionItems, (a) => a.id);
        syncYMap(this.moods, before.moodRatings, next.moodRatings, (m) => m.clientId);

        const prevVc = before.voteCommits || {};
        const nextVc = next.voteCommits || {};
        for (const k of Object.keys(prevVc)) {
          if (!(k in nextVc)) this.voteCommits.delete(k);
        }
        for (const [k, v] of Object.entries(nextVc)) {
          if (JSON.stringify(prevVc[k]) !== JSON.stringify(v)) {
            this.voteCommits.set(k, v);
          }
        }
      }, 'local');
    } finally {
      this.doc.off('update', onUpdate);
    }

    return capturedUpdate ? bytesToBase64Url(capturedUpdate) : null;
  }

  applyRemoteUpdate(updateB64: string): boolean {
    try {
      const bytes = base64UrlToBytes(updateB64);
      Y.applyUpdate(this.doc, bytes, 'remote');
      return true;
    } catch {
      return false;
    }
  }

  encodeFullState(): string {
    return bytesToBase64Url(Y.encodeStateAsUpdate(this.doc));
  }

  encodeStateVector(): string {
    return bytesToBase64Url(Y.encodeStateVector(this.doc));
  }

  encodeDiffFrom(remoteStateVectorB64: string): string {
    const sv = base64UrlToBytes(remoteStateVectorB64);
    return bytesToBase64Url(Y.encodeStateAsUpdate(this.doc, sv));
  }

  destroy(): void {
    this.doc.destroy();
  }
}

function syncYMap<T>(
  ymap: Y.Map<T>,
  before: T[],
  after: T[],
  keyFn: (item: T) => string
): void {
  const beforeMap = new Map(before.map((item) => [keyFn(item), item]));
  const afterMap = new Map(after.map((item) => [keyFn(item), item]));

  for (const key of beforeMap.keys()) {
    if (!afterMap.has(key)) {
      ymap.delete(key);
    }
  }
  for (const [key, item] of afterMap.entries()) {
    const prev = beforeMap.get(key);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) {
      ymap.set(key, item);
    }
  }
}
