import { useCallback, useEffect, useRef, useState } from 'react';
import { finalizeEvent, generateSecretKey, type Event as NostrEvent } from 'nostr-tools';
import type { PresenceUser, RetroBoardState } from '../shared/types';
import {
  applyRoomAction,
  buildBoardState,
  isFacilitatorOnlyAction,
  newId,
  pickColor,
  type RetroRoom,
  type RoomAction,
} from './roomEngine';
import {
  getClientId,
  loadBlindVoteStash,
  loadCrdtState,
  loadFacilitatorIdentity,
  loadHostedRoomData,
  loadSealedCardSecrets,
  saveBlindVoteStash,
  saveCrdtState,
  saveHostedRoomData,
  saveSealedCardSecrets,
  type BlindVoteStash,
  type SealedCardSecret,
} from './storage';
import {
  commitVotes,
  decryptJson,
  deriveGroupEpochKey,
  deriveOpaqueRelayTag,
  derivePqSessionKey,
  deriveRoomTransportKey,
  encryptJson,
  generateEphemeralGroupKey,
  generateKemKeypair,
  isValidRoomKey,
  kemDecapsulate,
  kemEncapsulate,
  sealCardText,
  signFacilitatorCommand,
  unsealCardText,
  verifyFacilitatorCommand,
  verifyPubKeyFingerprint,
  verifyVotesCommitment,
  type KemKeypair,
} from './pqCrypto';
import {
  CrdtRoomStore,
  getDefaultCrdtFlag,
  type FacilitatorControlState,
} from './crdtRoom';

export { generateRoomKey } from './pqCrypto';

const REPLAY_WINDOW_MS = 5 * 60_000;

interface AuthenticatedFrame {
  msgId: string;
  ts: number;
  env: WireEnvelope;
}

interface SignedFacSnapshot {
  state: FacilitatorControlState;
  seq: number;
  publicKeyB64: string;
  signatureB64: string;
}

type ClientToHostMessage =
  | { type: 'hello'; clientId: string; name: string }
  | { type: 'action'; action: RoomAction }
  | { type: 'writing'; isWriting: boolean }
  | { type: 'card_reveal_keys'; keys: { cardId: string; cardKeyB64: string }[] }
  | {
      type: 'vote_reveal_proof';
      votes: { targetType: 'card' | 'group'; targetId: string }[];
      saltB64: string;
    };

type HostToClientMessage = { type: 'board_state'; seq: number; board: RetroBoardState };

type WireEnvelope =
  | { dir: 'c2h'; from: string; payload: ClientToHostMessage }
  | { dir: 'h2c'; to: string; payload: HostToClientMessage }
  | {
      dir: 'kem_offer';
      from: string;
      kemPubKeyB64: string;
      publicKeyB64: string;
      signatureB64: string;
    }
  | { dir: 'kem_accept'; from: string; to: string; kemCipherTextB64: string }
  | { dir: 'group_key_grant'; to: string; epoch: number; groupKeyB64: string }
  | { dir: 'pq_box'; from: string; to: string; box: string }
  | { dir: 'pq_group_box'; from: string; epoch: number; box: string }
  | {
      dir: 'presence';
      from: string;
      name: string;
      avatarColor: string;
      role: 'facilitator' | 'participant';
      isWriting: boolean;
    }
  | { dir: 'crdt_sync_req'; from: string; stateVectorB64: string }
  | {
      dir: 'crdt_sync_res';
      from: string;
      to: string;
      updateB64: string;
      signedFacSnapshot: SignedFacSnapshot;
    }
  | { dir: 'crdt_update'; from: string; updateB64: string }
  | {
      dir: 'fac_control';
      from: string;
      seq: number;
      action: RoomAction;
      publicKeyB64: string;
      signatureB64: string;
    }
  | {
      dir: 'fac_state_sync';
      from: string;
      signedFacSnapshot: SignedFacSnapshot;
    }
  | { dir: 'broadcast_card_keys'; from: string; keys: { cardId: string; cardKeyB64: string }[] }
  | {
      dir: 'broadcast_vote_proof';
      from: string;
      votes: { targetType: 'card' | 'group'; targetId: string }[];
      saltB64: string;
    };

interface PeerEntry {
  clientId: string;
  name: string;
  avatarColor: string;
  role: 'facilitator' | 'participant';
  isWriting: boolean;
  lastSeen: number;
}

// Ephemeral Nostr event kind (NIP-16: forwarded in RAM, not stored on disk)
const EPHEMERAL_KIND = 25123;

// Public WSS relays on standard TLS port 443 (verified for ~16 KB PQ ephemeral kind 25123 roundtrips)
const RELAY_URLS = [
  'wss://nostr.bitcoiner.social',
  'wss://offchain.pub',
  'wss://relay.primal.net',
  'wss://relay.siamstr.com',
];

export interface UseP2PRoomOptions {
  crdtEnabled?: boolean;
  facilitatorFingerprint?: string;
}

