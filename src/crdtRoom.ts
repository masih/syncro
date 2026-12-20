import * as Y from 'yjs';
import type { ActionItem, Column, Comment, MoodRating, RetroPhase, RetroSettings, RetroSummary, TimerState } from '../shared/types';
import {
  applyRoomAction,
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

/**
 * Yjs-backed CRDT room store.
 * Every entity collection is stored in a keyed Y.Map so concurrent edits from multiple
 * participants merge deterministically without needing the Facilitator tab online.
 */
export class CrdtRoomStore {
  readonly doc: Y.Doc;
  private readonly meta: Y.Map<unknown>;
  private readonly cards: Y.Map<InternalCard>;
  private readonly groups: Y.Map<InternalGroup>;
  private readonly votes: Y.Map<InternalVote>;
  private readonly voteCommits: Y.Map<VoteCommitEntry>;
  private readonly comments: Y.Map<Comment>;
  private readonly actions: Y.Map<ActionItem>;
  private readonly moods: Y.Map<MoodRating>;

  constructor() {
    this.doc = new Y.Doc();
    this.meta = this.doc.getMap('meta');
    this.cards = this.doc.getMap<InternalCard>('cards');
    this.groups = this.doc.getMap<InternalGroup>('groups');
    this.votes = this.doc.getMap<InternalVote>('votes');
    this.voteCommits = this.doc.getMap<VoteCommitEntry>('voteCommits');
    this.comments = this.doc.getMap<Comment>('comments');
    this.actions = this.doc.getMap<ActionItem>('actions');
    this.moods = this.doc.getMap<MoodRating>('moods');
  }

  hasMeta(): boolean {
    return typeof this.meta.get('id') === 'string';
  }

  initFromRoom(room: RetroRoom): void {
    this.doc.transact(() => {
      this.meta.set('id', room.id);
      this.meta.set('title', room.title);
      this.meta.set('date', room.date);
      this.meta.set('templateName', room.templateName);
      this.meta.set('phase', room.phase);
      this.meta.set('status', room.status);
      this.meta.set('settings', room.settings);
      this.meta.set('focusedItemId', room.focusedItemId);
      this.meta.set('focusedItemType', room.focusedItemType);
      this.meta.set('timer', room.timer);
      this.meta.set('summary', room.summary);
      this.meta.set('columns', room.columns);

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
    const id = this.meta.get('id');
    if (typeof id !== 'string') return null;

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
      id,
      title: String(this.meta.get('title') || ''),
      date: String(this.meta.get('date') || ''),
      templateName: String(this.meta.get('templateName') || ''),
      phase: (this.meta.get('phase') as RetroPhase) || 'write',
      status: (this.meta.get('status') as 'active' | 'closed') || 'active',
      settings: structuredClone(this.meta.get('settings') as RetroSettings),
      focusedItemId: (this.meta.get('focusedItemId') as string | null) ?? null,
      focusedItemType: (this.meta.get('focusedItemType') as 'card' | 'group' | null) ?? null,
      timer: structuredClone(this.meta.get('timer') as TimerState),
      summary: structuredClone((this.meta.get('summary') as RetroSummary | null) ?? null),
      columns: structuredClone((this.meta.get('columns') as Column[]) || []),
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
   * Apply a RoomAction to the CRDT doc and return the incremental Yjs binary update (base64url)
   * if any state changed.
   */
  applyAction(actor: Actor, action: RoomAction, participantCount: number): string | null {
    const before = this.toRetroRoom();
    if (!before) return null;
    const next = structuredClone(before);
    const changed = applyRoomAction(next, actor, action, participantCount);
    if (!changed) return null;

    let capturedUpdate: Uint8Array | null = null;
    const onUpdate = (u: Uint8Array) => {
      capturedUpdate = capturedUpdate ? Y.mergeUpdates([capturedUpdate, u]) : u;
    };
    this.doc.on('update', onUpdate);
    try {
      this.doc.transact(() => {
        if (next.phase !== before.phase) this.meta.set('phase', next.phase);
        if (next.status !== before.status) this.meta.set('status', next.status);
        if (JSON.stringify(next.settings) !== JSON.stringify(before.settings)) {
          this.meta.set('settings', next.settings);
        }
        if (next.focusedItemId !== before.focusedItemId) {
          this.meta.set('focusedItemId', next.focusedItemId);
        }
        if (next.focusedItemType !== before.focusedItemType) {
          this.meta.set('focusedItemType', next.focusedItemType);
        }
        if (JSON.stringify(next.timer) !== JSON.stringify(before.timer)) {
          this.meta.set('timer', next.timer);
        }
        if (JSON.stringify(next.summary) !== JSON.stringify(before.summary)) {
          this.meta.set('summary', next.summary);
        }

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
