export type RetroPhase =
  | 'checkin'
  | 'write'
  | 'group'
  | 'vote'
  | 'discuss'
  | 'actions'
  | 'close';

export const RETRO_PHASES: {
  id: RetroPhase;
  label: string;
  shortLabel: string;
  helper: string;
}[] = [
  {
    id: 'checkin',
    label: 'Check-in',
    shortLabel: 'Check-in',
    helper: 'Rate how this period felt from 1 to 5 to take the team pulse.',
  },
  {
    id: 'write',
    label: 'Write',
    shortLabel: 'Write',
    helper: 'Add cards to each column. Other people’s cards stay blurred until the facilitator reveals them.',
  },
  {
    id: 'group',
    label: 'Group',
    shortLabel: 'Group',
    helper: 'Drag cards onto each other to cluster related feedback, and name each group.',
  },
  {
    id: 'vote',
    label: 'Vote',
    shortLabel: 'Vote',
    helper: 'Spend your votes on the topics that matter most (stackable). Totals stay hidden until voting ends.',
  },
  {
    id: 'discuss',
    label: 'Discuss',
    shortLabel: 'Discuss',
    helper: 'Items are sorted by votes. The facilitator focuses one topic at a time while anyone adds notes.',
  },
  {
    id: 'actions',
    label: 'Actions & Review',
    shortLabel: 'Actions',
    helper: 'Review the retro summary, finalize owners on agreed actions, and edit or add any last follow-ups before closing.',
  },
  {
    id: 'close',
    label: 'Close',
    shortLabel: 'Close',
    helper: 'Retro is read-only and saved in your browser. Copy or download the Markdown summary.',
  },
];

import rawTemplates from '../templates/retro-templates.json';

export const COLUMN_COLORS = ['emerald', 'amber', 'sky', 'rose', 'violet', 'slate'] as const;
export type ColumnColor = (typeof COLUMN_COLORS)[number];

export interface TemplateColumn {
  name: string;
  color: ColumnColor;
  prompt: string;
}

export interface RetroTemplate {
  id: string;
  name: string;
  description: string;
  columns: TemplateColumn[];
}

const VALID_COLORS = new Set<string>(COLUMN_COLORS);

function normalizeColor(c: string): ColumnColor {
  return VALID_COLORS.has(c) ? (c as ColumnColor) : 'slate';
}

export const BUILTIN_TEMPLATES: RetroTemplate[] = (
  rawTemplates as {
    id: string;
    name: string;
    description: string;
    columns: { name: string; color: string; prompt: string }[];
  }[]
).map((tpl) => ({
  id: tpl.id,
  name: tpl.name,
  description: tpl.description,
  columns: tpl.columns.map((col) => ({
    name: col.name,
    color: normalizeColor(col.color),
    prompt: col.prompt,
  })),
}));

export interface RetroSettings {
  anonymous: boolean;
  votesPerUser: number;
  includeCheckin: boolean;
  cardsRevealed: boolean;
  votesRevealed: boolean;
  crdtEnabled?: boolean;
}

export interface TimerState {
  durationSec: number;
  remainingSec: number;
  running: boolean;
  endAt: number | null;
}

export interface Column {
  id: string;
  name: string;
  color: ColumnColor;
  prompt: string;
}

export interface Card {
  id: string;
  columnId: string;
  groupId: string | null;
  text: string;
  hidden: boolean;
  isMine: boolean;
  authorName: string | null;
  authorColor: string | null;
  reactions: Record<string, string[]>;
  voteCount: number | null;
  myVotes: number;
}

export interface CardGroup {
  id: string;
  columnId: string;
  title: string;
  voteCount: number | null;
  myVotes: number;
}

export interface Comment {
  id: string;
  targetType: 'card' | 'group';
  targetId: string;
  authorName: string;
  text: string;
  createdAt: string;
}

export interface ActionItem {
  id: string;
  title: string;
  ownerName: string | null;
  sourceCardId: string | null;
}

export interface MoodRating {
  clientId: string;
  userName: string;
  rating: number;
  emoji: string;
  note: string;
}

