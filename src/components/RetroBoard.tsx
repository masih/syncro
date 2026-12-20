import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Merge,
  MessageSquare,
  Minus,
  Plus,
  Send,
  SmilePlus,
  Sparkles,
  Target,
  ThumbsUp,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { getClientId, loadFacilitatorIdentity, saveRetroOutcome } from '../storage';
import { useP2PRoom } from '../p2p';
import { SharedTimer } from './SharedTimer';
import { CloseSummaryView } from './CloseSummaryView';
import { ThemeToggle } from './ThemeToggle';
import {
  RETRO_PHASES,
  type Card,
  type ColumnColor,
  type RetroPhase,
  type SavedRetroOutcome,
} from '../../shared/types';

interface RetroBoardProps {
  roomId: string;
  roomKey: string;
  facilitatorFingerprint?: string;
  crdtEnabled?: boolean;
  displayName: string;
  onChangeName: (name: string) => void;
  dark: boolean;
  onToggleDark: () => void;
  onBack: () => void;
  onSavedOutcome: (outcome: SavedRetroOutcome) => void;
}

const QUICK_EMOJIS = ['👍', '❤️', '🔥', '🎉', '💡', '👀'];

const MOOD_OPTIONS = [
  { rating: 1, emoji: '😫', label: 'Rough' },
  { rating: 2, emoji: '😕', label: 'Bumpy' },
  { rating: 3, emoji: '😐', label: 'Okay' },
  { rating: 4, emoji: '🙂', label: 'Good' },
  { rating: 5, emoji: '🤩', label: 'Great' },
];

const COL_STYLES: Record<
  ColumnColor,
  { header: string; accent: string; badge: string; cardBorder: string }
> = {
  emerald: {
    header: 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30',
    accent: 'bg-emerald-500',
    badge: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300',
    cardBorder: 'border-l-emerald-500',
  },
  amber: {
    header: 'border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30',
    accent: 'bg-amber-500',
    badge: 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300',
    cardBorder: 'border-l-amber-500',
  },
  sky: {
    header: 'border-sky-500/40 bg-sky-50/70 dark:bg-sky-950/30',
    accent: 'bg-sky-500',
    badge: 'bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300',
    cardBorder: 'border-l-sky-500',
  },
  rose: {
    header: 'border-rose-500/40 bg-rose-50/70 dark:bg-rose-950/30',
    accent: 'bg-rose-500',
    badge: 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300',
    cardBorder: 'border-l-rose-500',
  },
  violet: {
    header: 'border-violet-500/40 bg-violet-50/70 dark:bg-violet-950/30',
    accent: 'bg-violet-500',
    badge: 'bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300',
    cardBorder: 'border-l-violet-500',
  },
  slate: {
    header: 'border-slate-500/40 bg-slate-50/70 dark:bg-slate-900/50',
    accent: 'bg-slate-500',
    badge: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
    cardBorder: 'border-l-slate-500',
  },
};

