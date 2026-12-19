import { useCallback, useEffect, useRef, useState } from 'react';
import { finalizeEvent, generateSecretKey, type Event as NostrEvent } from 'nostr-tools';
import type { PresenceUser, RetroBoardState } from '../shared/types';
import {
  applyRoomAction,
  buildBoardState,
  pickColor,
  type RetroRoom,
  type RoomAction,
} from './roomEngine';
import { getClientId, loadHostedRoomData, saveHostedRoomData } from './storage';

type ClientToHostMessage =
  | { type: 'hello'; clientId: string; name: string }
  | { type: 'action'; action: RoomAction }
  | { type: 'writing'; isWriting: boolean };

type HostToClientMessage = { type: 'board_state'; board: RetroBoardState };

type WireEnvelope =
  | { dir: 'c2h'; from: string; payload: ClientToHostMessage }
  | { dir: 'h2c'; to: string; payload: HostToClientMessage };

interface PeerEntry {
  clientId: string;
  name: string;
  avatarColor: string;
  isWriting: boolean;
  lastSeen: number;
}

// Ephemeral Nostr event kind (NIP-16: forwarded in RAM, not stored on disk)
const EPHEMERAL_KIND = 25123;

// Public WSS relays on standard TLS port 443 (passes through VPNs and firewalls)
const RELAY_URLS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://offchain.pub',
];

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function generateRoomKey(): string {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64Url(raw);
}

