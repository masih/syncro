import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Download,
  FileText,
  Moon,
  Sun,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { downloadMarkdownFile, saveFacilitatorIdentity, saveHostedRoomData } from '../storage';
import { createRoom } from '../roomEngine';
import { generateFacilitatorIdentity, generateRoomKey } from '../pqCrypto';
import { getDefaultCrdtFlag } from '../crdtRoom';
import { BUILTIN_TEMPLATES, type SavedRetroOutcome } from '../../shared/types';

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
  const [periodType, setPeriodType] = useState<'quarter' | 'month' | 'cycle' | 'custom'>('quarter');
  const defaultQuarter = () => {
    const now = new Date();
    const q = Math.floor(now.getMonth() / 3) + 1;
    return `Q${q} ${now.getFullYear()}`;
  };
  const [periodLabel, setPeriodLabel] = useState(defaultQuarter);
  const [topic, setTopic] = useState('');
  const [templateId, setTemplateId] = useState(BUILTIN_TEMPLATES[0].id);
  const [anonymous, setAnonymous] = useState(false);
  const [includeCheckin, setIncludeCheckin] = useState(true);
  const [crdtEnabled, setCrdtEnabled] = useState<boolean>(getDefaultCrdtFlag);
  const [votesPerUser, setVotesPerUser] = useState(3);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handlePeriodChange = (next: 'quarter' | 'month' | 'cycle' | 'custom') => {
    setPeriodType(next);
    const now = new Date();
    if (next === 'quarter') {
      const q = Math.floor(now.getMonth() / 3) + 1;
      setPeriodLabel(`Q${q} ${now.getFullYear()}`);
    } else if (next === 'month') {
      setPeriodLabel(now.toLocaleString('en-US', { month: 'short', year: 'numeric' }));
    } else if (next === 'cycle') {
      setPeriodLabel('Cycle 1');
    } else {
      setPeriodLabel('');
    }
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = [periodLabel.trim(), topic.trim()].filter(Boolean).join(' — ');
    if (!title) return;
    const room = createRoom({
      title,
      date: new Date().toISOString().slice(0, 10),
      templateId,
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

            <button
              type="button"
              onClick={onToggleDark}
              title={dark ? 'Light mode' : 'Dark mode'}
              className="p-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)] cursor-pointer"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-8">
        {/* Start New Retro */}
        <form
          onSubmit={handleStart}
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm space-y-5"
        >
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Start a live retrospective</h1>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Pure-browser live board (PQ-safe E2E WSS relays + commit-reveal blind cards/votes, no backend). Save or copy the Markdown outcome when done.
            </p>
          </div>

          {/* Cadence + Topic */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-[var(--text-muted)]">Period & title</label>
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-0.5 text-xs">
                {(
                  [
                    { id: 'quarter', label: 'Quarter' },
                    { id: 'month', label: 'Month' },
                    { id: 'cycle', label: 'Cycle' },
                    { id: 'custom', label: 'Custom' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handlePeriodChange(opt.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      periodType === opt.id
                        ? 'bg-blue-600 text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required={!topic.trim()}
                value={periodLabel}
                onChange={(e) => setPeriodLabel(e.target.value)}
                placeholder={
                  periodType === 'quarter'
                    ? 'Q4 2026'
                    : periodType === 'month'
                      ? 'Dec 2026'
                      : periodType === 'cycle'
                        ? 'Cycle 1'
                        : 'Period or title...'
                }
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Focus / topic (optional)"
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Template */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[var(--text-muted)]">Template</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {BUILTIN_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setTemplateId(tpl.id)}
                  className={`text-left rounded-lg border p-3 transition-colors cursor-pointer ${
                    templateId === tpl.id
                      ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-[var(--border)] bg-[var(--bg)] hover:border-blue-300'
                  }`}
                >
                  <div className="text-sm font-medium">{tpl.name}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {tpl.description}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => setAnonymous(e.target.checked)}
                className="rounded"
              />
              <div>
                <div className="text-xs font-medium">Anonymous cards</div>
                <div className="text-[11px] text-[var(--text-muted)]">Hide authors</div>
              </div>
            </label>

            <label className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCheckin}
                onChange={(e) => setIncludeCheckin(e.target.checked)}
                className="rounded"
              />
              <div>
                <div className="text-xs font-medium">Include check-in</div>
                <div className="text-[11px] text-[var(--text-muted)]">1–5 mood pulse</div>
              </div>
            </label>

            <label className="flex items-center gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={crdtEnabled}
                onChange={(e) => setCrdtEnabled(e.target.checked)}
                className="rounded"
              />
              <div>
                <div className="text-xs font-medium">CRDT peer sync</div>
                <div className="text-[11px] text-[var(--text-muted)]">Survives host reload</div>
              </div>
            </label>

            <div className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <div>
                <div className="text-xs font-medium">Votes / person</div>
                <div className="text-[11px] text-[var(--text-muted)]">Stackable</div>
              </div>
              <input
                type="number"
                min={1}
                max={10}
                value={votesPerUser}
                onChange={(e) => setVotesPerUser(Math.max(1, Math.min(10, Number(e.target.value) || 3)))}
                className="w-14 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-sm text-center"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white py-2.5 text-sm font-medium transition-colors cursor-pointer"
          >
            Start retrospective as Facilitator
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        {/* Browser-saved outcomes */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Saved outcomes in this browser ({savedOutcomes.length})
            </h2>
          </div>

          {savedOutcomes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] p-8 text-center text-xs text-[var(--text-muted)]">
              Closed retrospectives are automatically saved here in your browser so you can copy or download them as Markdown anytime.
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
