import React, { useMemo, useState } from 'react';
import CodeRedBadge from './CodeRedBadge';
import NeonNoelBadge from './NeonNoelBadge';
import { useGame } from '../context/GameContext';
import Button from './Button';
import ReviewRoundPanel from './ReviewRoundPanel';
import Instructions from './Instructions';
import {
  CheckCircle,
  RefreshCw,
  AlertTriangle,
  ArrowLeft,
  Save,
  Download,
  Loader2,
  Plus,
} from 'lucide-react';
import { exportRoundsToCSV } from '../services/importService';
import { roundsForExport } from '../services/reviewTools';
import { defaultDraftName } from '../services/drafts';
import { readCategoryPool } from '../services/categoryPool';
import { CHRISTMAS_CATEGORY } from '../constants';

const fieldClass =
  'w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:border-neon-blue outline-none';

/** "9:41 PM", for the saved confirmation. */
const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * The last look at a set before a room is in front of it — and, now, the
 * place a set is shaped: every category is its own panel with its own
 * tools (see ReviewRoundPanel), a draft can be saved and picked up later,
 * and the whole set downloads as a CSV the importer reads back.
 */
const ReviewScreen: React.FC = () => {
  const {
    roundsConfig,
    confirmGame,
    restartGame,
    reopenImportSelection,
    importPreview,
    contentWarning,
    saveReviewDraft,
    reviewDraftId,
    addRound,
    questionsPerRound,
  } = useGame();

  const [saveOpen, setSaveOpen] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [newCategory, setNewCategory] = useState('');
  const [newCount, setNewCount] = useState(questionsPerRound || 5);
  const [adding, setAdding] = useState(false);
  const [addMessage, setAddMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const totalQuestions = roundsConfig.reduce(
    (sum, round) => sum + round.questions.length,
    0,
  );
  // The last round standing has no delete: a game with no rounds cannot be
  // opened, and RESTART is the way to throw the whole thing away.
  const canRemoveRound = roundsConfig.length > 1;

  // Suggestions for ADD A CATEGORY: the host's pool, plus the seasonal one,
  // less what the game already plays.
  const suggestions = useMemo(() => {
    const playing = new Set(roundsConfig.map((round) => round.category.name.toLowerCase()));
    const names = [CHRISTMAS_CATEGORY, ...readCategoryPool()].map((category) => category.name);
    return [...new Set(names)].filter((name) => !playing.has(name.toLowerCase()));
  }, [roundsConfig]);

  const handleSave = () => {
    const result = saveReviewDraft(draftName);
    if (result.ok) {
      setSavedAt(result.draft.savedAt);
      setDraftName(result.draft.name);
      setSaveError(null);
      setSaveOpen(false);
    } else {
      setSaveError(result.reason);
    }
  };

  // The set as a spreadsheet, in exactly the shape the importer reads: a
  // draft that can travel to another machine, or be edited in a sheet and
  // imported back through IMPORT MY OWN QUESTIONS.
  const handleDownload = () => {
    const csv = exportRoundsToCSV(roundsForExport(roundsConfig));
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `omnitrivia-review-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newCategory.trim();
    if (!name || adding) return;
    setAdding(true);
    setAddMessage(null);
    const result = await addRound(name, { count: newCount });
    setAdding(false);
    if (result.ok) {
      setNewCategory('');
      setAddMessage({ tone: 'ok', text: result.note ?? `${name} added as a new round.` });
    } else {
      setAddMessage({ tone: 'error', text: result.reason });
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 p-6 flex flex-col items-center">
      <header className="w-full max-w-4xl flex justify-between items-start gap-4 mb-8">
        <div>
          <h2 className="text-2xl font-bold text-white">REVIEW CONTENT</h2>
          <CodeRedBadge size="sm" label="" className="mt-1" />
          <NeonNoelBadge size="sm" label="" className="mt-1" />
          <p className="text-slate-400 text-sm mt-1">
            {roundsConfig.length} round{roundsConfig.length === 1 ? '' : 's'} ·{' '}
            {totalQuestions} question{totalQuestions === 1 ? '' : 's'}
          </p>
          {savedAt !== null && (
            <p className="text-green-400 text-xs font-mono mt-1" role="status">
              Saved ✓ {clock(savedAt)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <div className="relative">
            <Button
              onClick={() => {
                setSaveOpen((open) => !open);
                setSaveError(null);
              }}
              variant="secondary"
              className="text-sm py-2 px-4"
              aria-expanded={saveOpen}
            >
              <Save size={16} className="mr-2 inline" /> SAVE DRAFT
            </Button>
            {saveOpen && (
              <div className="absolute right-0 top-full mt-2 w-80 z-20 bg-slate-800 border border-slate-600 rounded-xl p-4 shadow-2xl space-y-3">
                <label className="block text-[11px] font-mono uppercase tracking-widest text-slate-400" htmlFor="draft-name">
                  Draft name
                </label>
                <input
                  id="draft-name"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSave();
                  }}
                  placeholder={defaultDraftName(roundsConfig)}
                  maxLength={80}
                  className={fieldClass}
                  autoFocus
                />
                <p className="text-xs text-slate-500">
                  {reviewDraftId
                    ? 'Saves over the draft this review came from. Kept on this device.'
                    : 'Kept on this device, under SAVED DRAFTS on the setup screen.'}
                </p>
                {saveError && (
                  <p role="alert" className="text-xs text-amber-300">{saveError}</p>
                )}
                <div className="flex justify-end">
                  <Button onClick={handleSave} variant="neon" className="text-sm py-2 px-4">
                    SAVE
                  </Button>
                </div>
              </div>
            )}
          </div>
          <Button
            onClick={handleDownload}
            variant="secondary"
            className="text-sm py-2 px-4"
            title="Download the set as a CSV the importer reads back"
          >
            <Download size={16} className="mr-2 inline" /> CSV
          </Button>
          {/* Only for an imported game: the file is still in hand, so changing
              your mind about the mix costs a click rather than a restart. */}
          {importPreview && importPreview.length > 0 && (
            <Button
              onClick={reopenImportSelection}
              variant="secondary"
              className="text-sm py-2 px-4"
            >
              <ArrowLeft size={16} className="mr-2 inline" /> RE-CUT THE IMPORT
            </Button>
          )}
          <Button onClick={restartGame} variant="secondary" className="text-sm py-2 px-4">
            <RefreshCw size={16} className="mr-2 inline" /> RESTART
          </Button>
        </div>
      </header>

      <Instructions guide="review" className="w-full max-w-4xl mb-6" />

      {contentWarning && (
        <div className="w-full max-w-4xl bg-amber-900/40 border border-amber-500 text-amber-200 p-4 rounded-xl mb-6 flex items-start gap-3">
          <AlertTriangle className="shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Some questions were left out.</p>
            <p className="text-sm mt-1 text-amber-300/90">{contentWarning}</p>
            <p className="text-sm mt-1 text-amber-300/90">
              Placeholders and questions with nothing to choose between are
              eliminated automatically — everything below is playable. If a
              round came out shorter than you wanted, generate more into it,
              write some yourself, or restart.
            </p>
          </div>
        </div>
      )}

      <div className="w-full max-w-4xl space-y-6 mb-8">
        {roundsConfig.map((round) => (
          <ReviewRoundPanel
            // By the round's own handle where it has one: a round's number
            // changes when one before it is dropped, and a panel keyed by it
            // would hand its open tools and busy spinner to its neighbour.
            key={round.reviewId ?? `round-${round.roundNumber}`}
            round={round}
            canRemoveRound={canRemoveRound}
          />
        ))}

        <form
          onSubmit={handleAddCategory}
          className="bg-slate-800/60 border border-dashed border-slate-600 rounded-xl p-6"
          aria-busy={adding}
        >
          <h3 className="text-lg font-bold text-white flex items-center gap-2 mb-3">
            <Plus size={18} className="text-neon-blue" /> Add a category
          </h3>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label className="sr-only" htmlFor="new-category">Category name</label>
              <input
                id="new-category"
                list="category-suggestions"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                placeholder="Christmas, 80s Movies, Space…"
                maxLength={60}
                className={fieldClass}
              />
              <datalist id="category-suggestions">
                {suggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="w-full sm:w-28">
              <label className="sr-only" htmlFor="new-category-count">Questions</label>
              <input
                id="new-category-count"
                type="number"
                min={1}
                max={20}
                value={newCount}
                onChange={(e) => setNewCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                className={fieldClass}
                title="Questions in the new round"
              />
            </div>
            <Button
              type="submit"
              variant="secondary"
              disabled={adding || !newCategory.trim()}
              className="text-sm py-2 px-4 flex items-center justify-center gap-2"
            >
              {adding ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              {adding ? 'WRITING…' : 'ADD ROUND'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {suggestions.slice(0, 8).map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setNewCategory(name)}
                className="px-2.5 py-1 rounded-full text-[11px] font-mono uppercase tracking-wide border border-slate-700 text-slate-400 hover:text-neon-blue hover:border-neon-blue"
              >
                {name}
              </button>
            ))}
          </div>
          {addMessage && (
            <p
              role={addMessage.tone === 'error' ? 'alert' : 'status'}
              className={`mt-3 text-xs flex items-start gap-2 ${
                addMessage.tone === 'error' ? 'text-amber-300' : 'text-green-400'
              }`}
            >
              {addMessage.tone === 'error' && <AlertTriangle size={13} className="shrink-0 mt-0.5" />}
              <span>{addMessage.tone === 'error' ? `No round added: ${addMessage.text}` : addMessage.text}</span>
            </p>
          )}
        </form>
      </div>

      <div className="w-full max-w-md pb-8">
        <Button onClick={confirmGame} fullWidth variant="neon" className="h-16 text-lg flex items-center justify-center gap-2">
          <CheckCircle /> APPROVE & OPEN LOBBY
        </Button>
      </div>
    </div>
  );
};

export default ReviewScreen;