export function RetroBoard({
  roomId,
  roomKey,
  facilitatorFingerprint,
  crdtEnabled: crdtEnabledProp,
  displayName,
  onChangeName,
  dark,
  onToggleDark,
  onBack,
  onSavedOutcome,
}: RetroBoardProps) {
  const {
    board,
    connected,
    pqForwardSecret,
    crdtEnabled,
    statusText,
    error,
    dispatch,
    sendWriting,
    retry,
  } = useP2PRoom(roomId, roomKey, displayName, {
    crdtEnabled: crdtEnabledProp,
    facilitatorFingerprint,
  });

  const clientId = getClientId();
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Quick-add draft per column
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const writingTimeoutRef = useRef<number | undefined>(undefined);

  // Inline editing: room title, columns, cards, groups, actions
  const [editingRoomTitle, setEditingRoomTitle] = useState(false);
  const [roomTitleDraft, setRoomTitleDraft] = useState('');
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [colNameDraft, setColNameDraft] = useState('');
  const [colPromptDraft, setColPromptDraft] = useState('');
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editingCardText, setEditingCardText] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupTitle, setEditingGroupTitle] = useState('');
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editingActionTitle, setEditingActionTitle] = useState('');
  const [editingActionOwner, setEditingActionOwner] = useState('');

  // Drag & drop
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // Check-in mood
  const [moodNote, setMoodNote] = useState('');
  const [selectedMood, setSelectedMood] = useState<number | null>(null);

  // Discussion comment
  const [commentText, setCommentText] = useState('');

  // Action item creation (title + plain text owner)
  const [actionTitle, setActionTitle] = useState('');
  const [actionOwnerName, setActionOwnerName] = useState('');
  const [actionSourceCardId, setActionSourceCardId] = useState<string | null>(null);

  // Reaction picker
  const [reactionPickerCardId, setReactionPickerCardId] = useState<string | null>(null);

  // Auto-save closed outcome to browser localStorage
  const savedSummaryRef = useRef<string | null>(null);
  useEffect(() => {
    if (board?.status === 'closed' && board.summary) {
      const key = `${board.id}:${board.summary.generatedAt}`;
      if (savedSummaryRef.current !== key) {
        savedSummaryRef.current = key;
        const saved = saveRetroOutcome(board.id, board.summary);
        onSavedOutcome(saved);
      }
    }
  }, [board?.id, board?.status, board?.summary, onSavedOutcome]);

  // Sync user's existing mood selection
  useEffect(() => {
    if (!board) return;
    const mine = board.moodRatings.find((m) => m.clientId === clientId);
    if (mine && selectedMood === null) {
      setSelectedMood(mine.rating);
      setMoodNote(mine.note);
    }
  }, [board?.moodRatings, clientId, selectedMood]);

  const discussItems = useMemo(() => {
    if (!board) return [];
    const colMap = new Map(board.columns.map((c) => [c.id, c]));
    const items: {
      id: string;
      type: 'group' | 'card';
      title: string;
      columnName: string;
      columnColor: ColumnColor;
      votes: number;
      cards: Card[];
    }[] = [];

    for (const g of board.groups) {
      const col = colMap.get(g.columnId);
      const groupCards = board.cards.filter((c) => c.groupId === g.id);
      items.push({
        id: g.id,
        type: 'group',
        title: g.title,
        columnName: col?.name ?? '',
        columnColor: col?.color ?? 'slate',
        votes: g.voteCount ?? 0,
        cards: groupCards,
      });
    }
    for (const c of board.cards.filter((c) => !c.groupId)) {
      const col = colMap.get(c.columnId);
      items.push({
        id: c.id,
        type: 'card',
        title: c.text,
        columnName: col?.name ?? '',
        columnColor: col?.color ?? 'slate',
        votes: c.voteCount ?? 0,
        cards: [c],
      });
    }
    items.sort((a, b) => b.votes - a.votes);
    return items;
  }, [board]);

  if (error) {
    return (
      <div className="min-h-screen bg-[var(--bg)] relative flex items-center justify-center px-4">
        <div className="absolute top-4 right-4">
          <ThemeToggle dark={dark} onToggle={onToggleDark} />
        </div>
        <div className="max-w-lg text-center space-y-4">
          <p className="text-rose-600 dark:text-rose-400 font-medium">{error}</p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={retry}
              className="rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-medium cursor-pointer"
            >
              Retry connection
            </button>
            <button
              type="button"
              onClick={onBack}
              className="rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium cursor-pointer"
            >
              Back to Syncro
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!board) {
    return (
      <div className="min-h-screen bg-[var(--bg)] relative flex items-center justify-center px-4">
        <div className="absolute top-4 right-4">
          <ThemeToggle dark={dark} onToggle={onToggleDark} />
        </div>
        <div className="text-center text-sm text-[var(--text-muted)]">{statusText}</div>
      </div>
    );
  }

  const isFacilitator = board.myRole === 'facilitator';
  const isClosed = board.status === 'closed';
  const phase = board.phase;
  const visiblePhases = board.settings.includeCheckin
    ? RETRO_PHASES
    : RETRO_PHASES.filter((p) => p.id !== 'checkin');
  const currentPhaseMeta = RETRO_PHASES.find((p) => p.id === phase) ?? RETRO_PHASES[1];
  const currentPhaseIdx = visiblePhases.findIndex((p) => p.id === phase);
  const nextPhase =
    currentPhaseIdx >= 0 && currentPhaseIdx < visiblePhases.length - 1
      ? visiblePhases[currentPhaseIdx + 1]
      : null;

  const votesRemaining = Math.max(0, board.settings.votesPerUser - board.myVotesUsed);

  const handleCopyInvite = () => {
    const base = `${window.location.origin}${window.location.pathname}`;
    const fp = facilitatorFingerprint || loadFacilitatorIdentity(roomId)?.fingerprint || '';
    const params = new URLSearchParams();
    if (fp) params.set('fp', fp);
    params.set('crdt', crdtEnabled ? '1' : '0');
    const url = `${base}#/r/${board.id}/${roomKey}?${params.toString()}`;
    navigator.clipboard.writeText(url).catch(() => {});
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
  };

  const handleSetPhase = (next: RetroPhase) => {
    if (!isFacilitator) return;
    if (next === 'close' && !isClosed) {
      const ok = window.confirm(
        'Close this retrospective? It will generate the Markdown summary and save it to your browser.'
      );
      if (!ok) return;
    }
    dispatch({ type: 'set_phase', phase: next });
  };

  const handleRevealCards = () => {
    dispatch({ type: 'update_settings', patch: { cardsRevealed: true } });
  };

  const handleRevealVotes = () => {
    dispatch({ type: 'update_settings', patch: { votesRevealed: true } });
  };

  const handleDraftChange = (columnId: string, val: string) => {
    setDrafts((prev) => ({ ...prev, [columnId]: val }));
    sendWriting(val.trim().length > 0);
    if (writingTimeoutRef.current) window.clearTimeout(writingTimeoutRef.current);
    writingTimeoutRef.current = window.setTimeout(() => sendWriting(false), 3000);
  };

  const handleAddCard = (columnId: string) => {
    const text = (drafts[columnId] || '').trim();
    if (!text) return;
    setDrafts((prev) => ({ ...prev, [columnId]: '' }));
    sendWriting(false);
    dispatch({ type: 'add_card', columnId, text });
  };

  const handleSaveRoomTitle = () => {
    const clean = roomTitleDraft.trim();
    if (clean && clean !== board.title) {
      dispatch({ type: 'rename_room', title: clean });
    }
    setEditingRoomTitle(false);
  };

  const handleSaveColumnEdit = (columnId: string) => {
    const cleanName = colNameDraft.trim();
    if (cleanName) {
      dispatch({
        type: 'rename_column',
        columnId,
        name: cleanName,
        prompt: colPromptDraft.trim(),
      });
    }
    setEditingColId(null);
  };

  const handleSaveActionEdit = (actionId: string) => {
    const cleanTitle = editingActionTitle.trim();
    if (cleanTitle) {
      dispatch({
        type: 'update_action',
        actionId,
        title: cleanTitle,
        ownerName: editingActionOwner.trim() || null,
      });
    }
    setEditingActionId(null);
  };

  const handleSaveCardEdit = (cardId: string) => {
    const text = editingCardText.trim();
    if (!text) return;
    dispatch({ type: 'update_card', cardId, text });
    setEditingCardId(null);
  };

  const handleDeleteCard = (cardId: string) => {
    dispatch({ type: 'delete_card', cardId });
  };

  const handleReact = (cardId: string, emoji: string) => {
    setReactionPickerCardId(null);
    dispatch({ type: 'react_card', cardId, emoji });
  };

  const handleVote = (targetType: 'card' | 'group', targetId: string, delta: number) => {
    dispatch({ type: 'vote', targetType, targetId, delta });
  };

  const handleDropOnCard = (sourceCardId: string, targetCard: Card) => {
    if (sourceCardId === targetCard.id) return;
    if (targetCard.groupId) {
      dispatch({
        type: 'update_card',
        cardId: sourceCardId,
        columnId: targetCard.columnId,
        groupId: targetCard.groupId,
      });
    } else {
      const autoTitle =
        targetCard.text.length > 42 ? `${targetCard.text.slice(0, 42)}…` : targetCard.text;
      dispatch({
        type: 'create_group',
        columnId: targetCard.columnId,
        title: autoTitle || 'New Theme',
        cardIds: [targetCard.id, sourceCardId],
      });
    }
  };

  const handleDropOnGroup = (sourceCardId: string, groupId: string, columnId: string) => {
    dispatch({ type: 'update_card', cardId: sourceCardId, columnId, groupId });
  };

  const handleDropOnColumn = (sourceCardId: string, columnId: string) => {
    dispatch({ type: 'update_card', cardId: sourceCardId, columnId, groupId: null });
  };

  const handleRenameGroup = (groupId: string) => {
    if (!editingGroupTitle.trim()) return;
    dispatch({ type: 'rename_group', groupId, title: editingGroupTitle.trim() });
    setEditingGroupId(null);
  };

  const handleFocus = (itemId: string, itemType: 'card' | 'group') => {
    if (!isFacilitator) return;
    dispatch({ type: 'set_focus', itemId, itemType });
  };

  const handleSubmitMood = (rating: number, noteVal = moodNote) => {
    setSelectedMood(rating);
    dispatch({ type: 'set_mood', rating, note: noteVal });
  };

  const handleAddComment = (targetType: 'card' | 'group', targetId: string) => {
    if (!commentText.trim()) return;
    const text = commentText.trim();
    setCommentText('');
    dispatch({ type: 'add_comment', targetType, targetId, text });
  };

  const handleCreateAction = (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTitle.trim()) return;
    dispatch({
      type: 'add_action',
      title: actionTitle.trim(),
      ownerName: actionOwnerName.trim() || null,
      sourceCardId: actionSourceCardId,
    });
    setActionTitle('');
    setActionOwnerName('');
    setActionSourceCardId(null);
  };

  const focusedItem =
    discussItems.find(
      (it) => it.id === board.focusedItemId && it.type === board.focusedItemType
    ) ??
    discussItems[0] ??
    null;

  const avgMood =
    board.moodRatings.length > 0
      ? (
          board.moodRatings.reduce((acc, m) => acc + m.rating, 0) / board.moodRatings.length
        ).toFixed(1)
      : null;

  const renderVoteControl = (
    targetType: 'card' | 'group',
    targetId: string,
    voteCount: number | null,
    myVotes: number
  ) => {
    if (phase !== 'vote' && phase !== 'discuss' && phase !== 'actions') return null;

    return (
      <div className="flex items-center gap-1.5">
        {phase === 'vote' && !isClosed && (
          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
            <button
              type="button"
              disabled={myVotes <= 0}
              onClick={() => handleVote(targetType, targetId, -1)}
              className="px-1.5 py-1 hover:bg-[var(--surface-2)] disabled:opacity-30 cursor-pointer"
              title="Remove vote"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="px-2 text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
              {myVotes}
            </span>
            <button
              type="button"
              disabled={votesRemaining <= 0}
              onClick={() => handleVote(targetType, targetId, 1)}
              className="px-1.5 py-1 hover:bg-[var(--surface-2)] disabled:opacity-30 cursor-pointer"
              title="Add vote"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        )}

        {voteCount !== null ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 text-xs font-semibold">
            <ThumbsUp className="w-3 h-3" />
            {voteCount}
          </span>
        ) : (
          phase === 'vote' && (
            <span
              className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] text-[var(--text-muted)] px-2 py-0.5 text-[11px]"
              title="Totals stay hidden until voting ends"
            >
              <EyeOff className="w-3 h-3" />
              Hidden
            </span>
          )
        )}
      </div>
    );
  };

  const renderCard = (card: Card, color: ColumnColor, insideGroup = false) => {
    const colStyle = COL_STYLES[color];

    if (card.hidden) {
      return (
        <div
          key={card.id}
          className={`rounded-xl border border-[var(--border)] border-l-4 ${colStyle.cardBorder} bg-[var(--surface)] p-3.5 shadow-xs select-none`}
        >
          <div className="space-y-2 blur-[5px] opacity-60 pointer-events-none" aria-hidden="true">
            <div className="h-3 bg-slate-300 dark:bg-slate-600 rounded w-11/12" />
            <div className="h-3 bg-slate-300 dark:bg-slate-600 rounded w-3/4" />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <EyeOff className="w-3 h-3" />
              Hidden until reveal
            </span>
          </div>
        </div>
      );
    }

    const canEdit = !isClosed && (card.isMine || isFacilitator);
    const isEditing = editingCardId === card.id;
    const isDraggable = !isClosed && phase === 'group';
    const isDropTarget = dropTargetId === `card:${card.id}`;

    return (
      <div
        key={card.id}
        draggable={isDraggable}
        onDragStart={(e) => {
          if (!isDraggable) return;
          setDragCardId(card.id);
          e.dataTransfer.setData('text/plain', card.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDragCardId(null);
          setDropTargetId(null);
        }}
        onDragOver={(e) => {
          if (!isDraggable || !dragCardId || dragCardId === card.id) return;
          e.preventDefault();
          e.stopPropagation();
          setDropTargetId(`card:${card.id}`);
        }}
        onDragLeave={() => {
          if (dropTargetId === `card:${card.id}`) setDropTargetId(null);
        }}
        onDrop={(e) => {
          if (!isDraggable) return;
          e.preventDefault();
          e.stopPropagation();
          const sourceId = e.dataTransfer.getData('text/plain') || dragCardId;
          setDragCardId(null);
          setDropTargetId(null);
          if (sourceId) handleDropOnCard(sourceId, card);
        }}
        className={`group rounded-xl border border-[var(--border)] border-l-4 ${colStyle.cardBorder} bg-[var(--surface)] p-3.5 shadow-xs transition-all ${
          isDraggable ? 'cursor-grab active:cursor-grabbing' : ''
        } ${isDropTarget ? 'ring-2 ring-blue-500 scale-[1.01]' : ''}`}
      >
        {isEditing ? (
          <div className="space-y-2">
            <textarea
              autoFocus
              rows={2}
              value={editingCardText}
              onChange={(e) => setEditingCardText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSaveCardEdit(card.id);
                } else if (e.key === 'Escape') {
                  setEditingCardId(null);
                }
              }}
              className="w-full rounded-lg border border-blue-500 bg-[var(--bg)] px-2.5 py-1.5 text-sm focus:outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingCardId(null)}
                className="px-2 py-1 text-xs rounded border border-[var(--border)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveCardEdit(card.id)}
                className="px-2.5 py-1 text-xs rounded bg-blue-600 text-white cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <p
            onDoubleClick={() => {
              if (!canEdit) return;
              setEditingCardId(card.id);
              setEditingCardText(card.text);
            }}
            title={canEdit ? 'Double-click to edit' : undefined}
            className={`text-sm whitespace-pre-wrap leading-relaxed break-words ${
              canEdit ? 'cursor-text' : ''
            }`}
          >
            {card.text}
          </p>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {card.authorName ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] truncate">
                <span
                  className="w-4 h-4 rounded-full text-white text-[9px] font-bold inline-flex items-center justify-center shrink-0"
                  style={{ backgroundColor: card.authorColor || '#64748b' }}
                >
                  {card.authorName.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate">{card.authorName}</span>
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)] italic">
                {card.isMine ? 'You (anonymous)' : 'Anonymous'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {!insideGroup && renderVoteControl('card', card.id, card.voteCount, card.myVotes)}

            {!isClosed && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setReactionPickerCardId((prev) => (prev === card.id ? null : card.id))
                  }
                  title="React"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
                >
                  <SmilePlus className="w-3.5 h-3.5" />
                </button>
                {reactionPickerCardId === card.id && (
                  <div className="absolute right-0 bottom-7 z-30 flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-1 shadow-lg">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => handleReact(card.id, em)}
                        className="hover:scale-125 transition-transform text-sm px-0.5 cursor-pointer"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canEdit && !isEditing && (
              <div className="flex items-center gap-0.5 opacity-60 sm:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => {
                    setEditingCardId(card.id);
                    setEditingCardText(card.text);
                  }}
                  title="Edit card (or double-click)"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteCard(card.id)}
                  title="Delete card"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-rose-500 hover:bg-[var(--surface-2)] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {Object.keys(card.reactions).length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {Object.entries(card.reactions).map(([emoji, users]) => {
              const reacted = users.includes(clientId);
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={isClosed}
                  onClick={() => handleReact(card.id, emoji)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] border transition-colors cursor-pointer ${
                    reacted
                      ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <span>{emoji}</span>
                  <span>{users.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)]">
      {/* Top Board Bar */}
      <div className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-sm">
        <div className="max-w-[1600px] mx-auto px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--surface-2)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Home</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {editingRoomTitle && isFacilitator && !isClosed ? (
                  <input
                    type="text"
                    autoFocus
                    value={roomTitleDraft}
                    onChange={(e) => setRoomTitleDraft(e.target.value)}
                    onBlur={handleSaveRoomTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveRoomTitle();
                      if (e.key === 'Escape') setEditingRoomTitle(false);
                    }}
                    className="rounded-md border border-blue-500 bg-[var(--bg)] px-2 py-0.5 text-sm sm:text-base font-semibold focus:outline-none w-56 sm:w-72"
                  />
                ) : isFacilitator && !isClosed ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRoomTitleDraft(board.title);
                      setEditingRoomTitle(true);
                    }}
                    title="Click to rename retrospective"
                    className="group/title inline-flex items-center gap-1.5 font-semibold text-sm sm:text-base truncate hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer text-left"
                  >
                    <span className="truncate">{board.title}</span>
                    <Edit3 className="w-3 h-3 text-[var(--text-muted)] opacity-0 group-hover/title:opacity-100 transition-opacity shrink-0" />
                  </button>
                ) : (
                  <h1 className="font-semibold text-sm sm:text-base truncate">{board.title}</h1>
                )}
                <span
                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium shrink-0 ${
                    isFacilitator
                      ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isFacilitator ? 'Facilitator' : 'Participant'}
                </span>
                {board.settings.anonymous && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300 px-2 py-0.5 text-[11px] font-medium shrink-0">
                    <EyeOff className="w-3 h-3" />
                    Anonymous
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                <span>{board.templateName}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  {connected ? (
                    <>
                      <Wifi className="w-3 h-3 text-emerald-500" /> Live
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3 h-3 text-amber-500" /> Reconnecting…
                    </>
                  )}
                </span>
                <span>·</span>
                <span
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium"
                  title="Post-quantum E2E: ML-KEM-768 (FIPS 203) + ML-DSA-65 (FIPS 204) + AES-256-GCM + SHA-256 commit-reveal"
                >
                  <Lock className="w-3 h-3" />
                  {pqForwardSecret ? 'PQ-FS E2E' : 'PQ E2E'}
                </span>
                {crdtEnabled && (
                  <>
                    <span>·</span>
                    <span
                      className="text-blue-600 dark:text-blue-400 font-medium"
                      title="Yjs CRDT peer-to-peer sync enabled"
                    >
                      CRDT
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Right: Inline Name + Presence + Timer + Invite */}
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={displayName}
              onChange={(e) => onChangeName(e.target.value)}
              placeholder="Your name (optional)"
              aria-label="Your name (optional)"
              className="w-28 sm:w-32 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />

            <div className="flex items-center gap-1.5">
              <div className="flex -space-x-1.5">
                {board.presence.slice(0, 6).map((p) => (
                  <div
                    key={p.clientId}
                    title={`${p.name}${p.isWriting ? ' (writing...)' : ''}`}
                    className={`w-7 h-7 rounded-full text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-[var(--surface)] relative ${
                      p.isWriting ? 'ring-emerald-400' : ''
                    }`}
                    style={{ backgroundColor: p.avatarColor }}
                  >
                    {p.name.slice(0, 1).toUpperCase()}
                    {p.isWriting && (
                      <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--surface)] animate-pulse" />
                    )}
                  </div>
                ))}
              </div>
              {board.presence.some((p) => p.isWriting) && (
                <span className="hidden md:inline text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  writing…
                </span>
              )}
            </div>

            <SharedTimer
              timer={board.timer}
              isFacilitator={isFacilitator}
              disabled={isClosed}
              onTimerAction={(action, durationSec) =>
                dispatch({ type: 'timer', action, durationSec })
              }
            />

            {!isClosed && (
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
              >
                {copiedInvite ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    Copied link
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    Invite
                  </>
                )}
              </button>
            )}

            <ThemeToggle dark={dark} onToggle={onToggleDark} />
          </div>
        </div>

        {/* Phase Stepper */}
        <div className="border-t border-[var(--border)] bg-[var(--bg)]/60">
          <div className="max-w-[1600px] mx-auto px-4 py-2 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 overflow-x-auto">
              <div className="flex items-center gap-1 shrink-0">
                {visiblePhases.map((p, idx) => {
                  const isCurrent = p.id === phase;
                  const isPast = currentPhaseIdx > idx;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!isFacilitator || (isClosed && p.id !== 'close')}
                      onClick={() => handleSetPhase(p.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        isCurrent
                          ? 'bg-blue-600 text-white shadow-xs'
                          : isPast
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                      } ${isFacilitator && !isClosed ? 'cursor-pointer' : 'cursor-default'}`}
                    >
                      <span className="opacity-70">{idx + 1}.</span>
                      <span>{p.shortLabel}</span>
                      {p.id === 'actions' && board.actionItems.length > 0 && (
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                            isCurrent
                              ? 'bg-white/20 text-white'
                              : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {board.actionItems.length}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {isFacilitator && !isClosed && (
                <div className="flex items-center gap-2 shrink-0">
                  {phase === 'write' && !board.settings.cardsRevealed && (
                    <button
                      type="button"
                      onClick={handleRevealCards}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Reveal cards
                    </button>
                  )}

                  {phase === 'vote' && !board.settings.votesRevealed && (
                    <button
                      type="button"
                      onClick={handleRevealVotes}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white px-3 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Reveal votes
                    </button>
                  )}

                  {nextPhase && (
                    <button
                      type="button"
                      onClick={() => handleSetPhase(nextPhase.id)}
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium text-white cursor-pointer ${
                        nextPhase.id === 'close'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-blue-600 hover:bg-blue-700'
                      }`}
                    >
                      {nextPhase.id === 'close' ? (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          Close retro
                        </>
                      ) : (
                        <>
                          Next: {nextPhase.shortLabel}
                          <ChevronRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span>{currentPhaseMeta.helper}</span>
              </div>

              {phase === 'vote' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2.5 py-0.5 font-semibold">
                  Votes left: {votesRemaining} / {board.settings.votesPerUser}
                </span>
              )}
            </div>

            {/* Facilitator Participation Stats Bar */}
            {isFacilitator &&
              !isClosed &&
              (phase === 'checkin' || phase === 'write' || phase === 'vote') &&
              board.participantStats &&
              board.participantStats.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[var(--border)]/60 text-xs">
                  {phase === 'checkin' && (
                    <>
                      <span className="font-semibold text-[var(--text-muted)] shrink-0">
                        Check-in:{' '}
                        <span className="text-[var(--text)]">
                          {board.participantStats.filter((s) => s.checkedIn).length}/
                          {board.participantStats.length}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {board.participantStats.map((s) => (
                          <span
                            key={s.clientId}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                              s.checkedIn
                                ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: s.avatarColor }}
                            />
                            {s.name}
                            <span className="opacity-80">{s.checkedIn ? '✓' : '· waiting'}</span>
                          </span>
                        ))}
                      </div>
                    </>
                  )}

                  {phase === 'write' && (
                    <>
                      <span className="font-semibold text-[var(--text-muted)] shrink-0">
                        Write:{' '}
                        <span className="text-[var(--text)]">
                          {board.cards.length} {board.cards.length === 1 ? 'card' : 'cards'}
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {board.participantStats.map((s) => (
                          <span
                            key={s.clientId}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                              s.isWriting
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: s.avatarColor }}
                            />
                            {s.name}
                            {!board.settings.anonymous && (
                              <span className="opacity-80">
                                · {s.cardsCount} {s.cardsCount === 1 ? 'card' : 'cards'}
                              </span>
                            )}
                            {s.isWriting && (
                              <span className="text-emerald-600 dark:text-emerald-400">· typing…</span>
                            )}
                          </span>
                        ))}
                      </div>
                    </>
                  )}

                  {phase === 'vote' && (
                    <>
                      <span className="font-semibold text-[var(--text-muted)] shrink-0">
                        Voting:{' '}
                        <span className="text-[var(--text)]">
                          {board.participantStats.filter((s) => s.votesLeft === 0).length}/
                          {board.participantStats.length} done
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {board.participantStats.map((s) => (
                          <span
                            key={s.clientId}
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border ${
                              s.votesLeft === 0
                                ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                : s.votesUsed > 0
                                  ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                            }`}
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: s.avatarColor }}
                            />
                            {s.name}
                            <span className="opacity-85">
                              {s.votesLeft === 0
                                ? `✓ ${s.votesUsed}/${board.settings.votesPerUser}`
                                : `· ${s.votesLeft} left`}
                            </span>
                          </span>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
          </div>
        </div>
      </div>

      {/* Main Phase Content */}
      <div className="flex-1">
        {/* CHECK-IN */}
        {phase === 'checkin' && (
          <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-5">
              <h2 className="text-xl font-semibold">How did this period feel?</h2>
              <div className="grid grid-cols-5 gap-2 sm:gap-3">
                {MOOD_OPTIONS.map((opt) => {
                  const active = selectedMood === opt.rating;
                  return (
                    <button
                      key={opt.rating}
                      type="button"
                      disabled={isClosed}
                      onClick={() => handleSubmitMood(opt.rating)}
                      className={`rounded-xl border p-3 sm:p-4 flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 scale-105 shadow-sm'
                          : 'border-[var(--border)] bg-[var(--bg)] hover:border-blue-300'
                      }`}
                    >
                      <span className="text-3xl sm:text-4xl">{opt.emoji}</span>
                      <span className="text-xs font-medium">{opt.label}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">{opt.rating}/5</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex gap-2 max-w-md mx-auto">
                <input
                  type="text"
                  value={moodNote}
                  onChange={(e) => setMoodNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && selectedMood) {
                      handleSubmitMood(selectedMood, moodNote);
                    }
                  }}
                  placeholder="Optional one-line note..."
                  className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {selectedMood && (
                  <button
                    type="button"
                    onClick={() => handleSubmitMood(selectedMood, moodNote)}
                    className="rounded-lg bg-blue-600 text-white px-3 py-2 text-xs font-medium cursor-pointer"
                  >
                    Save note
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  Team Pulse ({board.moodRatings.length} responses)
                </h3>
                <div className="text-lg font-bold text-blue-600 dark:text-blue-400">
                  {avgMood ? `Average: ${avgMood} / 5` : 'Waiting for check-ins...'}
                </div>
              </div>
              {board.moodRatings.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {board.moodRatings.map((m) => (
                    <div
                      key={m.clientId}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 flex items-center gap-3"
                    >
                      <span className="text-2xl">{m.emoji}</span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">
                          {board.settings.anonymous ? 'Teammate' : m.userName}{' '}
                          <span className="text-xs text-[var(--text-muted)]">({m.rating}/5)</span>
                        </div>
                        {m.note && (
                          <div className="text-xs text-[var(--text-muted)] truncate">{m.note}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* WRITE / GROUP / VOTE */}
        {(phase === 'write' || phase === 'group' || phase === 'vote') && (
          <div className="max-w-[1600px] mx-auto px-4 py-5">
            <div
              className={`grid gap-4 items-start grid-cols-1 md:grid-cols-2 ${
                board.columns.length <= 2
                  ? 'lg:grid-cols-2'
                  : board.columns.length === 3
                    ? 'lg:grid-cols-3'
                    : 'lg:grid-cols-4'
              }`}
            >
              {board.columns.map((col) => {
                const style = COL_STYLES[col.color];
                const colGroups = board.groups.filter((g) => g.columnId === col.id);
                const ungroupedCards = board.cards.filter(
                  (c) => c.columnId === col.id && !c.groupId
                );
                const totalColCards = board.cards.filter((c) => c.columnId === col.id).length;

                return (
                  <div
                    key={col.id}
                    onDragOver={(e) => {
                      if (phase !== 'group' || !dragCardId) return;
                      e.preventDefault();
                      setDropTargetId(`col:${col.id}`);
                    }}
                    onDragLeave={() => {
                      if (dropTargetId === `col:${col.id}`) setDropTargetId(null);
                    }}
                    onDrop={(e) => {
                      if (phase !== 'group') return;
                      e.preventDefault();
                      const sourceId = e.dataTransfer.getData('text/plain') || dragCardId;
                      setDragCardId(null);
                      setDropTargetId(null);
                      if (sourceId) handleDropOnColumn(sourceId, col.id);
                    }}
                    className={`rounded-2xl border bg-[var(--surface)]/60 flex flex-col min-h-[420px] transition-all ${
                      dropTargetId === `col:${col.id}`
                        ? 'border-blue-500 ring-2 ring-blue-500/30'
                        : 'border-[var(--border)]'
                    }`}
                  >
                    <div className={`rounded-t-2xl border-b px-4 py-3 ${style.header}`}>
                      {editingColId === col.id && isFacilitator && !isClosed ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.accent}`} />
                            <input
                              type="text"
                              autoFocus
                              value={colNameDraft}
                              onChange={(e) => setColNameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveColumnEdit(col.id);
                                if (e.key === 'Escape') setEditingColId(null);
                              }}
                              className="flex-1 rounded border border-blue-500 bg-[var(--surface)] px-2 py-0.5 text-sm font-semibold focus:outline-none"
                            />
                          </div>
                          <input
                            type="text"
                            value={colPromptDraft}
                            onChange={(e) => setColPromptDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveColumnEdit(col.id);
                              if (e.key === 'Escape') setEditingColId(null);
                            }}
                            placeholder="Optional column prompt..."
                            className="w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingColId(null)}
                              className="px-2 py-0.5 text-[11px] rounded border border-[var(--border)] bg-[var(--surface)] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveColumnEdit(col.id)}
                              className="px-2 py-0.5 text-[11px] rounded bg-blue-600 text-white font-medium cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            {isFacilitator && !isClosed ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingColId(col.id);
                                  setColNameDraft(col.name);
                                  setColPromptDraft(col.prompt || '');
                                }}
                                title="Click to edit column name & prompt"
                                className="group/col flex items-center gap-2 text-left cursor-pointer min-w-0"
                              >
                                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${style.accent}`} />
                                <h2 className="font-semibold text-sm truncate group-hover/col:text-blue-600 dark:group-hover/col:text-blue-400">
                                  {col.name}
                                </h2>
                                <Edit3 className="w-3 h-3 text-[var(--text-muted)] opacity-0 group-hover/col:opacity-100 transition-opacity shrink-0" />
                              </button>
                            ) : (
                              <div className="flex items-center gap-2">
                                <span className={`w-2.5 h-2.5 rounded-full ${style.accent}`} />
                                <h2 className="font-semibold text-sm">{col.name}</h2>
                              </div>
                            )}
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${style.badge}`}>
                              {totalColCards}
                            </span>
                          </div>
                          {col.prompt && (
                            <p className="text-[11px] text-[var(--text-muted)] mt-1">{col.prompt}</p>
                          )}
                        </>
                      )}
                    </div>

                    {phase === 'write' && !isClosed && (
                      <div className="p-3 border-b border-[var(--border)]">
                        <textarea
                          rows={2}
                          value={drafts[col.id] || ''}
                          onChange={(e) => handleDraftChange(col.id, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              handleAddCard(col.id);
                            } else if (e.key === 'Escape') {
                              handleDraftChange(col.id, '');
                              (e.target as HTMLTextAreaElement).blur();
                            }
                          }}
                          placeholder="Add a card… (Enter to add, Esc to cancel)"
                          className="w-full resize-none rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        {(drafts[col.id] || '').trim() && (
                          <div className="mt-1.5 flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDraftChange(col.id, '')}
                              className="px-2 py-1 text-xs rounded border border-[var(--border)] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAddCard(col.id)}
                              className="px-2.5 py-1 text-xs rounded bg-blue-600 text-white font-medium cursor-pointer"
                            >
                              Add card
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="p-3 space-y-3 flex-1">
                      {colGroups.map((group) => {
                        const groupCards = board.cards.filter((c) => c.groupId === group.id);
                        const isGroupDrop = dropTargetId === `group:${group.id}`;
                        return (
                          <div
                            key={group.id}
                            onDragOver={(e) => {
                              if (phase !== 'group' || !dragCardId) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setDropTargetId(`group:${group.id}`);
                            }}
                            onDragLeave={() => {
                              if (dropTargetId === `group:${group.id}`) setDropTargetId(null);
                            }}
                            onDrop={(e) => {
                              if (phase !== 'group') return;
                              e.preventDefault();
                              e.stopPropagation();
                              const sourceId = e.dataTransfer.getData('text/plain') || dragCardId;
                              setDragCardId(null);
                              setDropTargetId(null);
                              if (sourceId) handleDropOnGroup(sourceId, group.id, col.id);
                            }}
                            className={`rounded-xl border-2 border-dashed p-2.5 space-y-2 bg-[var(--bg)]/80 transition-all ${
                              isGroupDrop
                                ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30'
                                : 'border-[var(--border)]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 px-1">
                              {editingGroupId === group.id ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingGroupTitle}
                                  onChange={(e) => setEditingGroupTitle(e.target.value)}
                                  onBlur={() => handleRenameGroup(group.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleRenameGroup(group.id);
                                    if (e.key === 'Escape') setEditingGroupId(null);
                                  }}
                                  className="flex-1 rounded border border-blue-500 bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold focus:outline-none"
                                />
                              ) : (
                                <button
                                  type="button"
                                  disabled={isClosed}
                                  onClick={() => {
                                    setEditingGroupId(group.id);
                                    setEditingGroupTitle(group.title);
                                  }}
                                  className="flex items-center gap-1.5 text-xs font-semibold text-left hover:text-blue-600 cursor-pointer truncate"
                                  title="Click to rename group"
                                >
                                  <Layers className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                                  <span className="truncate">{group.title}</span>
                                </button>
                              )}

                              <div className="flex items-center gap-1 shrink-0">
                                {renderVoteControl('group', group.id, group.voteCount, group.myVotes)}
                                {phase === 'group' && !isClosed && (
                                  <>
                                    {isFacilitator && groupCards.length >= 2 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          dispatch({ type: 'merge_group', groupId: group.id })
                                        }
                                        title="Merge cards in group"
                                        className="p-1 text-[var(--text-muted)] hover:text-blue-500 cursor-pointer"
                                      >
                                        <Merge className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        dispatch({ type: 'delete_group', groupId: group.id })
                                      }
                                      title="Ungroup"
                                      className="p-1 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="space-y-2">
                              {groupCards.map((c) => renderCard(c, col.color, true))}
                            </div>
                          </div>
                        );
                      })}

                      {ungroupedCards.map((card) => renderCard(card, col.color, false))}

                      {colGroups.length === 0 && ungroupedCards.length === 0 && (
                        <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                          No cards yet.
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* DISCUSS */}
        {phase === 'discuss' && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-4">
              {focusedItem ? (
                <div className="rounded-2xl border-2 border-blue-500 bg-[var(--surface)] p-6 shadow-sm space-y-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400">
                        <Target className="w-3.5 h-3.5" />
                        Focused for discussion · {focusedItem.columnName}
                      </div>
                      <h2 className="text-xl font-semibold leading-snug">{focusedItem.title}</h2>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-3 py-1 text-sm font-bold shrink-0">
                      <ThumbsUp className="w-4 h-4" />
                      {focusedItem.votes}
                    </span>
                  </div>

                  {focusedItem.type === 'group' && focusedItem.cards.length > 0 && (
                    <div className="space-y-2 border-t border-[var(--border)] pt-4">
                      <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Cards in this theme ({focusedItem.cards.length})
                      </div>
                      {focusedItem.cards.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
                        >
                          {c.text}
                        </div>
                      ))}
                    </div>
                  )}

                  {!isClosed && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!actionTitle.trim()) return;
                        dispatch({
                          type: 'add_action',
                          title: actionTitle.trim(),
                          ownerName: actionOwnerName.trim() || null,
                          sourceCardId:
                            focusedItem.type === 'card'
                              ? focusedItem.id
                              : focusedItem.cards[0]?.id || null,
                        });
                        setActionTitle('');
                        setActionOwnerName('');
                      }}
                      className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 space-y-2"
                    >
                      <div className="text-xs font-semibold text-[var(--text-muted)]">
                        Capture an action item from this topic
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={actionTitle}
                          onChange={(e) => setActionTitle(e.target.value)}
                          placeholder="Action item title..."
                          className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm"
                        />
                        <input
                          type="text"
                          value={actionOwnerName}
                          onChange={(e) => setActionOwnerName(e.target.value)}
                          placeholder="Owner (optional)"
                          className="sm:w-40 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-medium cursor-pointer"
                        >
                          + Action
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Live Actions captured during Discuss */}
                  {(() => {
                    const topicCardIds = new Set(
                      focusedItem.type === 'card'
                        ? [focusedItem.id]
                        : focusedItem.cards.map((c) => c.id)
                    );
                    const topicActions = board.actionItems.filter(
                      (a) => a.sourceCardId && topicCardIds.has(a.sourceCardId)
                    );
                    if (topicActions.length === 0 && board.actionItems.length === 0) return null;
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                            {topicActions.length > 0
                              ? `Actions for this topic (${topicActions.length})`
                              : `Actions captured (${board.actionItems.length})`}
                          </span>
                          {board.actionItems.length > topicActions.length && (
                            <span className="text-[var(--text-muted)]">
                              {board.actionItems.length} total across retro
                            </span>
                          )}
                        </div>
                        {topicActions.length > 0 && (
                          <div className="space-y-1.5">
                            {topicActions.map((a) => (
                              <div
                                key={a.id}
                                className="group/act flex items-center justify-between gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 px-3 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="font-medium text-[var(--text)]">{a.title}</span>
                                  {a.ownerName && (
                                    <span className="ml-2 text-[var(--text-muted)]">
                                      — {a.ownerName}
                                    </span>
                                  )}
                                </div>
                                {!isClosed && (
                                  <button
                                    type="button"
                                    onClick={() => dispatch({ type: 'delete_action', actionId: a.id })}
                                    title="Delete action"
                                    className="p-1 text-[var(--text-muted)] hover:text-rose-500 opacity-0 group-hover/act:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Discussion Notes */}
                  <div className="border-t border-[var(--border)] pt-4 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5" />
                      Discussion notes
                    </div>

                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {board.comments
                        .filter(
                          (c) => c.targetType === focusedItem.type && c.targetId === focusedItem.id
                        )
                        .map((c) => (
                          <div
                            key={c.id}
                            className="group/note rounded-lg bg-[var(--bg)] border border-[var(--border)] px-3 py-2 text-sm flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-xs text-blue-600 dark:text-blue-400">
                                {c.authorName}
                              </span>
                              <p className="mt-0.5 break-words">{c.text}</p>
                            </div>
                            {!isClosed && (
                              <button
                                type="button"
                                onClick={() => dispatch({ type: 'delete_comment', commentId: c.id })}
                                title="Delete note"
                                className="p-1 text-[var(--text-muted)] hover:text-rose-500 opacity-0 group-hover/note:opacity-100 focus:opacity-100 transition-opacity cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                    </div>

                    {!isClosed && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAddComment(focusedItem.type, focusedItem.id);
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          placeholder="Add a discussion note..."
                          className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </form>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
                  No cards to discuss.
                </div>
              )}
            </div>

            {/* Ranked Queue */}
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Sorted by votes ({discussItems.length})
              </div>
              <div className="space-y-2">
                {discussItems.map((it) => {
                  const isFocused =
                    focusedItem?.id === it.id && focusedItem?.type === it.type;
                  const noteCount = board.comments.filter(
                    (c) => c.targetType === it.type && c.targetId === it.id
                  ).length;
                  return (
                    <div
                      key={`${it.type}:${it.id}`}
                      onClick={() => isFacilitator && handleFocus(it.id, it.type)}
                      className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 transition-colors ${
                        isFocused
                          ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30'
                          : 'border-[var(--border)] bg-[var(--surface)] hover:border-blue-300'
                      } ${isFacilitator ? 'cursor-pointer' : ''}`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="text-sm font-medium line-clamp-2">{it.title}</div>
                        <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                          <span>{it.columnName}</span>
                          {it.type === 'group' && <span>· {it.cards.length} cards</span>}
                          {noteCount > 0 && <span>· {noteCount} notes</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2.5 py-0.5 text-xs font-semibold">
                          <ThumbsUp className="w-3 h-3" /> {it.votes}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ACTIONS & FINAL REVIEW */}
        {phase === 'actions' && (() => {
          const avgMood =
            board.moodRatings.length > 0
              ? (
                  board.moodRatings.reduce((acc, m) => acc + m.rating, 0) /
                  board.moodRatings.length
                ).toFixed(1)
              : null;
          const unassignedCount = board.actionItems.filter((a) => !a.ownerName?.trim()).length;
          const topTopics = discussItems.slice(0, 5);
          const cardById = new Map(board.cards.map((c) => [c.id, c]));

          return (
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Retro Overview & Recap */}
              <div className="lg:col-span-5 space-y-4">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Retro overview</h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {board.templateName}
                    </span>
                  </div>

                  {/* Key metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                      <div className="text-[11px] text-[var(--text-muted)]">Participants</div>
                      <div className="text-lg font-semibold mt-0.5">{board.presence.length}</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                      <div className="text-[11px] text-[var(--text-muted)]">Cards</div>
                      <div className="text-lg font-semibold mt-0.5">{board.cards.length}</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                      <div className="text-[11px] text-[var(--text-muted)]">Team mood</div>
                      <div className="text-lg font-semibold mt-0.5">
                        {avgMood ? `${avgMood} / 5` : '—'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
                      <div className="text-[11px] text-[var(--text-muted)]">Agreed actions</div>
                      <div className="text-lg font-semibold mt-0.5">{board.actionItems.length}</div>
                    </div>
                  </div>

                  {/* Column breakdown */}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {board.columns.map((col) => {
                      const count = board.cards.filter((c) => c.columnId === col.id).length;
                      const style = COL_STYLES[col.color] || COL_STYLES.slate;
                      return (
                        <span
                          key={col.id}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${style.badge}`}
                        >
                          <span>{col.name}</span>
                          <span className="opacity-75">· {count}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Top discussed themes & notes recap */}
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Top themes &amp; notes</h3>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {board.comments.length} note{board.comments.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  {topTopics.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">No cards in this retro yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {topTopics.map((it) => {
                        const notes = board.comments.filter(
                          (c) => c.targetType === it.type && c.targetId === it.id
                        );
                        return (
                          <div
                            key={`${it.type}:${it.id}`}
                            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-sm font-medium leading-snug">{it.title}</div>
                              <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 text-[11px] font-semibold shrink-0">
                                <ThumbsUp className="w-2.5 h-2.5" /> {it.votes}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {it.columnName}
                              {it.type === 'group' ? ` · ${it.cards.length} cards` : ''}
                            </div>
                            {notes.length > 0 && (
                              <div className="pt-1 border-t border-[var(--border)] space-y-1">
                                {notes.map((n) => (
                                  <div
                                    key={n.id}
                                    className="text-xs text-[var(--text-muted)] leading-snug"
                                  >
                                    <span className="font-medium text-[var(--text)]">
                                      {n.authorName}:
                                    </span>{' '}
                                    {n.text}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Agreed Action Items — Edit, Assign & Sign-off */}
              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold">
                        Agreed actions ({board.actionItems.length})
                      </h2>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Click any action to refine wording or assign an owner before closing.
                      </p>
                    </div>
                    {board.actionItems.length > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          unassignedCount === 0
                            ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {unassignedCount === 0
                          ? 'All assigned'
                          : `${unassignedCount} unassigned`}
                      </span>
                    )}
                  </div>

                  {board.actionItems.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] p-6 text-center text-xs text-[var(--text-muted)]">
                      No actions captured during Discuss yet. Add any agreed follow-ups below, or
                      close the retro as-is.
                    </div>
                  ) : (
                    <div className="divide-y divide-[var(--border)]">
                      {board.actionItems.map((a) => {
                        const isEditingAct = editingActionId === a.id;
                        const sourceCard = a.sourceCardId ? cardById.get(a.sourceCardId) : undefined;
                        if (isEditingAct) {
                          return (
                            <div key={a.id} className="py-3 space-y-2">
                              <input
                                type="text"
                                autoFocus
                                value={editingActionTitle}
                                onChange={(e) => setEditingActionTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveActionEdit(a.id);
                                  if (e.key === 'Escape') setEditingActionId(null);
                                }}
                                className="w-full rounded-lg border border-blue-500 bg-[var(--bg)] px-2.5 py-1.5 text-sm focus:outline-none"
                              />
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={editingActionOwner}
                                  onChange={(e) => setEditingActionOwner(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSaveActionEdit(a.id);
                                    if (e.key === 'Escape') setEditingActionId(null);
                                  }}
                                  placeholder="Owner (optional)"
                                  className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => setEditingActionId(null)}
                                  className="px-2 py-1 text-xs rounded border border-[var(--border)] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveActionEdit(a.id)}
                                  className="px-2.5 py-1 text-xs rounded bg-blue-600 text-white font-medium cursor-pointer"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div
                            key={a.id}
                            className="group/act py-3 flex items-start justify-between gap-3"
                          >
                            <button
                              type="button"
                              disabled={isClosed}
                              onClick={() => {
                                setEditingActionId(a.id);
                                setEditingActionTitle(a.title);
                                setEditingActionOwner(a.ownerName || '');
                              }}
                              title="Click to edit action or assign owner"
                              className="min-w-0 text-left flex-1 cursor-pointer space-y-1"
                            >
                              <div className="text-sm font-medium group-hover/act:text-blue-600 dark:group-hover/act:text-blue-400">
                                {a.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                {a.ownerName?.trim() ? (
                                  <span className="inline-flex items-center rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 text-[11px] font-medium">
                                    @{a.ownerName}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-[11px] font-medium">
                                    Needs owner
                                  </span>
                                )}
                                {sourceCard && (
                                  <span className="text-[11px] text-[var(--text-muted)] truncate max-w-xs">
                                    from “{sourceCard.text}”
                                  </span>
                                )}
                              </div>
                            </button>
                            {!isClosed && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingActionId(a.id);
                                    setEditingActionTitle(a.title);
                                    setEditingActionOwner(a.ownerName || '');
                                  }}
                                  title="Edit action"
                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dispatch({ type: 'delete_action', actionId: a.id })}
                                  title="Delete action"
                                  className="p-1 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Compact inline add for any final action */}
                  {!isClosed && (
                    <form
                      onSubmit={handleCreateAction}
                      className="pt-3 border-t border-[var(--border)] flex flex-col sm:flex-row gap-2"
                    >
                      <input
                        type="text"
                        required
                        value={actionTitle}
                        onChange={(e) => setActionTitle(e.target.value)}
                        placeholder="Add a final action item..."
                        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <input
                        type="text"
                        value={actionOwnerName}
                        onChange={(e) => setActionOwnerName(e.target.value)}
                        placeholder="Owner (optional)"
                        className="sm:w-40 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-medium shrink-0 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        Add
                      </button>
                    </form>
                  )}
                </div>

                {/* Facilitator close & export CTA */}
                {isFacilitator && !isClosed && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold">Ready to wrap up?</div>
                      <div className="text-xs text-[var(--text-muted)]">
                        Closing locks the board for everyone and generates the downloadable Markdown
                        summary.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSetPhase('close')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-sm font-medium cursor-pointer shrink-0"
                    >
                      <Check className="w-4 h-4" />
                      Close retro &amp; export
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* CLOSE */}
        {phase === 'close' && board.summary && <CloseSummaryView summary={board.summary} />}
      </div>
    </div>
  );
}