export interface PresenceUser {
  clientId: string;
  name: string;
  avatarColor: string;
  role: 'facilitator' | 'participant';
  isWriting: boolean;
}

export interface ParticipantStat {
  clientId: string;
  name: string;
  avatarColor: string;
  role: 'facilitator' | 'participant';
  checkedIn: boolean;
  cardsCount: number;
  votesUsed: number;
  votesLeft: number;
  isWriting: boolean;
}

export interface RetroSummary {
  generatedAt: string;
  title: string;
  date: string;
  templateName: string;
  participantCount: number;
  cardCount: number;
  averageMood: number | null;
  moodCount: number;
  moodNotes: { emoji: string; rating: number; note: string }[];
  topThemes: {
    id: string;
    type: 'card' | 'group';
    title: string;
    columnName: string;
    votes: number;
    cards: string[];
    notes: { authorName: string; text: string }[];
  }[];
  boardByColumn: {
    columnName: string;
    groups: { title: string; cards: string[] }[];
    ungrouped: string[];
  }[];
  actionItems: {
    id: string;
    title: string;
    ownerName: string | null;
  }[];
}

export interface RetroBoardState {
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
  myRole: 'facilitator' | 'participant';
  myVotesUsed: number;
  columns: Column[];
  groups: CardGroup[];
  cards: Card[];
  comments: Comment[];
  actionItems: ActionItem[];
  moodRatings: MoodRating[];
  presence: PresenceUser[];
  participantStats: ParticipantStat[];
}

export interface SavedRetroOutcome {
  id: string;
  title: string;
  date: string;
  templateName: string;
  savedAt: string;
  summary: RetroSummary;
  markdown: string;
}

export function formatSummaryMarkdown(summary: RetroSummary): string {
  const lines: string[] = [
    `# ${summary.title} — Retrospective`,
    '',
    `**Date:** ${summary.date} · **Template:** ${summary.templateName}`,
    `**Participants:** ${summary.participantCount} · **Cards:** ${summary.cardCount} · **Avg Mood:** ${
      summary.averageMood !== null
        ? `${summary.averageMood} / 5 (${summary.moodCount} responses)`
        : 'Not recorded'
    }`,
    '',
  ];

  if (summary.moodNotes.length > 0) {
    lines.push('## Check-in Notes', '');
    for (const m of summary.moodNotes) {
      lines.push(`- ${m.emoji} (${m.rating}/5) ${m.note}`);
    }
    lines.push('');
  }

  lines.push('## Action Items', '');
  if (summary.actionItems.length === 0) {
    lines.push('_No action items created._', '');
  } else {
    for (const a of summary.actionItems) {
      const owner = a.ownerName ? ` — **${a.ownerName}**` : '';
      lines.push(`- [ ] ${a.title}${owner}`);
    }
    lines.push('');
  }

  lines.push('## Top Themes & Discussion', '');
  if (summary.topThemes.length === 0) {
    lines.push('_No cards recorded._', '');
  } else {
    for (const theme of summary.topThemes) {
      lines.push(
        `### ${theme.title} (${theme.votes} ${theme.votes === 1 ? 'vote' : 'votes'} · ${theme.columnName})`
      );
      if (theme.type === 'group' && theme.cards.length > 0) {
        for (const card of theme.cards) {
          lines.push(`- ${card}`);
        }
      }
      if (theme.notes.length > 0) {
        lines.push('', '**Discussion notes:**');
        for (const note of theme.notes) {
          lines.push(`- **${note.authorName}:** ${note.text}`);
        }
      }
      lines.push('');
    }
  }

  if (summary.boardByColumn.length > 0) {
    lines.push('## Full Board', '');
    for (const col of summary.boardByColumn) {
      if (col.groups.length === 0 && col.ungrouped.length === 0) continue;
      lines.push(`### ${col.columnName}`);
      for (const g of col.groups) {
        lines.push(`- **${g.title}**`);
        for (const c of g.cards) {
          lines.push(`  - ${c}`);
        }
      }
      for (const c of col.ungrouped) {
        lines.push(`- ${c}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n').trimEnd() + '\n';
}
