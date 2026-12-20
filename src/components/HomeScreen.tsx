import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Download,
  FileText,
  Minus,
  Plus,
  SlidersHorizontal,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { downloadMarkdownFile, saveFacilitatorIdentity, saveHostedRoomData } from '../storage';
import { createRoom } from '../roomEngine';
import { generateFacilitatorIdentity, generateRoomKey } from '../pqCrypto';
import { getDefaultCrdtFlag } from '../crdtRoom';
import {
  BUILTIN_TEMPLATES,
  COLUMN_COLORS,
  type ColumnColor,
  type SavedRetroOutcome,
  type TemplateColumn,
} from '../../shared/types';
import { ThemeToggle } from './ThemeToggle';

interface HomeScreenProps {
  displayName: string;
  onChangeName: (name: string) => void;
  dark: boolean;
  onToggleDark: () => void;
  savedOutcomes: SavedRetroOutcome[];
  onOpenRoom: (roomId: string, roomKey: string, facFingerprint: string, crdtEnabled: boolean) => void;
  onViewOutcome: (outcome: SavedRetroOutcome) => void;
  onDeleteOutcome: (id: string) => void;
}

const COLOR_DOT: Record<ColumnColor, string> = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  rose: 'bg-rose-500',
  violet: 'bg-violet-500',
  slate: 'bg-slate-500',
};

function defaultTitleFor(preset: 'quarter' | 'month' | 'cycle'): string {
  const now = new Date();
  if (preset === 'quarter') {
    const q = Math.floor(now.getMonth() / 3) + 1;
    return `Q${q} ${now.getFullYear()}`;
  }
  if (preset === 'month') {
    return now.toLocaleString('en-US', { month: 'short', year: 'numeric' });
  }
  return 'Cycle 1';
}

