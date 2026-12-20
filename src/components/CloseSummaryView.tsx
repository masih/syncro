import { useState } from 'react';
import {
  Check,
  CheckSquare,
  Code,
  Download,
  FileText,
  MessageSquare,
  Smile,
  ThumbsUp,
  Users,
} from 'lucide-react';
import { downloadMarkdownFile } from '../storage';
import { formatSummaryMarkdown, type RetroSummary } from '../../shared/types';

interface CloseSummaryViewProps {
  summary: RetroSummary;
}

export function CloseSummaryView({ summary }: CloseSummaryViewProps) {
  const [copiedMd, setCopiedMd] = useState(false);
  const [showRawMd, setShowRawMd] = useState(false);
  const markdown = formatSummaryMarkdown(summary);

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(markdown).catch(() => {});
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 2000);
  };

  const handleDownloadMarkdown = () => {
    downloadMarkdownFile(summary.title, summary.date, markdown);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Export bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div>
          <h2 className="text-base font-semibold">Retrospective closed & saved in your browser</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Copy or download the Markdown summary to paste into Linear or your docs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRawMd((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition-colors ${
              showRawMd
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400'
                : 'border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)]'
            }`}
          >
            <Code className="w-3.5 h-3.5" />
            {showRawMd ? 'Formatted view' : 'Raw Markdown'}
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-medium cursor-pointer"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
            {copiedMd ? 'Copied Markdown!' : 'Copy Markdown'}
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-2)] px-3.5 py-2 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download .md
          </button>
        </div>
      </div>

      {showRawMd ? (
        <pre className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 text-xs font-mono whitespace-pre-wrap overflow-x-auto leading-relaxed">
          {markdown}
        </pre>
      ) : (
      /* Summary Body */
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 space-y-6">
        <div className="border-b border-[var(--border)] pb-4">
          <div className="text-xs font-medium text-blue-600 dark:text-blue-400">
            {summary.templateName}
          </div>
          <h1 className="text-2xl font-semibold mt-1">{summary.title}</h1>
          <div className="text-xs text-[var(--text-muted)] mt-1">{summary.date}</div>
        </div>

        {/* Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-lg bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> Participation
            </div>
            <div className="text-xl font-semibold mt-0.5">{summary.participantCount}</div>
          </div>
          <div className="rounded-lg bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <Smile className="w-3.5 h-3.5" /> Avg Mood
            </div>
            <div className="text-xl font-semibold mt-0.5">
              {summary.averageMood !== null ? `${summary.averageMood} / 5` : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <MessageSquare className="w-3.5 h-3.5" /> Cards
            </div>
            <div className="text-xl font-semibold mt-0.5">{summary.cardCount}</div>
          </div>
          <div className="rounded-lg bg-[var(--bg)] border border-[var(--border)] p-3">
            <div className="text-xs text-[var(--text-muted)] flex items-center gap-1">
              <CheckSquare className="w-3.5 h-3.5" /> Actions
            </div>
            <div className="text-xl font-semibold mt-0.5">{summary.actionItems.length}</div>
          </div>
        </div>

        {/* Action Items */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Action items ({summary.actionItems.length})
          </h3>
          {summary.actionItems.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No action items created.</p>
          ) : (
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
              {summary.actionItems.map((a) => (
                <div key={a.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{a.title}</span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {a.ownerName ? `Owner: ${a.ownerName}` : 'Unassigned'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Top Themes */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Top themes & discussion notes
          </h3>
          {summary.topThemes.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No cards were added in this retro.</p>
          ) : (
            <div className="space-y-3">
              {summary.topThemes.map((t) => (
                <div
                  key={t.id}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-medium text-sm">{t.title}</div>
                      <div className="text-xs text-[var(--text-muted)]">{t.columnName}</div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2.5 py-0.5 text-xs font-semibold shrink-0">
                      <ThumbsUp className="w-3 h-3" /> {t.votes}
                    </span>
                  </div>
                  {t.type === 'group' && t.cards.length > 0 && (
                    <ul className="list-disc pl-5 text-xs text-[var(--text-muted)] space-y-1">
                      {t.cards.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  )}
                  {t.notes.length > 0 && (
                    <div className="border-t border-[var(--border)] pt-2 space-y-1">
                      {t.notes.map((n, idx) => (
                        <div key={idx} className="text-xs">
                          <span className="font-semibold">{n.authorName}:</span>{' '}
                          <span className="text-[var(--text-muted)]">{n.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
