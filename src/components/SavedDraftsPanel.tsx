import React, { useState } from 'react';
import { FolderOpen, History, Trash2 } from 'lucide-react';
import { useGame } from '../context/GameContext';
import {
  AUTOSAVE_ID,
  ReviewDraft,
  listDrafts,
  readAutosave,
} from '../services/drafts';

/** "Dec 18, 9:41 PM", for a row in the list. */
const savedWhen = (at: number): string =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const questionCount = (draft: ReviewDraft): number =>
  draft.roundsConfig.reduce((sum, round) => sum + round.questions.length, 0);

const SOURCE_LABEL: Record<ReviewDraft['source'], string> = {
  generated: 'generated',
  imported: 'imported',
  mixed: 'imported + generated',
};

/**
 * The review drafts kept on this device, on the setup screen.
 *
 * Rendered only when there is something to show — a saved draft or an
 * unsaved review left behind by a reload — so a host who has never saved
 * one never sees an empty box. LOAD goes straight to the review screen with
 * the set exactly as it was saved, ready to edit or approve.
 */
const SavedDraftsPanel: React.FC = () => {
  const { loadReviewDraft, deleteReviewDraft } = useGame();
  // Read once and re-read after a delete; nothing else writes drafts while
  // the setup screen is up.
  const [drafts, setDrafts] = useState<ReviewDraft[]>(listDrafts);
  const [autosave, setAutosave] = useState<ReviewDraft | null>(readAutosave);
  const [error, setError] = useState<string | null>(null);

  if (drafts.length === 0 && !autosave) return null;

  const load = (id: string) => {
    const result = loadReviewDraft(id);
    if (!result.ok) setError(result.reason);
  };

  const remove = (id: string) => {
    deleteReviewDraft(id);
    setDrafts(listDrafts());
    setAutosave(readAutosave());
  };

  const rowButton =
    'px-2 py-1 rounded border text-[11px] font-mono uppercase tracking-widest transition-colors';

  return (
    <div className="space-y-2" aria-label="Saved drafts">
      <label className="flex items-center gap-2 text-slate-400 text-sm uppercase tracking-wider">
        <FolderOpen size={16} className="text-neon-blue" /> Saved drafts
      </label>

      {autosave && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-neon-yellow/50 bg-neon-yellow/5 px-3 py-2">
          <div className="min-w-0">
            <p className="text-sm text-neon-yellow flex items-center gap-1.5">
              <History size={14} className="shrink-0" /> Unsaved review from {savedWhen(autosave.savedAt)}
            </p>
            <p className="text-xs text-slate-500 truncate">
              {autosave.roundsConfig.length} rounds · {questionCount(autosave)} questions ·{' '}
              {autosave.roundsConfig.map((round) => round.category.name).join(', ')}
            </p>
          </div>
          <div className="flex gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => load(AUTOSAVE_ID)}
              className={`${rowButton} border-neon-yellow text-neon-yellow hover:bg-neon-yellow/10`}
            >
              Resume
            </button>
            <button
              type="button"
              onClick={() => remove(AUTOSAVE_ID)}
              className={`${rowButton} border-slate-600 text-slate-500 hover:text-red-400 hover:border-red-400`}
              aria-label="Discard the unsaved review"
              title="Discard"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      )}

      {drafts.map((draft) => (
        <div
          key={draft.id}
          className="flex items-center justify-between gap-3 rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2"
        >
          <div className="min-w-0">
            <p className="text-sm text-white truncate" title={draft.name}>{draft.name}</p>
            <p className="text-xs text-slate-500">
              {draft.roundsConfig.length} rounds · {questionCount(draft)} questions ·{' '}
              {SOURCE_LABEL[draft.source]} · {savedWhen(draft.savedAt)}
            </p>
          </div>
          <div className="flex gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => load(draft.id)}
              className={`${rowButton} border-neon-blue text-neon-blue hover:bg-neon-blue/10`}
            >
              Load
            </button>
            <button
              type="button"
              onClick={() => remove(draft.id)}
              className={`${rowButton} border-slate-600 text-slate-500 hover:text-red-400 hover:border-red-400`}
              aria-label={`Delete draft ${draft.name}`}
              title="Delete"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
      ))}

      {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
      <p className="text-xs text-slate-500">
        A draft opens on the review screen exactly as it was saved — questions,
        order, pins and each category's instructions. Kept in this browser only.
      </p>
    </div>
  );
};

export default SavedDraftsPanel;