export function useP2PRoom(
  roomId: string,
  roomKey: string,
  displayName: string,
  options?: UseP2PRoomOptions
) {
  const clientId = getClientId();
  const safeName = displayName.trim() || 'Anonymous';
  const myColor = pickColor(clientId);

  const isHost = loadHostedRoomData(roomId) !== null;
  const hostRoomInitial = isHost
    ? (() => {
        try {
          const raw = loadHostedRoomData(roomId);
          return raw ? (JSON.parse(raw) as RetroRoom) : null;
        } catch {
          return null;
        }
      })()
    : null;

  const crdtEnabled = isHost
    ? (hostRoomInitial?.settings.crdtEnabled ?? getDefaultCrdtFlag())
    : (options?.crdtEnabled ?? getDefaultCrdtFlag());

  const facFingerprint =
    options?.facilitatorFingerprint || loadFacilitatorIdentity(roomId)?.fingerprint || '';

  const [board, setBoard] = useState<RetroBoardState | null>(null);
  const [connected, setConnected] = useState(false);
  const [pqForwardSecret, setPqForwardSecret] = useState(false);
  const [statusText, setStatusText] = useState('Connecting over PQ-safe E2E WSS relays...');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Shared refs
  const roomRef = useRef<RetroRoom | null>(null);
  const crdtRef = useRef<CrdtRoomStore | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const myWritingRef = useRef(false);
  const myNameRef = useRef(safeName);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const socketsRef = useRef<Set<WebSocket>>(new Set());
  const roomTransportKeyRef = useRef<CryptoKey | null>(null);
  const relayTagRef = useRef<string>(roomId);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const gotBoardRef = useRef(false);

  // PQ ML-KEM-768 forward-secret session keys + ephemeral RAM-only PQ group epoch key
  const hostKemPairRef = useRef<KemKeypair | null>(null);
  const peerSessionKeysRef = useRef<Map<string, CryptoKey>>(new Map());
  const myHostSessionKeyRef = useRef<CryptoKey | null>(null);
  const kemHandshookWithRef = useRef<string | null>(null);
  const groupKeyRawRef = useRef<string | null>(null);
  const groupEpochRef = useRef<number>(1);
  const groupCryptoKeysRef = useRef<Map<number, CryptoKey>>(new Map());

  // PQ ML-DSA-65 Facilitator sequence counters + latest verified signed Facilitator state snapshot
  const facSeqOutRef = useRef(Date.now());
  const facSeqSeenRef = useRef(0);
  const lastBoardSeqRef = useRef(0);
  const signedFacSnapshotRef = useRef<SignedFacSnapshot | null>(null);
  const signedKemOfferCacheRef = useRef<{ kemPubKeyB64: string; sig: string } | null>(null);

  // Commit-reveal local secrets
  const sealedCardsRef = useRef<Record<string, SealedCardSecret>>(loadSealedCardSecrets(roomId));
  const blindVoteStashRef = useRef<BlindVoteStash | null>(loadBlindVoteStash(roomId));
  const lastRemoteBoardRef = useRef<RetroBoardState | null>(null);

  const getLocalPlaintexts = useCallback((): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [id, s] of Object.entries(sealedCardsRef.current)) {
      out[id] = s.plainText;
    }
    return out;
  }, []);

  const getPresenceList = useCallback((): PresenceUser[] => {
    const now = Date.now();
    const list: PresenceUser[] = [
      {
        clientId,
        name: myNameRef.current,
        avatarColor: myColor,
        role: isHost ? 'facilitator' : 'participant',
        isWriting: myWritingRef.current,
      },
    ];
    for (const [id, p] of peersRef.current.entries()) {
      if (id === clientId) continue;
      if (now - p.lastSeen > 90_000) {
        peersRef.current.delete(id);
        continue;
      }
      list.push({
        clientId: p.clientId,
        name: p.name,
        avatarColor: p.avatarColor,
        role: p.role,
        isWriting: p.isWriting,
      });
    }
    return list;
  }, [clientId, myColor, isHost]);

  const signCurrentFacSnapshot = useCallback(
    (state: FacilitatorControlState): SignedFacSnapshot | null => {
      const facId = loadFacilitatorIdentity(roomId);
      if (!facId) return null;
      const seq = facSeqOutRef.current;
      const sig = signFacilitatorCommand(facId.secretKeyB64, {
        type: 'fac_state',
        roomId,
        seq,
        state,
      });
      const snap: SignedFacSnapshot = {
        state: structuredClone(state),
        seq,
        publicKeyB64: facId.publicKeyB64,
        signatureB64: sig,
      };
      signedFacSnapshotRef.current = snap;
      return snap;
    },
    [roomId]
  );

  const applyLocalParticipantOverlay = useCallback(
    (incoming: RetroBoardState): RetroBoardState => {
      const showVotes =
        incoming.settings.votesRevealed ||
        incoming.phase === 'discuss' ||
        incoming.phase === 'actions' ||
        incoming.phase === 'close';
      const plaintexts = getLocalPlaintexts();
      const stash = blindVoteStashRef.current;

      const myVotesMap = new Map<string, number>();
      let myVotesUsed = incoming.myVotesUsed;
      if (!showVotes && stash && stash.votes.length > 0 && myVotesUsed === 0) {
        for (const v of stash.votes) {
          const k = `${v.targetType}:${v.targetId}`;
          myVotesMap.set(k, (myVotesMap.get(k) ?? 0) + 1);
        }
        myVotesUsed = stash.votes.length;
      }

      return {
        ...incoming,
        myVotesUsed,
        cards: incoming.cards.map((c) => {
          const localText = c.isMine && !c.text && plaintexts[c.id] ? plaintexts[c.id] : c.text;
          const localVotes = myVotesMap.get(`card:${c.id}`);
          return {
            ...c,
            text: localText,
            hidden: c.isMine && localText ? false : c.hidden,
            myVotes: localVotes !== undefined ? localVotes : c.myVotes,
          };
        }),
        groups: incoming.groups.map((g) => {
          const localVotes = myVotesMap.get(`group:${g.id}`);
          return localVotes !== undefined ? { ...g, myVotes: localVotes } : g;
        }),
      };
    },
    [getLocalPlaintexts]
  );

  const publishEnvelope = useCallback(
    async (env: WireEnvelope) => {
      let wireEnv: WireEnvelope = env;

      // 1. Direct peer<->host envelopes upgrade to ML-KEM-768 forward-secret PQ session box
      if (env.dir === 'c2h' && myHostSessionKeyRef.current) {
        const box = await encryptJson(
          myHostSessionKeyRef.current,
          env,
          `syncro-v3:${roomId}:pq_box:${clientId}:host`
        );
        wireEnv = { dir: 'pq_box', from: clientId, to: 'host', box };
      } else if (env.dir === 'h2c' || env.dir === 'group_key_grant') {
        const peerKey = peerSessionKeysRef.current.get(env.to);
        if (peerKey) {
          const box = await encryptJson(
            peerKey,
            env,
            `syncro-v3:${roomId}:pq_box:host:${env.to}`
          );
          wireEnv = { dir: 'pq_box', from: clientId, to: env.to, box };
        }
      } else if (
        env.dir === 'crdt_update' ||
        env.dir === 'crdt_sync_res' ||
        env.dir === 'fac_control' ||
        env.dir === 'fac_state_sync' ||
        env.dir === 'broadcast_card_keys' ||
        env.dir === 'broadcast_vote_proof' ||
        env.dir === 'presence'
      ) {
        // 2. Room broadcasts upgrade to ephemeral PQ group epoch key (distributed over ML-KEM-768)
        const epoch = groupEpochRef.current;
        const gKey = groupCryptoKeysRef.current.get(epoch);
        if (gKey) {
          const box = await encryptJson(gKey, env, `syncro-v3:${roomId}:group:${epoch}`);
          wireEnv = { dir: 'pq_group_box', from: clientId, epoch, box };
        }
      }

      const frameObj: AuthenticatedFrame = {
        msgId: newId('m_'),
        ts: Date.now(),
        env: wireEnv,
      };
      seenMsgIdsRef.current.add(frameObj.msgId);

      // Same-browser fast path
      try {
        bcRef.current?.postMessage(frameObj);
      } catch {
        // ignore
      }

      const key = roomTransportKeyRef.current;
      if (!key) return;
      const openSockets = Array.from(socketsRef.current).filter(
        (ws) => ws.readyState === WebSocket.OPEN
      );
      if (openSockets.length === 0) return;

      const content = await encryptJson(key, frameObj, `syncro-v3:${roomId}:bootstrap`);
      // Rotate throwaway Nostr secp256k1 key per event to prevent relay-level sender correlation
      const ephemeralNostrKey = generateSecretKey();
      const ev = finalizeEvent(
        {
          kind: EPHEMERAL_KIND,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ['t', relayTagRef.current],
            ['r', Math.random().toString(36).slice(2, 10)],
          ],
          content,
        },
        ephemeralNostrKey
      );
      seenEventIdsRef.current.add(ev.id);
      const frame = JSON.stringify(['EVENT', ev]);
      for (const ws of openSockets) {
        try {
          ws.send(frame);
        } catch {
          // ignore per-relay error
        }
      }
    },
    [roomId, clientId]
  );

  const renderCrdtBoard = useCallback(() => {
    const store = crdtRef.current;
    if (!store) return;
    const snap = store.toRetroRoom();
    if (!snap) return;
    gotBoardRef.current = true;
    saveCrdtState(roomId, store.encodeFullState());
    if (isHost) {
      saveHostedRoomData(roomId, JSON.stringify(snap));
      const facState = store.getFacilitatorState();
      if (
        facState &&
        (!signedFacSnapshotRef.current || signedFacSnapshotRef.current.seq !== facSeqOutRef.current)
      ) {
        signCurrentFacSnapshot(facState);
      }
    }
    const presence = getPresenceList();
    setBoard(
      buildBoardState(
        snap,
        clientId,
        isHost ? 'facilitator' : 'participant',
        presence,
        getLocalPlaintexts(),
        blindVoteStashRef.current?.votes
      )
    );
  }, [roomId, isHost, clientId, getPresenceList, getLocalPlaintexts, signCurrentFacSnapshot]);

  const broadcastFromHost = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    saveHostedRoomData(roomId, JSON.stringify(room));
    const presence = getPresenceList();
    setBoard(
      buildBoardState(
        room,
        clientId,
        'facilitator',
        presence,
        getLocalPlaintexts(),
        blindVoteStashRef.current?.votes
      )
    );

    facSeqOutRef.current = Math.max(facSeqOutRef.current + 1, Date.now());
    const seq = facSeqOutRef.current;

    for (const entry of peersRef.current.values()) {
      if (entry.clientId === clientId) continue;
      const msg: HostToClientMessage = {
        type: 'board_state',
        seq,
        board: buildBoardState(room, entry.clientId, 'participant', presence),
      };
      void publishEnvelope({ dir: 'h2c', to: entry.clientId, payload: msg });
    }
    if (room.status === 'closed') {
      const closedMsg: HostToClientMessage = {
        type: 'board_state',
        seq,
        board: buildBoardState(room, '*', 'participant', presence),
      };
      void publishEnvelope({ dir: 'h2c', to: '*', payload: closedMsg });
    }
  }, [roomId, clientId, getPresenceList, getLocalPlaintexts, publishEnvelope]);

  const sendSignedKemOffer = useCallback(() => {
    if (!isHost || !hostKemPairRef.current) return;
    const facId = loadFacilitatorIdentity(roomId);
    if (!facId) return;
    const kemPubKeyB64 = hostKemPairRef.current.publicKeyB64;
    let sig: string;
    if (signedKemOfferCacheRef.current?.kemPubKeyB64 === kemPubKeyB64) {
      sig = signedKemOfferCacheRef.current.sig;
    } else {
      sig = signFacilitatorCommand(facId.secretKeyB64, {
        type: 'kem_offer',
        roomId,
        kemPubKeyB64,
      });
      signedKemOfferCacheRef.current = { kemPubKeyB64, sig };
    }
    void publishEnvelope({
      dir: 'kem_offer',
      from: clientId,
      kemPubKeyB64,
      publicKeyB64: facId.publicKeyB64,
      signatureB64: sig,
    });
  }, [isHost, roomId, clientId, publishEnvelope]);

  const processCardRevealKeys = useCallback(
    async (keys: { cardId: string; cardKeyB64: string }[]) => {
      if (crdtEnabled) {
        const store = crdtRef.current;
        if (!store) return;
        const snap = store.toRetroRoom();
        if (!snap) return;
        let anyChanged = false;
        for (const item of keys) {
          const card = snap.cards.find((c) => c.id === item.cardId);
          if (!card?.sealed) continue;
          const verifiedText = await unsealCardText(
            card.sealed.ciphertext,
            card.sealed.commitment,
            item.cardKeyB64
          );
          if (verifiedText !== null) {
            const updateB64 = store.applyAction(
              {
                clientId: card.authorId,
                name: card.authorName,
                avatarColor: card.authorColor,
                role: 'participant',
              },
              {
                type: 'reveal_card',
                cardId: card.id,
                text: verifiedText,
                commitment: card.sealed.commitment,
              },
              peersRef.current.size + 1
            );
            if (updateB64) {
              anyChanged = true;
              void publishEnvelope({ dir: 'crdt_update', from: clientId, updateB64 });
            }
          }
        }
        if (anyChanged) renderCrdtBoard();
      } else if (isHost && roomRef.current) {
        const room = roomRef.current;
        let anyChanged = false;
        for (const item of keys) {
          const card = room.cards.find((c) => c.id === item.cardId);
          if (!card?.sealed) continue;
          const verifiedText = await unsealCardText(
            card.sealed.ciphertext,
            card.sealed.commitment,
            item.cardKeyB64
          );
          if (verifiedText !== null) {
            const ok = applyRoomAction(
              room,
              {
                clientId: card.authorId,
                name: card.authorName,
                avatarColor: card.authorColor,
                role: 'participant',
              },
              {
                type: 'reveal_card',
                cardId: card.id,
                text: verifiedText,
                commitment: card.sealed.commitment,
              },
              peersRef.current.size + 1
            );
            if (ok) anyChanged = true;
          }
        }
        if (anyChanged) broadcastFromHost();
      }
    },
    [crdtEnabled, isHost, clientId, publishEnvelope, renderCrdtBoard, broadcastFromHost]
  );

  const processVoteRevealProof = useCallback(
    async (
      voterClientId: string,
      votes: { targetType: 'card' | 'group'; targetId: string }[],
      saltB64: string
    ) => {
      if (crdtEnabled) {
        const store = crdtRef.current;
        if (!store) return;
        const snap = store.toRetroRoom();
        if (!snap) return;
        const commit = snap.voteCommits?.[voterClientId];
        if (commit) {
          const valid = await verifyVotesCommitment(votes, saltB64, commit.commitment);
          if (!valid) return;
        }
        const updateB64 = store.applyAction(
          {
            clientId: voterClientId,
            name: 'Voter',
            avatarColor: pickColor(voterClientId),
            role: 'participant',
          },
          { type: 'reveal_votes', votes },
          peersRef.current.size + 1
        );
        if (updateB64) {
          renderCrdtBoard();
          void publishEnvelope({ dir: 'crdt_update', from: clientId, updateB64 });
        }
      } else if (isHost && roomRef.current) {
        const room = roomRef.current;
        const commit = room.voteCommits?.[voterClientId];
        if (commit) {
          const valid = await verifyVotesCommitment(votes, saltB64, commit.commitment);
          if (!valid) return;
        }
        const ok = applyRoomAction(
          room,
          {
            clientId: voterClientId,
            name: 'Voter',
            avatarColor: pickColor(voterClientId),
            role: 'participant',
          },
          { type: 'reveal_votes', votes },
          peersRef.current.size + 1
        );
        if (ok) broadcastFromHost();
      }
    },
    [crdtEnabled, isHost, clientId, publishEnvelope, renderCrdtBoard, broadcastFromHost]
  );

  const handleIncomingClientMsg = useCallback(
    (fromId: string, msg: ClientToHostMessage) => {
      const activeRoom = roomRef.current;
      if (!activeRoom) return;

      let entry = peersRef.current.get(fromId);
      if (!entry) {
        entry = {
          clientId: fromId,
          name: 'Anonymous',
          avatarColor: pickColor(fromId),
          role: 'participant',
          isWriting: false,
          lastSeen: Date.now(),
        };
        peersRef.current.set(fromId, entry);
      }
      entry.lastSeen = Date.now();

      if (msg.type === 'hello') {
        entry.clientId = msg.clientId || fromId;
        entry.name = (msg.name || '').trim() || 'Anonymous';
        entry.avatarColor = pickColor(entry.clientId);
        sendSignedKemOffer();
        broadcastFromHost();
      } else if (msg.type === 'writing') {
        entry.isWriting = Boolean(msg.isWriting);
        broadcastFromHost();
      } else if (msg.type === 'card_reveal_keys') {
        void processCardRevealKeys(msg.keys);
      } else if (msg.type === 'vote_reveal_proof') {
        void processVoteRevealProof(entry.clientId, msg.votes, msg.saltB64);
      } else if (msg.type === 'action') {
        const changed = applyRoomAction(
          activeRoom,
          {
            clientId: entry.clientId,
            name: entry.name,
            avatarColor: entry.avatarColor,
            role: 'participant',
          },
          msg.action,
          peersRef.current.size + 1
        );
        if (changed) broadcastFromHost();
      }
    },
    [broadcastFromHost, sendSignedKemOffer, processCardRevealKeys, processVoteRevealProof]
  );

  // Auto-release commit-reveal card keys when cardsRevealed becomes true
  useEffect(() => {
    if (!board) return;
    const revealed = board.settings.cardsRevealed || board.phase !== 'write';
    if (!revealed) return;

    const myKeysToRelease: { cardId: string; cardKeyB64: string }[] = [];
    for (const c of board.cards) {
      if (c.isMine && sealedCardsRef.current[c.id]) {
        const rawRoom = crdtEnabled ? crdtRef.current?.toRetroRoom() : roomRef.current;
        const internal = rawRoom?.cards.find((ic) => ic.id === c.id);
        const needsRelease = rawRoom ? Boolean(internal?.sealed) : true;
        if (needsRelease) {
          myKeysToRelease.push({
            cardId: c.id,
            cardKeyB64: sealedCardsRef.current[c.id].cardKeyB64,
          });
        }
      }
    }
    if (myKeysToRelease.length === 0) return;

    if (crdtEnabled) {
      void processCardRevealKeys(myKeysToRelease);
      void publishEnvelope({
        dir: 'broadcast_card_keys',
        from: clientId,
        keys: myKeysToRelease,
      });
    } else if (isHost) {
      void processCardRevealKeys(myKeysToRelease);
    } else {
      void publishEnvelope({
        dir: 'c2h',
        from: clientId,
        payload: { type: 'card_reveal_keys', keys: myKeysToRelease },
      });
    }
  }, [
    board?.settings.cardsRevealed,
    board?.phase,
    board?.cards.length,
    crdtEnabled,
    isHost,
    clientId,
    processCardRevealKeys,
    publishEnvelope,
  ]);

  // Auto-release blind vote proofs when votesRevealed becomes true
  useEffect(() => {
    if (!board) return;
    const revealed =
      board.settings.votesRevealed ||
      board.phase === 'discuss' ||
      board.phase === 'actions' ||
      board.phase === 'close';
    if (!revealed) return;

    const stash = blindVoteStashRef.current;
    if (!stash || stash.revealed || stash.votes.length === 0) return;
    stash.revealed = true;
    saveBlindVoteStash(roomId, stash);

    if (crdtEnabled) {
      void processVoteRevealProof(clientId, stash.votes, stash.saltB64);
      void publishEnvelope({
        dir: 'broadcast_vote_proof',
        from: clientId,
        votes: stash.votes,
        saltB64: stash.saltB64,
      });
    } else if (isHost) {
      void processVoteRevealProof(clientId, stash.votes, stash.saltB64);
    } else {
      void publishEnvelope({
        dir: 'c2h',
        from: clientId,
        payload: {
          type: 'vote_reveal_proof',
          votes: stash.votes,
          saltB64: stash.saltB64,
        },
      });
    }
  }, [
    board?.settings.votesRevealed,
    board?.phase,
    roomId,
    crdtEnabled,
    isHost,
    clientId,
    processVoteRevealProof,
    publishEnvelope,
  ]);

  // Keep display name updated live (debounced to avoid relay spam while typing)
  useEffect(() => {
    myNameRef.current = safeName;
    if (crdtEnabled && crdtRef.current?.hasMeta()) renderCrdtBoard();
    const t = window.setTimeout(() => {
      if (crdtEnabled) {
        void publishEnvelope({
          dir: 'presence',
          from: clientId,
          name: safeName,
          avatarColor: myColor,
          role: isHost ? 'facilitator' : 'participant',
          isWriting: myWritingRef.current,
        });
      } else if (isHost && roomRef.current) {
        broadcastFromHost();
      } else if (!isHost) {
        void publishEnvelope({
          dir: 'c2h',
          from: clientId,
          payload: { type: 'hello', clientId, name: safeName },
        });
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [
    safeName,
    isHost,
    crdtEnabled,
    clientId,
    myColor,
    broadcastFromHost,
    renderCrdtBoard,
    publishEnvelope,
  ]);

  // Main multi-relay PQ E2E WSS + optional CRDT + BroadcastChannel lifecycle
  useEffect(() => {
    if (!isValidRoomKey(roomKey)) {
      setError('Invalid invite link: missing or malformed 256-bit encryption key.');
      return;
    }
    if (!isHost && !facFingerprint) {
      setError('Invalid invite link: missing Facilitator ML-DSA-65 identity fingerprint.');
      return;
    }

    let closed = false;
    gotBoardRef.current = false;
    setPqForwardSecret(false);
    setError(null);
    setStatusText(
      crdtEnabled
        ? 'Connecting over PQ-safe E2E WSS relays (CRDT mode)...'
        : 'Connecting over PQ-safe E2E WSS relays...'
    );

    if (isHost) {
      hostKemPairRef.current = generateKemKeypair();
      const rawGroupKey = generateEphemeralGroupKey();
      groupKeyRawRef.current = rawGroupKey;
      groupEpochRef.current = 1;
      void deriveGroupEpochKey(roomKey, rawGroupKey, roomId, 1).then((gk) => {
        if (!closed) groupCryptoKeysRef.current.set(1, gk);
      });
    }

    if (crdtEnabled) {
      const store = new CrdtRoomStore();
      crdtRef.current = store;
      const savedCrdt = loadCrdtState(roomId);
      if (savedCrdt) {
        store.applyRemoteUpdate(savedCrdt);
      }
      if (isHost && !store.hasMeta()) {
        const raw = loadHostedRoomData(roomId);
        if (!raw) {
          setError('Hosted room data not found in this tab.');
          return;
        }
        const initSeq = Math.max(facSeqOutRef.current + 1, Date.now());
        facSeqOutRef.current = initSeq;
        facSeqSeenRef.current = initSeq;
        store.initFromRoom(JSON.parse(raw) as RetroRoom, initSeq);
      }
      if (store.hasMeta()) {
        renderCrdtBoard();
      }
    } else if (isHost) {
      const raw = loadHostedRoomData(roomId);
      if (!raw) {
        setError('Hosted room data not found in this tab.');
        return;
      }
      const room = JSON.parse(raw) as RetroRoom;
      roomRef.current = room;
      setBoard(
        buildBoardState(
          room,
          clientId,
          'facilitator',
          getPresenceList(),
          getLocalPlaintexts(),
          blindVoteStashRef.current?.votes
        )
      );
    }

    const bc =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(`syncro-room:${roomId}`)
        : null;
    bcRef.current = bc;

    const acceptFrame = (frame: AuthenticatedFrame): boolean => {
      if (!frame || typeof frame.msgId !== 'string' || typeof frame.ts !== 'number') return false;
      if (Math.abs(Date.now() - frame.ts) > REPLAY_WINDOW_MS) return false;
      if (seenMsgIdsRef.current.has(frame.msgId)) return false;
      seenMsgIdsRef.current.add(frame.msgId);
      if (seenMsgIdsRef.current.size > 4000) {
        const first = seenMsgIdsRef.current.values().next().value;
        if (first) seenMsgIdsRef.current.delete(first);
      }
      return true;
    };

    const handleEnvelope = async (env: WireEnvelope) => {
      if (closed) return;

      // 1. Unwrap ML-KEM-768 forward-secret per-peer PQ session box
      if (env.dir === 'pq_box') {
        if (isHost && env.to === 'host') {
          const peerKey = peerSessionKeysRef.current.get(env.from);
          if (!peerKey) return;
          const inner = await decryptJson<WireEnvelope>(
            peerKey,
            env.box,
            `syncro-v3:${roomId}:pq_box:${env.from}:host`
          );
          if (inner) await handleEnvelope(inner);
        } else if (!isHost && env.to === clientId && myHostSessionKeyRef.current) {
          const inner = await decryptJson<WireEnvelope>(
            myHostSessionKeyRef.current,
            env.box,
            `syncro-v3:${roomId}:pq_box:host:${clientId}`
          );
          if (inner) await handleEnvelope(inner);
        }
        return;
      }

      // 2. Unwrap PQ forward-secret group epoch box (for CRDT & room broadcasts)
      if (env.dir === 'pq_group_box') {
        const gKey = groupCryptoKeysRef.current.get(env.epoch);
        if (!gKey) return;
        const inner = await decryptJson<WireEnvelope>(
          gKey,
          env.box,
          `syncro-v3:${roomId}:group:${env.epoch}`
        );
        if (inner) await handleEnvelope(inner);
        return;
      }

      // 3. ML-DSA-65-authenticated ML-KEM-768 handshake (prevents peer MITM!)
      if (env.dir === 'kem_offer' && !isHost && env.from !== clientId) {
        if (kemHandshookWithRef.current === env.kemPubKeyB64) return;
        const fpOk = await verifyPubKeyFingerprint(env.publicKeyB64, facFingerprint);
        if (!fpOk) return;
        const sigOk = verifyFacilitatorCommand(
          env.publicKeyB64,
          { type: 'kem_offer', roomId, kemPubKeyB64: env.kemPubKeyB64 },
          env.signatureB64
        );
        if (!sigOk) return;
        try {
          const { cipherTextB64, sharedSecret } = kemEncapsulate(env.kemPubKeyB64);
          const sessionKey = await derivePqSessionKey(roomKey, sharedSecret, roomId, clientId);
          kemHandshookWithRef.current = env.kemPubKeyB64;
          myHostSessionKeyRef.current = sessionKey;
          setPqForwardSecret(true);
          await publishEnvelope({
            dir: 'kem_accept',
            from: clientId,
            to: env.from,
            kemCipherTextB64: cipherTextB64,
          });
        } catch {
          // ignore malformed offer
        }
        return;
      }

      if (env.dir === 'kem_accept' && isHost && env.to === clientId && hostKemPairRef.current) {
        try {
          const sharedSecret = kemDecapsulate(
            env.kemCipherTextB64,
            hostKemPairRef.current.secretKey
          );
          const sessionKey = await derivePqSessionKey(roomKey, sharedSecret, roomId, env.from);
          peerSessionKeysRef.current.set(env.from, sessionKey);
          setPqForwardSecret(true);

          // Grant the RAM-only ephemeral PQ group epoch key inside this peer's ML-KEM-768 session box
          if (groupKeyRawRef.current) {
            void publishEnvelope({
              dir: 'group_key_grant',
              to: env.from,
              epoch: groupEpochRef.current,
              groupKeyB64: groupKeyRawRef.current,
            });
          }
          // Send immediate CRDT sync if in CRDT mode
          if (crdtEnabled && crdtRef.current?.hasMeta() && signedFacSnapshotRef.current) {
            void publishEnvelope({
              dir: 'crdt_sync_res',
              from: clientId,
              to: env.from,
              updateB64: crdtRef.current.encodeFullState(),
              signedFacSnapshot: signedFacSnapshotRef.current,
            });
          }
        } catch {
          // ignore malformed ciphertext
        }
        return;
      }

      // Receive RAM-only PQ group epoch key (delivered over authenticated ML-KEM-768 pq_box)
      if (env.dir === 'group_key_grant' && !isHost && env.to === clientId) {
        try {
          const gk = await deriveGroupEpochKey(roomKey, env.groupKeyB64, roomId, env.epoch);
          groupCryptoKeysRef.current.set(env.epoch, gk);
          groupEpochRef.current = Math.max(groupEpochRef.current, env.epoch);
          if (crdtEnabled && crdtRef.current) {
            void publishEnvelope({
              dir: 'crdt_sync_req',
              from: clientId,
              stateVectorB64: crdtRef.current.encodeStateVector(),
            });
          }
        } catch {
          // ignore invalid grant
        }
        return;
      }

      // Presence broadcast (used in CRDT mode)
      if (env.dir === 'presence' && env.from !== clientId) {
        peersRef.current.set(env.from, {
          clientId: env.from,
          name: env.name || 'Anonymous',
          avatarColor: env.avatarColor || pickColor(env.from),
          role: env.role,
          isWriting: Boolean(env.isWriting),
          lastSeen: Date.now(),
        });
        if (crdtEnabled && crdtRef.current?.hasMeta()) {
          renderCrdtBoard();
        }
        return;
      }

      // CRDT mode envelopes
      if (crdtEnabled && crdtRef.current) {
        if (env.dir === 'crdt_sync_req' && env.from !== clientId) {
          if (isHost && !peerSessionKeysRef.current.has(env.from)) {
            sendSignedKemOffer();
            return;
          }
          if (crdtRef.current.hasMeta() && signedFacSnapshotRef.current) {
            const diff = crdtRef.current.encodeDiffFrom(env.stateVectorB64);
            void publishEnvelope({
              dir: 'crdt_sync_res',
              from: clientId,
              to: env.from,
              updateB64: diff,
              signedFacSnapshot: signedFacSnapshotRef.current,
            });
          }
          return;
        }

        if (env.dir === 'crdt_sync_res' && env.to === clientId) {
          const snap = env.signedFacSnapshot;
          if (!snap) return;
          const fpOk = await verifyPubKeyFingerprint(snap.publicKeyB64, facFingerprint);
          if (!fpOk) return;
          const sigOk = verifyFacilitatorCommand(
            snap.publicKeyB64,
            { type: 'fac_state', roomId, seq: snap.seq, state: snap.state },
            snap.signatureB64
          );
          if (!sigOk) return;

          // Facilitator is the sole authority for facState and never overwrites it from peer replies;
          // CrdtRoomStore enforces strict monotonicity and terminal closed/reveal immutability.
          if (!isHost && crdtRef.current.setVerifiedFacilitatorState(snap.state, snap.seq)) {
            facSeqSeenRef.current = Math.max(facSeqSeenRef.current, snap.seq);
            signedFacSnapshotRef.current = snap;
          }
          crdtRef.current.applyRemoteUpdate(env.updateB64);
          if (crdtRef.current.hasMeta()) {
            setConnected(true);
            setError(null);
            renderCrdtBoard();
          }
          return;
        }

        if (env.dir === 'crdt_update' && env.from !== clientId) {
          if (crdtRef.current.applyRemoteUpdate(env.updateB64) && crdtRef.current.hasMeta()) {
            setConnected(true);
            setError(null);
            renderCrdtBoard();
          }
          return;
        }

        // ML-DSA-65 PQ-signed Facilitator state snapshot broadcast (authoritative sync & close delivery)
        if (env.dir === 'fac_state_sync' && env.from !== clientId) {
          if (isHost) return;
          const snap = env.signedFacSnapshot;
          if (!snap || (snap.seq <= facSeqSeenRef.current && crdtRef.current.hasMeta())) return;
          const fpOk = await verifyPubKeyFingerprint(snap.publicKeyB64, facFingerprint);
          if (!fpOk) return;
          const sigOk = verifyFacilitatorCommand(
            snap.publicKeyB64,
            { type: 'fac_state', roomId, seq: snap.seq, state: snap.state },
            snap.signatureB64
          );
          if (!sigOk) return;
          if (crdtRef.current.setVerifiedFacilitatorState(snap.state, snap.seq)) {
            facSeqSeenRef.current = Math.max(facSeqSeenRef.current, snap.seq);
            signedFacSnapshotRef.current = snap;
            renderCrdtBoard();
          }
          return;
        }

        // ML-DSA-65 PQ-signed Facilitator control action (ONLY way to mutate phase/settings/status)
        if (env.dir === 'fac_control' && env.from !== clientId) {
          if (isHost || env.seq <= facSeqSeenRef.current) return;
          const fpOk = await verifyPubKeyFingerprint(env.publicKeyB64, facFingerprint);
          if (!fpOk) return;
          const sigOk = verifyFacilitatorCommand(
            env.publicKeyB64,
            { roomId, seq: env.seq, action: env.action },
            env.signatureB64
          );
          if (!sigOk) return;
          facSeqSeenRef.current = env.seq;
          crdtRef.current.applyAction(
            {
              clientId: env.from,
              name: 'Facilitator',
              avatarColor: pickColor(env.from),
              role: 'facilitator',
            },
            env.action,
            peersRef.current.size + 1
          );
          renderCrdtBoard();
          return;
        }

        if (env.dir === 'broadcast_card_keys' && env.from !== clientId) {
          await processCardRevealKeys(env.keys);
          return;
        }

        if (env.dir === 'broadcast_vote_proof' && env.from !== clientId) {
          await processVoteRevealProof(env.from, env.votes, env.saltB64);
          return;
        }
      }

      // Non-CRDT (Facilitator-hosted) mode envelopes
      if (!crdtEnabled) {
        if (isHost && env.dir === 'c2h') {
          handleIncomingClientMsg(env.from, env.payload);
        } else if (!isHost && env.dir === 'h2c' && (env.to === clientId || env.to === '*')) {
          if (env.payload.type === 'board_state') {
            const incomingSeq = typeof env.payload.seq === 'number' ? env.payload.seq : Date.now();
            if (incomingSeq <= lastBoardSeqRef.current) return;
            if (
              lastRemoteBoardRef.current?.status === 'closed' &&
              env.payload.board.status !== 'closed'
            ) {
              return;
            }
            lastBoardSeqRef.current = incomingSeq;
            gotBoardRef.current = true;
            setConnected(true);
            setError(null);
            lastRemoteBoardRef.current = env.payload.board;
            setBoard(applyLocalParticipantOverlay(env.payload.board));
          }
        }
      }
    };

    if (bc) {
      bc.onmessage = (ev: MessageEvent<AuthenticatedFrame>) => {
        if (ev.data && acceptFrame(ev.data)) void handleEnvelope(ev.data.env);
      };
    }

    let helloTimer: number | undefined;
    let heartbeatTimer: number | undefined;
    let connectTimeout: number | undefined;
    let hostTimerInterval: number | undefined;
    const reconnectTimers = new Set<number>();

    const updateConnectedFlag = () => {
      const openCount = Array.from(socketsRef.current).filter(
        (ws) => ws.readyState === WebSocket.OPEN
      ).length;
      if (openCount > 0) {
        setConnected(true);
        if (!isHost && !gotBoardRef.current) {
          setStatusText(`Connected to ${openCount} PQ E2E relay(s), syncing room...`);
        }
      } else {
        setConnected(false);
      }
    };

    let lastHandshakeAt = 0;
    const sendJoinHandshake = (force = false) => {
      const now = Date.now();
      if (!force && now - lastHandshakeAt < 800) return;
      lastHandshakeAt = now;
      if (crdtEnabled && crdtRef.current) {
        void publishEnvelope({
          dir: 'presence',
          from: clientId,
          name: myNameRef.current,
          avatarColor: myColor,
          role: isHost ? 'facilitator' : 'participant',
          isWriting: myWritingRef.current,
        });
        if (!isHost || peersRef.current.size > 0) {
          void publishEnvelope({
            dir: 'crdt_sync_req',
            from: clientId,
            stateVectorB64: crdtRef.current.encodeStateVector(),
          });
        }
        if (isHost && peersRef.current.size === 0) sendSignedKemOffer();
      } else if (!isHost) {
        void publishEnvelope({
          dir: 'c2h',
          from: clientId,
          payload: { type: 'hello', clientId, name: myNameRef.current },
        });
      } else {
        sendSignedKemOffer();
      }
    };

    const relayAttempts = new Map<string, number>();

    const connectRelay = (url: string) => {
      if (closed) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }
      socketsRef.current.add(ws);
      let opened = false;
      let scheduled = false;

      ws.onopen = () => {
        if (closed) {
          ws.close();
          return;
        }
        opened = true;
        relayAttempts.set(url, 0);
        updateConnectedFlag();
        const subId = `syncro_${Math.random().toString(36).slice(2, 8)}`;
        ws.send(
          JSON.stringify([
            'REQ',
            subId,
            { kinds: [EPHEMERAL_KIND], '#t': [relayTagRef.current] },
          ])
        );
        sendJoinHandshake();
      };

      ws.onmessage = async (event) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(String(event.data));
          if (!Array.isArray(parsed) || parsed[0] !== 'EVENT') return;
          const ev = parsed[2] as NostrEvent | undefined;
          if (!ev?.id || !ev.content) return;
          if (seenEventIdsRef.current.has(ev.id)) return;
          seenEventIdsRef.current.add(ev.id);
          if (seenEventIdsRef.current.size > 2000) {
            const first = seenEventIdsRef.current.values().next().value;
            if (first) seenEventIdsRef.current.delete(first);
          }

          const key = roomTransportKeyRef.current;
          if (!key) return;
          const frameObj = await decryptJson<AuthenticatedFrame>(
            key,
            ev.content,
            `syncro-v3:${roomId}:bootstrap`
          );
          if (frameObj && acceptFrame(frameObj)) {
            await handleEnvelope(frameObj.env);
          }
        } catch {
          // ignore malformed frames
        }
      };

      const scheduleReconnect = () => {
        if (scheduled) return;
        scheduled = true;
        socketsRef.current.delete(ws);
        updateConnectedFlag();
        if (closed) return;
        const prev = relayAttempts.get(url) ?? 0;
        const next = prev + 1;
        relayAttempts.set(url, next);
        // Exponential backoff with jitter (caps at 60s; slower backoff if socket never opened)
        const baseMs = opened ? 3000 : 5000;
        const delayMs = Math.min(60_000, baseMs * Math.pow(2, Math.min(prev, 4))) + Math.floor(Math.random() * 1500);
        const t = window.setTimeout(() => {
          reconnectTimers.delete(t);
          connectRelay(url);
        }, delayMs);
        reconnectTimers.add(t);
      };

      ws.onclose = scheduleReconnect;
      ws.onerror = () => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.close();
          } catch {
            // ignore
          }
        }
      };
    };

    void Promise.all([
      deriveRoomTransportKey(roomKey, roomId),
      deriveOpaqueRelayTag(roomKey, roomId),
    ]).then(([key, tag]) => {
      if (closed) return;
      roomTransportKeyRef.current = key;
      relayTagRef.current = tag;

      for (const url of RELAY_URLS) {
        connectRelay(url);
      }

      sendJoinHandshake();

      if (!isHost) {
        helloTimer = window.setInterval(() => {
          if (closed || gotBoardRef.current) {
            if (helloTimer) window.clearInterval(helloTimer);
            return;
          }
          sendJoinHandshake();
        }, 1500);

        heartbeatTimer = window.setInterval(() => {
          if (!closed && gotBoardRef.current) sendJoinHandshake();
        }, 25_000);

        connectTimeout = window.setTimeout(() => {
          if (!closed && !gotBoardRef.current) {
            setError(
              crdtEnabled
                ? 'Could not reach any room peer. Make sure the Facilitator or another participant has the retro open.'
                : 'Could not reach the Facilitator. Make sure the Facilitator still has the retro tab open.'
            );
          }
        }, 15_000);
      } else {
        heartbeatTimer = window.setInterval(() => {
          if (!closed && crdtEnabled) sendJoinHandshake();
        }, 25_000);

        hostTimerInterval = window.setInterval(() => {
          const r = crdtEnabled ? crdtRef.current?.toRetroRoom() : roomRef.current;
          if (!r || !r.timer.running || !r.timer.endAt) return;
          const rem = Math.max(0, Math.ceil((r.timer.endAt - Date.now()) / 1000));
          if (rem === 0) {
            if (crdtEnabled && crdtRef.current) {
              const timerAct: RoomAction = { type: 'timer', action: 'pause' };
              crdtRef.current.applyAction(
                { clientId, name: myNameRef.current, avatarColor: myColor, role: 'facilitator' },
                timerAct,
                peersRef.current.size + 1
              );
              facSeqOutRef.current = Math.max(facSeqOutRef.current + 1, Date.now());
              facSeqSeenRef.current = facSeqOutRef.current;
              renderCrdtBoard();
              if (signedFacSnapshotRef.current) {
                void publishEnvelope({
                  dir: 'fac_state_sync',
                  from: clientId,
                  signedFacSnapshot: signedFacSnapshotRef.current,
                });
              }
            } else if (roomRef.current) {
              roomRef.current.timer = {
                ...roomRef.current.timer,
                remainingSec: 0,
                running: false,
                endAt: null,
              };
              broadcastFromHost();
            }
          }
        }, 1000);
      }
    });

    return () => {
      closed = true;
      if (helloTimer) window.clearInterval(helloTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (connectTimeout) window.clearTimeout(connectTimeout);
      if (hostTimerInterval) window.clearInterval(hostTimerInterval);
      for (const t of reconnectTimers) window.clearTimeout(t);
      reconnectTimers.clear();
      for (const ws of socketsRef.current) {
        try {
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          if (ws.readyState === WebSocket.OPEN) {
            ws.close();
          } else if (ws.readyState === WebSocket.CONNECTING) {
            // Defer close until handshake finishes to avoid Chromium's
            // "WebSocket is closed before the connection is established" console error
            ws.onopen = () => {
              try {
                ws.close();
              } catch {
                // ignore
              }
            };
          }
        } catch {
          // ignore
        }
      }
      socketsRef.current.clear();
      bc?.close();
      bcRef.current = null;
      crdtRef.current?.destroy();
      crdtRef.current = null;
    };
  }, [
    roomId,
    roomKey,
    isHost,
    crdtEnabled,
    facFingerprint,
    clientId,
    myColor,
    attempt,
    getPresenceList,
    getLocalPlaintexts,
    applyLocalParticipantOverlay,
    broadcastFromHost,
    renderCrdtBoard,
    sendSignedKemOffer,
    handleIncomingClientMsg,
    processCardRevealKeys,
    processVoteRevealProof,
    publishEnvelope,
  ]);

  const dispatch = useCallback(
    (action: RoomAction) => {
      void (async () => {
        const currentBoard = board;
        const isBlindWrite =
          currentBoard &&
          currentBoard.phase === 'write' &&
          !currentBoard.settings.cardsRevealed;
        const isBlindVote =
          currentBoard &&
          currentBoard.phase === 'vote' &&
          !currentBoard.settings.votesRevealed;

        let preparedAction: RoomAction = action;

        // Commit-reveal sealing for Write cards before Reveal
        if (action.type === 'add_card' && isBlindWrite && action.text.trim()) {
          const cardId = action.cardId || newId('card_');
          const plainText = action.text.trim();
          const sealed = await sealCardText(plainText);
          sealedCardsRef.current = {
            ...sealedCardsRef.current,
            [cardId]: {
              cardKeyB64: sealed.cardKeyB64,
              plainText,
              commitment: sealed.commitment,
            },
          };
          saveSealedCardSecrets(roomId, sealedCardsRef.current);
          preparedAction = {
            type: 'add_card',
            cardId,
            columnId: action.columnId,
            text: '',
            sealed: { ciphertext: sealed.ciphertext, commitment: sealed.commitment },
          };
        } else if (
          action.type === 'update_card' &&
          isBlindWrite &&
          typeof action.text === 'string' &&
          action.text.trim()
        ) {
          const plainText = action.text.trim();
          const sealed = await sealCardText(plainText);
          sealedCardsRef.current = {
            ...sealedCardsRef.current,
            [action.cardId]: {
              cardKeyB64: sealed.cardKeyB64,
              plainText,
              commitment: sealed.commitment,
            },
          };
          saveSealedCardSecrets(roomId, sealedCardsRef.current);
          preparedAction = {
            ...action,
            text: '',
            sealed: { ciphertext: sealed.ciphertext, commitment: sealed.commitment },
          };
        } else if (action.type === 'vote' && isBlindVote && currentBoard) {
          const existing = blindVoteStashRef.current?.votes
            ? [...blindVoteStashRef.current.votes]
            : [];
          if (action.delta > 0) {
            if (existing.length >= currentBoard.settings.votesPerUser) return;
            existing.push({ targetType: action.targetType, targetId: action.targetId });
          } else if (action.delta < 0) {
            const idx = existing.findIndex(
              (v) => v.targetType === action.targetType && v.targetId === action.targetId
            );
            if (idx < 0) return;
            existing.splice(idx, 1);
          } else {
            return;
          }
          const committed = await commitVotes(existing);
          blindVoteStashRef.current = {
            votes: existing,
            saltB64: committed.saltB64,
            commitment: committed.commitment,
            revealed: false,
          };
          saveBlindVoteStash(roomId, blindVoteStashRef.current);
          preparedAction = {
            type: 'commit_votes',
            commitment: committed.commitment,
            count: committed.count,
          };

          if (!crdtEnabled && !isHost && lastRemoteBoardRef.current) {
            setBoard(applyLocalParticipantOverlay(lastRemoteBoardRef.current));
          }
        }

        // Dispatch into CRDT mode or Facilitator-authoritative mode
        if (crdtEnabled) {
          const store = crdtRef.current;
          if (!store) return;

          if (isFacilitatorOnlyAction(preparedAction)) {
            if (!isHost) return;
            store.applyAction(
              { clientId, name: myNameRef.current, avatarColor: myColor, role: 'facilitator' },
              preparedAction,
              peersRef.current.size + 1
            );
            facSeqOutRef.current = Math.max(facSeqOutRef.current + 1, Date.now());
            facSeqSeenRef.current = facSeqOutRef.current;
            renderCrdtBoard();
            if (signedFacSnapshotRef.current) {
              const snap = signedFacSnapshotRef.current;
              void publishEnvelope({
                dir: 'fac_state_sync',
                from: clientId,
                signedFacSnapshot: snap,
              });
              // Redundant re-broadcast on Close so no peer is left on Actions if a relay drops a frame
              if (preparedAction.type === 'set_phase' && preparedAction.phase === 'close') {
                window.setTimeout(() => {
                  void publishEnvelope({
                    dir: 'fac_state_sync',
                    from: clientId,
                    signedFacSnapshot: snap,
                  });
                }, 1500);
              }
            }
          } else {
            const updateB64 = store.applyAction(
              {
                clientId,
                name: myNameRef.current,
                avatarColor: myColor,
                role: isHost ? 'facilitator' : 'participant',
              },
              preparedAction,
              peersRef.current.size + 1
            );
            if (updateB64) {
              renderCrdtBoard();
              void publishEnvelope({ dir: 'crdt_update', from: clientId, updateB64 });
            }
          }
        } else if (isHost) {
          const room = roomRef.current;
          if (!room) return;
          const changed = applyRoomAction(
            room,
            {
              clientId,
              name: myNameRef.current,
              avatarColor: myColor,
              role: 'facilitator',
            },
            preparedAction,
            peersRef.current.size + 1
          );
          if (changed) broadcastFromHost();
        } else {
          void publishEnvelope({
            dir: 'c2h',
            from: clientId,
            payload: { type: 'action', action: preparedAction },
          });
        }
      })();
    },
    [
      board,
      roomId,
      crdtEnabled,
      isHost,
      clientId,
      myColor,
      applyLocalParticipantOverlay,
      broadcastFromHost,
      renderCrdtBoard,
      publishEnvelope,
    ]
  );

  const sendWriting = useCallback(
    (isWriting: boolean) => {
      if (myWritingRef.current === isWriting) return;
      myWritingRef.current = isWriting;
      if (crdtEnabled) {
        if (crdtRef.current?.hasMeta()) renderCrdtBoard();
        void publishEnvelope({
          dir: 'presence',
          from: clientId,
          name: myNameRef.current,
          avatarColor: myColor,
          role: isHost ? 'facilitator' : 'participant',
          isWriting,
        });
      } else if (isHost) {
        broadcastFromHost();
      } else {
        void publishEnvelope({
          dir: 'c2h',
          from: clientId,
          payload: { type: 'writing', isWriting },
        });
      }
    },
    [crdtEnabled, isHost, clientId, myColor, broadcastFromHost, renderCrdtBoard, publishEnvelope]
  );

  const retry = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);

  return {
    board,
    connected,
    pqForwardSecret,
    crdtEnabled,
    statusText,
    error,
    isHost,
    dispatch,
    sendWriting,
    retry,
  };
}