async function importRoomKey(keyB64: string): Promise<CryptoKey> {
  const raw = base64UrlToBytes(keyB64);
  return crypto.subtle.importKey('raw', raw as unknown as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function encryptEnvelope(key: CryptoKey, env: WireEnvelope): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plain = new TextEncoder().encode(JSON.stringify(env));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  const combined = new Uint8Array(iv.length + cipher.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(cipher), iv.length);
  return bytesToBase64Url(combined);
}

async function decryptEnvelope(key: CryptoKey, ciphertextB64: string): Promise<WireEnvelope | null> {
  try {
    const combined = base64UrlToBytes(ciphertextB64);
    if (combined.length < 13) return null;
    const iv = combined.slice(0, 12);
    const data = combined.slice(12);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return JSON.parse(new TextDecoder().decode(plain)) as WireEnvelope;
  } catch {
    return null;
  }
}

export function useP2PRoom(roomId: string, roomKey: string, displayName: string) {
  const clientId = getClientId();
  const safeName = displayName.trim() || 'Anonymous';
  const myColor = pickColor(clientId);

  const [board, setBoard] = useState<RetroBoardState | null>(null);
  const [connected, setConnected] = useState(false);
  const [statusText, setStatusText] = useState('Connecting over encrypted WSS relays...');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const isHost = loadHostedRoomData(roomId) !== null;

  const roomRef = useRef<RetroRoom | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const hostWritingRef = useRef(false);
  const hostNameRef = useRef(safeName);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const socketsRef = useRef<Set<WebSocket>>(new Set());
  const cryptoKeyRef = useRef<CryptoKey | null>(null);
  const secretKeyRef = useRef<Uint8Array>(generateSecretKey());
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const gotBoardRef = useRef(false);

  const getPresenceList = useCallback((): PresenceUser[] => {
    const now = Date.now();
    const list: PresenceUser[] = [
      {
        clientId,
        name: hostNameRef.current,
        avatarColor: myColor,
        role: 'facilitator',
        isWriting: hostWritingRef.current,
      },
    ];
    for (const [id, p] of peersRef.current.entries()) {
      if (now - p.lastSeen > 90_000) {
        peersRef.current.delete(id);
        continue;
      }
      list.push({
        clientId: p.clientId,
        name: p.name,
        avatarColor: p.avatarColor,
        role: 'participant',
        isWriting: p.isWriting,
      });
    }
    return list;
  }, [clientId, myColor]);

  const publishEnvelope = useCallback(
    async (env: WireEnvelope) => {
      // Local same-browser fast path
      try {
        bcRef.current?.postMessage(env);
      } catch {
        // ignore
      }

      const key = cryptoKeyRef.current;
      if (!key) return;
      const openSockets = Array.from(socketsRef.current).filter(
        (ws) => ws.readyState === WebSocket.OPEN
      );
      if (openSockets.length === 0) return;

      const content = await encryptEnvelope(key, env);
      const ev = finalizeEvent(
        {
          kind: EPHEMERAL_KIND,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ['t', roomId],
            ['r', Math.random().toString(36).slice(2, 10)],
          ],
          content,
        },
        secretKeyRef.current
      );
      seenEventIdsRef.current.add(ev.id);
      const frame = JSON.stringify(['EVENT', ev]);
      for (const ws of openSockets) {
        try {
          ws.send(frame);
        } catch {
          // ignore per-relay send error
        }
      }
    },
    [roomId]
  );

  const broadcastFromHost = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    saveHostedRoomData(roomId, JSON.stringify(room));
    const presence = getPresenceList();
    setBoard(buildBoardState(room, clientId, 'facilitator', presence));

    for (const entry of peersRef.current.values()) {
      const msg: HostToClientMessage = {
        type: 'board_state',
        board: buildBoardState(room, entry.clientId, 'participant', presence),
      };
      void publishEnvelope({ dir: 'h2c', to: entry.clientId, payload: msg });
    }
  }, [roomId, clientId, getPresenceList, publishEnvelope]);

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
        broadcastFromHost();
      } else if (msg.type === 'writing') {
        entry.isWriting = Boolean(msg.isWriting);
        broadcastFromHost();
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
    [broadcastFromHost]
  );

  // Keep display name updated live
  useEffect(() => {
    hostNameRef.current = safeName;
    if (isHost && roomRef.current) {
      broadcastFromHost();
    } else if (!isHost) {
      void publishEnvelope({
        dir: 'c2h',
        from: clientId,
        payload: { type: 'hello', clientId, name: safeName },
      });
    }
  }, [safeName, isHost, clientId, broadcastFromHost, publishEnvelope]);

  // Main multi-relay WSS + BroadcastChannel lifecycle
  useEffect(() => {
    if (!roomKey) {
      setError('Invalid invite link: missing encryption key.');
      return;
    }

    let closed = false;
    gotBoardRef.current = false;
    setError(null);
    setStatusText('Connecting to encrypted WSS relays (port 443)...');

    const bc =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(`syncro-room:${roomId}`)
        : null;
    bcRef.current = bc;

    const handleEnvelope = (env: WireEnvelope) => {
      if (closed) return;
      if (isHost && env.dir === 'c2h') {
        handleIncomingClientMsg(env.from, env.payload);
      } else if (!isHost && env.dir === 'h2c' && env.to === clientId) {
        if (env.payload.type === 'board_state') {
          gotBoardRef.current = true;
          setConnected(true);
          setError(null);
          setBoard(env.payload.board);
        }
      }
    };

    if (bc) {
      bc.onmessage = (ev: MessageEvent<WireEnvelope>) => {
        if (ev.data && typeof ev.data === 'object') handleEnvelope(ev.data);
      };
    }

    if (isHost) {
      const raw = loadHostedRoomData(roomId);
      if (!raw) {
        setError('Hosted room data not found in this tab.');
        return;
      }
      const room = JSON.parse(raw) as RetroRoom;
      roomRef.current = room;
      setBoard(buildBoardState(room, clientId, 'facilitator', getPresenceList()));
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
          setStatusText(`Connected to ${openCount} relay(s), waiting for Facilitator...`);
        }
      } else {
        setConnected(false);
      }
    };

    const connectRelay = (url: string) => {
      if (closed) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }
      socketsRef.current.add(ws);

      ws.onopen = () => {
        if (closed) {
          ws.close();
          return;
        }
        updateConnectedFlag();
        const subId = `syncro_${Math.random().toString(36).slice(2, 8)}`;
        ws.send(JSON.stringify(['REQ', subId, { kinds: [EPHEMERAL_KIND], '#t': [roomId] }]));

        if (!isHost) {
          void publishEnvelope({
            dir: 'c2h',
            from: clientId,
            payload: { type: 'hello', clientId, name: hostNameRef.current },
          });
        }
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

          const key = cryptoKeyRef.current;
          if (!key) return;
          const env = await decryptEnvelope(key, ev.content);
          if (env) handleEnvelope(env);
        } catch {
          // ignore malformed frames
        }
      };

      const scheduleReconnect = () => {
        socketsRef.current.delete(ws);
        updateConnectedFlag();
        if (closed) return;
        const t = window.setTimeout(() => {
          reconnectTimers.delete(t);
          connectRelay(url);
        }, 3000);
        reconnectTimers.add(t);
      };

      ws.onclose = scheduleReconnect;
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    };

    void importRoomKey(roomKey).then((key) => {
      if (closed) return;
      cryptoKeyRef.current = key;

      for (const url of RELAY_URLS) {
        connectRelay(url);
      }

      if (!isHost) {
        // Immediate BroadcastChannel hello + periodic retry until board arrives
        const sendHello = () =>
          void publishEnvelope({
            dir: 'c2h',
            from: clientId,
            payload: { type: 'hello', clientId, name: hostNameRef.current },
          });
        sendHello();
        helloTimer = window.setInterval(() => {
          if (closed || gotBoardRef.current) {
            if (helloTimer) window.clearInterval(helloTimer);
            return;
          }
          sendHello();
        }, 1500);

        // Periodic presence heartbeat every 30s
        heartbeatTimer = window.setInterval(() => {
          if (!closed && gotBoardRef.current) sendHello();
        }, 30_000);

        connectTimeout = window.setTimeout(() => {
          if (!closed && !gotBoardRef.current) {
            setError(
              'Could not reach the Facilitator. Make sure the Facilitator still has the retro tab open.'
            );
          }
        }, 15_000);
      } else {
        hostTimerInterval = window.setInterval(() => {
          const r = roomRef.current;
          if (!r || !r.timer.running || !r.timer.endAt) return;
          const rem = Math.max(0, Math.ceil((r.timer.endAt - Date.now()) / 1000));
          if (rem === 0) {
            r.timer = { ...r.timer, remainingSec: 0, running: false, endAt: null };
            broadcastFromHost();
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
          ws.close();
        } catch {
          // ignore
        }
      }
      socketsRef.current.clear();
      bc?.close();
      bcRef.current = null;
    };
  }, [
    roomId,
    roomKey,
    isHost,
    clientId,
    attempt,
    getPresenceList,
    broadcastFromHost,
    handleIncomingClientMsg,
    publishEnvelope,
  ]);

  const dispatch = useCallback(
    (action: RoomAction) => {
      if (isHost) {
        const room = roomRef.current;
        if (!room) return;
        const changed = applyRoomAction(
          room,
          {
            clientId,
            name: hostNameRef.current,
            avatarColor: myColor,
            role: 'facilitator',
          },
          action,
          peersRef.current.size + 1
        );
        if (changed) broadcastFromHost();
      } else {
        void publishEnvelope({
          dir: 'c2h',
          from: clientId,
          payload: { type: 'action', action },
        });
      }
    },
    [isHost, clientId, myColor, broadcastFromHost, publishEnvelope]
  );

  const sendWriting = useCallback(
    (isWriting: boolean) => {
      if (isHost) {
        if (hostWritingRef.current !== isWriting) {
          hostWritingRef.current = isWriting;
          broadcastFromHost();
        }
      } else {
        void publishEnvelope({
          dir: 'c2h',
          from: clientId,
          payload: { type: 'writing', isWriting },
        });
      }
    },
    [isHost, clientId, broadcastFromHost, publishEnvelope]
  );

  const retry = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);

  return { board, connected, statusText, error, isHost, dispatch, sendWriting, retry };
}
