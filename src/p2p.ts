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

interface PeerEntry {
  conn: DataConnection;
  clientId: string;
  name: string;
  avatarColor: string;
  isWriting: boolean;
}

const PEER_CONFIG = {
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
  },
};

export function useP2PRoom(roomId: string, displayName: string) {
  const clientId = getClientId();
  const safeName = displayName.trim() || 'Anonymous';
  const myColor = pickColor(clientId);

  const [board, setBoard] = useState<RetroBoardState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isHost = loadHostedRoomData(roomId) !== null;

  const roomRef = useRef<RetroRoom | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const hostWritingRef = useRef(false);
  const hostNameRef = useRef(safeName);
  const clientConnRef = useRef<DataConnection | null>(null);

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
      if (entry.conn.open) {
        const msg: HostToClientMessage = {
          type: 'board_state',
          board: buildBoardState(room, entry.clientId, 'participant', presence),
        };
        entry.conn.send(msg);
      }
    }
  }, [roomId, clientId, getPresenceList]);

  // Keep host display name updated live
  useEffect(() => {
    hostNameRef.current = safeName;
    if (isHost && roomRef.current) {
      broadcastFromHost();
    } else if (!isHost && clientConnRef.current?.open) {
      const msg: ClientToHostMessage = { type: 'hello', clientId, name: safeName };
      clientConnRef.current.send(msg);
    }
  }, [safeName, isHost, clientId, broadcastFromHost]);

  // Main PeerJS lifecycle
  useEffect(() => {
    let closed = false;

    if (isHost) {
      const raw = loadHostedRoomData(roomId);
      if (!raw) {
        setError('Hosted room data not found in this tab.');
        return;
      }
      const room = JSON.parse(raw) as RetroRoom;
      roomRef.current = room;
      setBoard(buildBoardState(room, clientId, 'facilitator', getPresenceList()));

      const peer = new Peer(roomId, PEER_CONFIG);

      peer.on('open', () => {
        if (!closed) {
          setConnected(true);
          setError(null);
        }
      });

      peer.on('connection', (conn) => {
        const key = conn.peer;
        const entry: PeerEntry = {
          conn,
          clientId: key,
          name: 'Participant',
          avatarColor: pickColor(key),
          isWriting: false,
        };
        peersRef.current.set(key, entry);

        conn.on('open', () => {
          broadcastFromHost();
        });

        conn.on('data', (data) => {
          const msg = data as ClientToHostMessage;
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

      // Keep timer state accurate on host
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
        peer.destroy();
      };
    }

    // Participant mode: connect to Facilitator's peerId (= roomId)
    const peer = new Peer(PEER_CONFIG);
    let reconnectTimer: number | undefined;

    const connectToHost = () => {
      if (closed || peer.destroyed) return;
      const conn = peer.connect(roomId, { reliable: true });
      clientConnRef.current = conn;

      conn.on('open', () => {
        if (closed) return;
        setConnected(true);
        setError(null);
        const hello: ClientToHostMessage = {
          type: 'hello',
          clientId,
          name: hostNameRef.current,
        };
        conn.send(hello);
      });

      conn.on('data', (data) => {
        const msg = data as HostToClientMessage;
        if (msg?.type === 'board_state' && msg.board) {
          setBoard(msg.board);
        }
      });

      conn.on('close', () => {
        if (closed) return;
        setConnected(false);
        reconnectTimer = window.setTimeout(connectToHost, 2000);
      });

      conn.on('error', () => {
        if (closed) return;
        setConnected(false);
      });
    };

    peer.on('open', () => {
      connectToHost();
    });

    peer.on('error', (err) => {
      if (closed) return;
      if (err.type === 'peer-unavailable') {
        setError(
          'Could not reach the Facilitator. Make sure the Facilitator still has the retro tab open.'
        );
      } else {
        setConnected(false);
      }
    });

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      clientConnRef.current = null;
      peer.destroy();
    };
  }, [roomId, isHost, clientId, getPresenceList, broadcastFromHost]);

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
      } else if (clientConnRef.current?.open) {
        const msg: ClientToHostMessage = { type: 'action', action };
        clientConnRef.current.send(msg);
      }
    },
    [isHost, clientId, myColor, broadcastFromHost]
  );

  const sendWriting = useCallback(
    (isWriting: boolean) => {
      if (isHost) {
        if (hostWritingRef.current !== isWriting) {
          hostWritingRef.current = isWriting;
          broadcastFromHost();
        }
      } else if (clientConnRef.current?.open) {
        const msg: ClientToHostMessage = { type: 'writing', isWriting };
        clientConnRef.current.send(msg);
      }
    },
    [isHost, broadcastFromHost]
  );

  return { board, connected, error, isHost, dispatch, sendWriting };
}
