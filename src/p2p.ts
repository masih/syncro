import { useCallback, useEffect, useRef, useState } from 'react';
import Peer, { type DataConnection } from 'peerjs';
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

type BroadcastEnvelope =
  | { dir: 'c2h'; from: string; payload: ClientToHostMessage }
  | { dir: 'h2c'; to: string; payload: HostToClientMessage };

interface PeerEntry {
  transport: 'webrtc' | 'bc';
  conn?: DataConnection;
  clientId: string;
  name: string;
  avatarColor: string;
  isWriting: boolean;
}

const PEER_OPTIONS = {
  host: '0.peerjs.com',
  port: 443,
  path: '/',
  secure: true,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      {
        urls: [
          'turn:openrelay.metered.ca:80',
          'turn:openrelay.metered.ca:443',
          'turn:openrelay.metered.ca:443?transport=tcp',
        ],
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
  },
};

export function useP2PRoom(roomId: string, displayName: string) {
  const clientId = getClientId();
  const safeName = displayName.trim() || 'Anonymous';
  const myColor = pickColor(clientId);

  const [board, setBoard] = useState<RetroBoardState | null>(null);
  const [connected, setConnected] = useState(false);
  const [statusText, setStatusText] = useState('Connecting to live board...');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const isHost = loadHostedRoomData(roomId) !== null;

  const roomRef = useRef<RetroRoom | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const hostWritingRef = useRef(false);
  const hostNameRef = useRef(safeName);
  const clientConnRef = useRef<DataConnection | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const bcConnectedRef = useRef(false);
  const gotBoardRef = useRef(false);

  const getPresenceList = useCallback((): PresenceUser[] => {
    const list: PresenceUser[] = [
      {
        clientId,
        name: hostNameRef.current,
        avatarColor: myColor,
        role: 'facilitator',
        isWriting: hostWritingRef.current,
      },
    ];
    for (const p of peersRef.current.values()) {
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
      if (entry.transport === 'bc' && bcRef.current) {
        const env: BroadcastEnvelope = { dir: 'h2c', to: entry.clientId, payload: msg };
        bcRef.current.postMessage(env);
      } else if (entry.conn?.open) {
        entry.conn.send(msg);
      }
    }
  }, [roomId, clientId, getPresenceList]);

  const sendToHost = useCallback(
    (payload: ClientToHostMessage) => {
      if (bcConnectedRef.current && bcRef.current) {
        const env: BroadcastEnvelope = { dir: 'c2h', from: clientId, payload };
        bcRef.current.postMessage(env);
        return;
      }
      if (clientConnRef.current?.open) {
        clientConnRef.current.send(payload);
      }
    },
    [clientId]
  );

  // Keep display name updated live
  useEffect(() => {
    hostNameRef.current = safeName;
    if (isHost && roomRef.current) {
      broadcastFromHost();
    } else if (!isHost) {
      sendToHost({ type: 'hello', clientId, name: safeName });
    }
  }, [safeName, isHost, clientId, broadcastFromHost, sendToHost]);

  const handleIncomingClientMsg = useCallback(
    (key: string, entry: PeerEntry, msg: ClientToHostMessage) => {
      const activeRoom = roomRef.current;
      if (!activeRoom) return;

      if (msg.type === 'hello') {
        entry.clientId = msg.clientId || key;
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

  // Main transport lifecycle (BroadcastChannel + PeerJS WebRTC)
  useEffect(() => {
    let closed = false;
    gotBoardRef.current = false;
    bcConnectedRef.current = false;
    setError(null);

    const bc =
      typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(`syncro-room:${roomId}`)
        : null;
    bcRef.current = bc;

    if (isHost) {
      const raw = loadHostedRoomData(roomId);
      if (!raw) {
        setError('Hosted room data not found in this tab.');
        return;
      }
      const room = JSON.parse(raw) as RetroRoom;
      roomRef.current = room;
      setBoard(buildBoardState(room, clientId, 'facilitator', getPresenceList()));
      setStatusText('Opening room for participants...');

      // Same-browser tab fast path via BroadcastChannel
      if (bc) {
        bc.onmessage = (ev: MessageEvent<BroadcastEnvelope>) => {
          if (closed || ev.data?.dir !== 'c2h') return;
          const fromKey = `bc:${ev.data.from}`;
          let entry = peersRef.current.get(fromKey);
          if (!entry) {
            entry = {
              transport: 'bc',
              clientId: ev.data.from,
              name: 'Participant',
              avatarColor: pickColor(ev.data.from),
              isWriting: false,
            };
            peersRef.current.set(fromKey, entry);
          }
          handleIncomingClientMsg(fromKey, entry, ev.data.payload);
        };
      }

      const peer = new Peer(roomId, PEER_OPTIONS);

      peer.on('open', () => {
        if (!closed) {
          setConnected(true);
          setError(null);
        }
      });

      peer.on('connection', (conn) => {
        const key = `rtc:${conn.peer}`;
        const entry: PeerEntry = {
          transport: 'webrtc',
          conn,
          clientId: conn.peer,
          name: 'Participant',
          avatarColor: pickColor(conn.peer),
          isWriting: false,
        };
        peersRef.current.set(key, entry);

        const onReady = () => {
          broadcastFromHost();
        };

        if (conn.open) onReady();
        else conn.on('open', onReady);

        conn.on('data', (data) => {
          handleIncomingClientMsg(key, entry, data as ClientToHostMessage);
        });

        const cleanup = () => {
          peersRef.current.delete(key);
          broadcastFromHost();
        };
        conn.on('close', cleanup);
        conn.on('error', cleanup);
      });

      peer.on('error', (err) => {
        if (closed) return;
        if (err.type === 'unavailable-id') {
          setError('Another tab is already hosting this room ID.');
        } else {
          setConnected(false);
        }
      });

      peer.on('disconnected', () => {
        if (!closed) {
          setConnected(false);
          window.setTimeout(() => {
            if (!closed && !peer.destroyed) peer.reconnect();
          }, 2000);
        }
      });

      const timerInterval = window.setInterval(() => {
        const r = roomRef.current;
        if (!r || !r.timer.running || !r.timer.endAt) return;
        const rem = Math.max(0, Math.ceil((r.timer.endAt - Date.now()) / 1000));
        if (rem === 0) {
          r.timer = { ...r.timer, remainingSec: 0, running: false, endAt: null };
          broadcastFromHost();
        }
      }, 1000);

      return () => {
        closed = true;
        window.clearInterval(timerInterval);
        peersRef.current.clear();
        bc?.close();
        bcRef.current = null;
        peer.destroy();
      };
    }

    // Participant mode
    setStatusText('Connecting to Facilitator...');

    // 1. Same-browser fast path via BroadcastChannel
    if (bc) {
      bc.onmessage = (ev: MessageEvent<BroadcastEnvelope>) => {
        if (closed || ev.data?.dir !== 'h2c' || ev.data.to !== clientId) return;
        if (ev.data.payload.type === 'board_state') {
          bcConnectedRef.current = true;
          gotBoardRef.current = true;
          setConnected(true);
          setError(null);
          setBoard(ev.data.payload.board);
        }
      };
      const helloEnv: BroadcastEnvelope = {
        dir: 'c2h',
        from: clientId,
        payload: { type: 'hello', clientId, name: hostNameRef.current },
      };
      bc.postMessage(helloEnv);
    }

    // 2. Cross-browser / cross-device WebRTC path via PeerJS
    const peer = new Peer(PEER_OPTIONS);
    let helloInterval: number | undefined;
    let connectTimeout: number | undefined;

    const startTimeout = () => {
      if (connectTimeout) window.clearTimeout(connectTimeout);
      connectTimeout = window.setTimeout(() => {
        if (!closed && !gotBoardRef.current) {
          setError(
            'Timed out connecting to the Facilitator. Make sure the Facilitator still has the retro tab open and neither side is blocking WebRTC.'
          );
        }
      }, 15000);
    };

    startTimeout();

    const connectToHost = () => {
      if (closed || peer.destroyed || bcConnectedRef.current) return;
      setStatusText('Negotiating peer-to-peer connection...');

      const conn = peer.connect(roomId, {
        reliable: true,
        serialization: 'json',
      });
      clientConnRef.current = conn;

      const sendHello = () => {
        if (!conn.open) return;
        const hello: ClientToHostMessage = {
          type: 'hello',
          clientId,
          name: hostNameRef.current,
        };
        conn.send(hello);
      };

      const onOpen = () => {
        if (closed) return;
        setConnected(true);
        setStatusText('Waiting for board state...');
        sendHello();
        if (helloInterval) window.clearInterval(helloInterval);
        helloInterval = window.setInterval(() => {
          if (closed || gotBoardRef.current) {
            if (helloInterval) window.clearInterval(helloInterval);
            return;
          }
          sendHello();
        }, 1200);
      };

      if (conn.open) onOpen();
      else conn.on('open', onOpen);

      conn.on('data', (data) => {
        const msg = data as HostToClientMessage;
        if (msg?.type === 'board_state' && msg.board) {
          gotBoardRef.current = true;
          if (connectTimeout) window.clearTimeout(connectTimeout);
          if (helloInterval) window.clearInterval(helloInterval);
          setConnected(true);
          setError(null);
          setBoard(msg.board);
        }
      });

      conn.on('iceStateChanged', (state) => {
        if (closed || gotBoardRef.current) return;
        if (state === 'failed' || state === 'disconnected') {
          setStatusText('Peer connection stalled, retrying...');
        }
      });

      conn.on('close', () => {
        if (closed || bcConnectedRef.current) return;
        setConnected(false);
        window.setTimeout(connectToHost, 2000);
      });

      conn.on('error', (err) => {
        if (closed || bcConnectedRef.current) return;
        setConnected(false);
        if (!gotBoardRef.current) {
          setError(`Connection error: ${err.message || err.type || 'WebRTC failed'}`);
        }
      });
    };

    peer.on('open', () => {
      if (!closed && !bcConnectedRef.current) {
        connectToHost();
      }
    });

    peer.on('error', (err) => {
      if (closed || bcConnectedRef.current) return;
      if (err.type === 'peer-unavailable') {
        setError(
          'Could not reach the Facilitator. Make sure the Facilitator still has the retro tab open.'
        );
      } else if (!gotBoardRef.current) {
        setError(
          `Signaling error (${err.type || 'network'}). Check that WebSockets/WebRTC are allowed on your network.`
        );
      } else {
        setConnected(false);
      }
    });

    return () => {
      closed = true;
      if (helloInterval) window.clearInterval(helloInterval);
      if (connectTimeout) window.clearTimeout(connectTimeout);
      clientConnRef.current = null;
      bc?.close();
      bcRef.current = null;
      peer.destroy();
    };
  }, [roomId, isHost, clientId, attempt, getPresenceList, broadcastFromHost, handleIncomingClientMsg]);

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
        sendToHost({ type: 'action', action });
      }
    },
    [isHost, clientId, myColor, broadcastFromHost, sendToHost]
  );

  const sendWriting = useCallback(
    (isWriting: boolean) => {
      if (isHost) {
        if (hostWritingRef.current !== isWriting) {
          hostWritingRef.current = isWriting;
          broadcastFromHost();
        }
      } else {
        sendToHost({ type: 'writing', isWriting });
      }
    },
    [isHost, broadcastFromHost, sendToHost]
  );

  const retry = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);

  return { board, connected, statusText, error, isHost, dispatch, sendWriting, retry };
}