export function HomeScreen({
  displayName,
  onChangeName,
  dark,
  onToggleDark,
  savedOutcomes,
  onOpenRoom,
  onViewOutcome,
  onDeleteOutcome,
}: HomeScreenProps) {
  const [title, setTitle] = useState(() => defaultTitleFor('quarter'));
  const [templateId, setTemplateId] = useState(BUILTIN_TEMPLATES[0].id);
  const [customizingCols, setCustomizingCols] = useState(false);
  const [customColumns, setCustomColumns] = useState<TemplateColumn[]>(() =>
    BUILTIN_TEMPLATES[0].columns.map((c) => ({ ...c }))
  );
  const [anonymous, setAnonymous] = useState(false);
  const [includeCheckin, setIncludeCheckin] = useState(true);
  const [votesPerUser, setVotesPerUser] = useState(3);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const crdtEnabled = getDefaultCrdtFlag();

  const handleSelectTemplate = (id: string) => {
    setTemplateId(id);
    const found = BUILTIN_TEMPLATES.find((t) => t.id === id);
    if (found) {
      setCustomColumns(found.columns.map((c) => ({ ...c })));
    }
  };

  const updateCustomCol = (idx: number, patch: Partial<TemplateColumn>) => {
    setCustomColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const cycleColColor = (idx: number) => {
    setCustomColumns((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const nextIdx = (COLUMN_COLORS.indexOf(c.color) + 1) % COLUMN_COLORS.length;
        return { ...c, color: COLUMN_COLORS[nextIdx] };
      })
    );
  };

  const addCustomCol = () => {
    if (customColumns.length >= 5) return;
    const nextColor = COLUMN_COLORS[customColumns.length % COLUMN_COLORS.length];
    setCustomColumns((prev) => [...prev, { name: 'New column', color: nextColor, prompt: '' }]);
  };

  const removeCustomCol = (idx: number) => {
    if (customColumns.length <= 2) return;
    setCustomColumns((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    const room = createRoom({
      title: cleanTitle,
      date: new Date().toISOString().slice(0, 10),
      templateId,
      customColumns: customizingCols ? customColumns : undefined,
      anonymous,
      includeCheckin,
      votesPerUser,
      crdtEnabled,
    });
    const facId = await generateFacilitatorIdentity();
    saveFacilitatorIdentity(room.id, facId);
    saveHostedRoomData(room.id, JSON.stringify(room));
    onOpenRoom(room.id, generateRoomKey(), facId.fingerprint, crdtEnabled);
  };

  const handleCopyMd = async (o: SavedRetroOutcome) => {
    await navigator.clipboard.writeText(o.markdown).catch(() => {});
    setCopiedId(o.id);
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)]">
      {/* Minimal Header */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-semibold text-base tracking-tight">
            <span className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-sm">
              S
            </span>
            Syncro
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5">
              <UserIcon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                value={displayName}
                onChange={(e) => onChangeName(e.target.value)}
                placeholder="Your name (optional)"
                aria-label="Your name (optional)"
                className="w-32 sm:w-40 bg-transparent text-xs focus:outline-none placeholder:text-[var(--text-muted)]"
              />
            </div>

            <ThemeToggle dark={dark} onToggle={onToggleDark} />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Start New Retro */}
        <form
          onSubmit={handleStart}
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm space-y-6"
        >
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Start a live retrospective</h1>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              End-to-end encrypted, pure-browser board. Share the link, run the retro, export Markdown.
            </p>
          </div>

          {/* Single Title + Quick Presets */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="retro-title" className="text-xs font-medium text-[var(--text-muted)]">
                Title
              </label>
              <div className="inline-flex items-center gap-1 text-[11px]">
                {(['quarter', 'month', 'cycle'] as const).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTitle(defaultTitleFor(preset))}
                    className="px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)] hover:border-blue-400 transition-colors cursor-pointer capitalize"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
            <input
              id="retro-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Q4 2026 — Platform Engineering"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Template Picker + Inline Column Customization */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[var(--text-muted)]">Template</label>
              <button
                type="button"
                onClick={() => setCustomizingCols((v) => !v)}
                className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                  customizingCols
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                    : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {customizingCols ? 'Done customizing' : 'Customize columns'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {BUILTIN_TEMPLATES.map((tpl) => {
                const selected = templateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl.id)}
                    className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                      selected
                        ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30 ring-1 ring-blue-500/30'
                        : 'border-[var(--border)] bg-[var(--bg)] hover:border-blue-300 dark:hover:border-blue-700'
                    }`}
                  >
                    <div className="text-sm font-medium">{tpl.name}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {tpl.description}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tpl.columns.map((c, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] bg-[var(--surface)] border border-[var(--border)] rounded-full px-2 py-0.5"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${COLOR_DOT[c.color]}`} />
                          {c.name}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            {customizingCols && (
              <div className="rounded-xl border border-blue-500/30 bg-[var(--bg)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    Columns for this retro ({customColumns.length}) — click dot to change color
                  </span>
                  {customColumns.length < 5 && (
                    <button
                      type="button"
                      onClick={addCustomCol}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add column
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {customColumns.map((col, idx) => (
                    <div key={idx} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <div className="flex items-center gap-2 sm:w-44 shrink-0">
                        <button
                          type="button"
                          onClick={() => cycleColColor(idx)}
                          title="Cycle column color"
                          className={`w-5 h-5 rounded-full shrink-0 ${COLOR_DOT[col.color]} ring-2 ring-[var(--surface)] cursor-pointer hover:scale-110 transition-transform`}
                        />
                        <input
                          type="text"
                          value={col.name}
                          onChange={(e) => updateCustomCol(idx, { name: e.target.value })}
                          placeholder="Column name"
                          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <input
                        type="text"
                        value={col.prompt}
                        onChange={(e) => updateCustomCol(idx, { prompt: e.target.value })}
                        placeholder="Optional prompt shown under the column header..."
                        className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      {customColumns.length > 2 && (
                        <button
                          type="button"
                          onClick={() => removeCustomCol(idx)}
                          title="Remove column"
                          className="p-1.5 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer self-end sm:self-center"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Streamlined Options Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[var(--border)]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAnonymous((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  anonymous
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    anonymous ? 'bg-blue-500' : 'bg-[var(--border)]'
                  }`}
                />
                Anonymous cards
              </button>

              <button
                type="button"
                onClick={() => setIncludeCheckin((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  includeCheckin
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    includeCheckin ? 'bg-blue-500' : 'bg-[var(--border)]'
                  }`}
                />
                Mood check-in
              </button>
            </div>

            <div className="inline-flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)] font-medium">Votes / person</span>
              <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setVotesPerUser((v) => Math.max(1, v - 1))}
                  disabled={votesPerUser <= 1}
                  className="px-2 py-1.5 hover:bg-[var(--surface-2)] disabled:opacity-30 cursor-pointer"
                  aria-label="Decrease votes per person"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="px-2.5 font-semibold tabular-nums">{votesPerUser}</span>
                <button
                  type="button"
                  onClick={() => setVotesPerUser((v) => Math.min(10, v + 1))}
                  disabled={votesPerUser >= 10}
                  className="px-2 py-1.5 hover:bg-[var(--surface-2)] disabled:opacity-30 cursor-pointer"
                  aria-label="Increase votes per person"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white py-2.5 text-sm font-medium transition-colors cursor-pointer shadow-xs"
          >
            Start retrospective as Facilitator
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        {/* Browser-saved outcomes */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Saved outcomes ({savedOutcomes.length})
            </h2>
          </div>

          {savedOutcomes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--text-muted)]">
              Closed retrospectives are saved locally in your browser for instant Markdown export.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              {savedOutcomes.map((o) => (
                <div
                  key={o.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onViewOutcome(o)}
                    className="text-left min-w-0 flex-1 cursor-pointer group"
                  >
                    <div className="text-sm font-semibold group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate">
                      {o.title}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] mt-0.5">
                      {o.date} · {o.templateName} · {o.summary.cardCount} cards ·{' '}
                      {o.summary.actionItems.length} actions
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopyMd(o)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      {copiedId === o.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" />
                      )}
                      {copiedId === o.id ? 'Copied' : 'Copy MD'}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadMarkdownFile(o.title, o.date, o.markdown)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      .md
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteOutcome(o.id)}
                      title="Remove from browser"
                      className="p-1.5 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
