import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Users } from 'lucide-react';
import {
  deleteSavedOutcome,
  getSavedOutcomes,
  getStoredName,
  isHostedRoom,
  setStoredName,
} from './storage';
import { HomeScreen } from './components/HomeScreen';
import { RetroBoard } from './components/RetroBoard';
import { CloseSummaryView } from './components/CloseSummaryView';
import { ThemeToggle } from './components/ThemeToggle';
import type { SavedRetroOutcome } from '../shared/types';

type Route =
  | { view: 'home' }
  | {
      view: 'room';
      roomId: string;
      roomKey: string;
      facilitatorFingerprint?: string;
      crdtEnabled?: boolean;
    }
  | { view: 'saved'; outcomeId: string };

function parseHashRoute(): Route {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  const [pathPart, queryPart] = hash.split('?');
  const roomMatch = pathPart.match(/^\/r\/([^/?#]+)(?:\/([^/?#]+))?/);
  if (roomMatch) {
    const params = new URLSearchParams(queryPart || '');
    const crdtParam = params.get('crdt');
    const crdtEnabled =
      crdtParam === '0' || crdtParam === 'false'
        ? false
        : crdtParam === '1' || crdtParam === 'true'
          ? true
          : undefined;
    const facilitatorFingerprint = params.get('fp') || undefined;
    return {
      view: 'room',
      roomId: roomMatch[1],
      roomKey: roomMatch[2] || '',
      facilitatorFingerprint,
      crdtEnabled,
    };
  }
  const savedMatch = pathPart.match(/^\/saved\/([^/?#]+)/);
  if (savedMatch) return { view: 'saved', outcomeId: savedMatch[1] };
  return { view: 'home' };
}

export function App() {
  const [route, setRoute] = useState<Route>(parseHashRoute);
  const [displayName, setDisplayName] = useState<string>(getStoredName);
  const [savedOutcomes, setSavedOutcomes] = useState<SavedRetroOutcome[]>(getSavedOutcomes);
  const [joinedRooms, setJoinedRooms] = useState<Record<string, boolean>>({});

  const [dark, setDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('syncro_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    try {
      localStorage.setItem('syncro_theme', dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [dark]);

  useEffect(() => {
    const onHashChange = () => setRoute(parseHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((hashPath: string) => {
    window.location.hash = hashPath;
    setRoute(parseHashRoute());
  }, []);

  const handleChangeName = useCallback((next: string) => {
    setDisplayName(next);
    setStoredName(next);
  }, []);

  const handleSavedOutcome = useCallback((outcome: SavedRetroOutcome) => {
    setSavedOutcomes((prev) => [outcome, ...prev.filter((x) => x.id !== outcome.id)].slice(0, 50));
  }, []);

  const handleDeleteOutcome = useCallback((id: string) => {
    setSavedOutcomes(deleteSavedOutcome(id));
  }, []);

  const toggleDark = useCallback(() => setDark((d) => !d), []);

  if (route.view === 'saved') {
    const found = savedOutcomes.find((o) => o.id === route.outcomeId);
    if (!found) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)] relative">
          <div className="absolute top-4 right-4">
            <ThemeToggle dark={dark} onToggle={toggleDark} />
          </div>
          <div className="text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              Saved outcome not found in this browser.
            </p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="rounded-lg bg-blue-600 text-white px-4 py-2 text-sm font-medium cursor-pointer"
            >
              Back to Syncro
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <div className="border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => navigate('/')}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--surface-2)] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Home
              </button>
              <span className="text-sm font-semibold truncate">{found.title}</span>
            </div>
            <ThemeToggle dark={dark} onToggle={toggleDark} />
          </div>
        </div>
        <CloseSummaryView summary={found.summary} />
      </div>
    );
  }

  if (route.view === 'room') {
    const hosting = isHostedRoom(route.roomId);
    const needsJoinPrompt = !hosting && !joinedRooms[route.roomId];

    if (needsJoinPrompt) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)] relative">
          <div className="absolute top-4 right-4">
            <ThemeToggle dark={dark} onToggle={toggleDark} />
          </div>
          <div className="max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm space-y-5">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                <Users className="w-3.5 h-3.5" />
                Live retrospective invite
              </div>
              <h1 className="text-xl font-semibold">Join retrospective</h1>
              <p className="text-xs text-[var(--text-muted)]">
                End-to-end encrypted live board. No account required.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setJoinedRooms((prev) => ({ ...prev, [route.roomId]: true }));
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">
                  Your name (optional)
                </label>
                <input
                  type="text"
                  autoFocus
                  value={displayName}
                  onChange={(e) => handleChangeName(e.target.value)}
                  placeholder="Leave blank to join as Anonymous"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <button
                type="submit"
                className="w-full flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 text-sm font-medium cursor-pointer"
              >
                Join as Participant
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      );
    }

    return (
      <RetroBoard
        roomId={route.roomId}
        roomKey={route.roomKey}
        facilitatorFingerprint={route.facilitatorFingerprint}
        crdtEnabled={route.crdtEnabled}
        displayName={displayName}
        onChangeName={handleChangeName}
        dark={dark}
        onToggleDark={toggleDark}
        onBack={() => navigate('/')}
        onSavedOutcome={handleSavedOutcome}
      />
    );
  }

  return (
    <HomeScreen
      displayName={displayName}
      onChangeName={handleChangeName}
      dark={dark}
      onToggleDark={toggleDark}
      savedOutcomes={savedOutcomes}
      onOpenRoom={(roomId, roomKey, fp, crdt) =>
        navigate(`/r/${roomId}/${roomKey}?fp=${encodeURIComponent(fp)}&crdt=${crdt ? '1' : '0'}`)
      }
      onViewOutcome={(o) => navigate(`/saved/${o.id}`)}
      onDeleteOutcome={handleDeleteOutcome}
    />
  );
}
