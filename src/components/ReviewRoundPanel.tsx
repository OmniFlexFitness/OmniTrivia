import React, { useState } from 'react';
import { Reorder, useDragControls } from 'framer-motion';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle,
  GripVertical,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { Question, QuestionType, RoundConfig } from '../types';
import { useGame } from '../context/GameContext';
import type { ReviewResult } from '../context/GameContext';
import { DIFFICULTY, DIFFICULTY_LEVELS, QuestionDifficulty } from '../services/difficulty';
import { QUESTION_TYPES } from '../services/questionTypes';
import { ALL_FORMATS, isTypedFormat } from '../services/formatPreference';
import { inferMove } from '../services/reviewTools';
import QuestionReviewCard from './QuestionReviewCard';
import QuestionEditor from './QuestionEditor';

/**
 * One category on the review screen, and everything that can be done to it
 * without touching the others.
 *
 * Each round is its own panel with its own toolbar, its own standing prompt
 * and its own busy state, because the host asked for exactly that: to
 * regenerate, add to or prune one category while the rest stay as they are
 * and stay usable. A category being rewritten shows a spinner on its own
 * panel only; the round next to it can be edited, reordered or rewritten at
 * the same time (the context keeps the two apart — see `reviewIdFor`).
 *
 * The questions are listed in play order. They can be dragged by the grip or
 * moved with the arrows, and the number on each card is the position it will
 * be played in.
 */

type Panel = 'regenerate' | 'more' | 'write' | null;
type Message = { tone: 'ok' | 'error'; text: string } | null;

const fieldClass =
  'w-full bg-slate-900 border border-slate-600 rounded-lg px-2 py-1.5 text-sm text-white focus:border-neon-blue outline-none';
const labelClass = 'block text-[11px] font-mono uppercase tracking-widest text-slate-400 mb-1';
const toolButton =
  'flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono uppercase tracking-widest transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

/** One draggable row: the grip and the arrows, then the card. */
const ReorderRow: React.FC<{
  question: Question;
  index: number;
  count: number;
  roundNumber: number;
  roundBusy: boolean;
  onMove: (from: number, to: number) => void;
}> = ({ question, index, count, roundNumber, roundBusy, onMove }) => {
  // The drag starts from the grip only, so selecting a question's text and
  // pressing its buttons still work like anywhere else on the page.
  const controls = useDragControls();
  return (
    <Reorder.Item
      as="div"
      value={question.id}
      dragListener={false}
      dragControls={controls}
      className="flex items-stretch gap-1"
    >
      <div className="flex flex-col items-center justify-start gap-0.5 pt-3 shrink-0">
        <button
          type="button"
          onPointerDown={(event) => controls.start(event)}
          style={{ touchAction: 'none' }}
          className="p-1 rounded text-slate-500 hover:text-neon-blue cursor-grab active:cursor-grabbing"
          title="Drag to reorder"
          aria-label={`Drag question ${index + 1} to reorder`}
        >
          <GripVertical size={16} />
        </button>
        <button
          type="button"
          onClick={() => onMove(index, index - 1)}
          disabled={index === 0}
          className="p-1 rounded text-slate-500 hover:text-neon-blue disabled:text-slate-800 disabled:cursor-not-allowed"
          aria-label={`Move question ${index + 1} up`}
          title="Move up"
        >
          <ArrowUp size={14} />
        </button>
        <button
          type="button"
          onClick={() => onMove(index, index + 1)}
          disabled={index === count - 1}
          className="p-1 rounded text-slate-500 hover:text-neon-blue disabled:text-slate-800 disabled:cursor-not-allowed"
          aria-label={`Move question ${index + 1} down`}
          title="Move down"
        >
          <ArrowDown size={14} />
        </button>
      </div>
      <div className="flex-1 min-w-0">
        <QuestionReviewCard
          question={question}
          roundNumber={roundNumber}
          questionIndex={index}
          canRemove={count > 1}
          roundBusy={roundBusy}
        />
      </div>
    </Reorder.Item>
  );
};

const ReviewRoundPanel: React.FC<{ round: RoundConfig; canRemoveRound: boolean }> = ({
  round,
  canRemoveRound,
}) => {
  const {
    removeRound,
    moveQuestion,
    regenerateRound,
    addGeneratedQuestions,
    addManualQuestion,
    setRoundInstructions,
    questionDifficulty,
    typedAnswersEnabled,
    lockedQuestionIds,
  } = useGame();
  const [panel, setPanel] = useState<Panel>(null);
  const [busy, setBusy] = useState<'regenerate' | 'more' | null>(null);
  const [message, setMessage] = useState<Message>(null);

  const [count, setCount] = useState(round.questions.length);
  const [moreCount, setMoreCount] = useState(2);
  const [level, setLevel] = useState<QuestionDifficulty | 'default'>('default');
  const [formatMode, setFormatMode] = useState<'mix' | 'pick'>('mix');
  const [formats, setFormats] = useState<QuestionType[]>([
    QuestionType.MULTIPLE_CHOICE,
    QuestionType.TRUE_FALSE,
  ]);

  const offered = ALL_FORMATS.filter((t) => typedAnswersEnabled || !isTypedFormat(t));
  const pinned = round.questions.filter((q) => (lockedQuestionIds ?? []).includes(q.id)).length;
  const ids = round.questions.map((q) => q.id);

  const options = () => ({
    difficulty: level === 'default' ? undefined : level,
    formats: formatMode === 'pick' ? formats : undefined,
  });

  const finish = (result: ReviewResult, done: string) => {
    setMessage(
      result.ok
        ? { tone: 'ok', text: result.note ?? done }
        : { tone: 'error', text: result.reason },
    );
    if (result.ok) setPanel(null);
  };

  const runRegenerate = async () => {
    setBusy('regenerate');
    setMessage(null);
    const result = await regenerateRound(round.roundNumber, { ...options(), count });
    setBusy(null);
    finish(result, pinned > 0 ? `Rewritten around ${pinned} pinned question${pinned === 1 ? '' : 's'}.` : 'Category rewritten.');
  };

  const runMore = async () => {
    setBusy('more');
    setMessage(null);
    const result = await addGeneratedQuestions(round.roundNumber, moreCount, options());
    setBusy(null);
    finish(result, `Added ${moreCount} question${moreCount === 1 ? '' : 's'}.`);
  };

  const toggle = (next: Panel) => {
    setPanel((open) => (open === next ? null : next));
    setMessage(null);
    if (next === 'regenerate') setCount(round.questions.length);
  };

  const toggleFormat = (type: QuestionType) =>
    setFormats((current) =>
      current.includes(type)
        ? current.length > 1
          ? current.filter((t) => t !== type)
          : current
        : [...current, type],
    );

  return (
    <section
      className="bg-slate-800 border border-slate-700 rounded-xl p-6"
      aria-busy={busy !== null}
      aria-label={`${round.category.name} round`}
    >
      <div className="flex items-center justify-between gap-4 mb-3">
        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-full flex items-center justify-center text-2xl ${round.category.color}`}>
            {round.category.icon}
          </div>
          <div>
            <h3 className="text-xl font-bold text-white">{round.category.name}</h3>
            <p className="text-slate-400 text-sm">
              {round.questions.length} question{round.questions.length === 1 ? '' : 's'}
              {pinned > 0 ? ` · ${pinned} pinned` : ''}
            </p>
          </div>
          {busy && (
            <span className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-neon-yellow">
              <Loader2 size={14} className="animate-spin" />
              {busy === 'regenerate' ? 'rewriting…' : 'writing more…'}
            </span>
          )}
        </div>
        <button
          onClick={() => removeRound(round.roundNumber)}
          disabled={!canRemoveRound || busy !== null}
          className="flex items-center gap-2 text-[11px] font-mono uppercase tracking-widest text-slate-500 hover:text-red-400 transition-colors disabled:text-slate-700 disabled:cursor-not-allowed"
          title={
            canRemoveRound
              ? 'Take this category out of the game entirely'
              : 'A game needs at least one round — RESTART to start over'
          }
        >
          <Trash2 size={14} /> drop category
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button
          onClick={() => toggle('regenerate')}
          disabled={busy !== null}
          aria-expanded={panel === 'regenerate'}
          className={`${toolButton} ${panel === 'regenerate' ? 'border-neon-yellow text-neon-yellow' : 'border-slate-600 text-slate-300 hover:text-neon-yellow hover:border-neon-yellow'}`}
        >
          <RefreshCw size={13} /> Regenerate category
        </button>
        <button
          onClick={() => toggle('more')}
          disabled={busy !== null}
          aria-expanded={panel === 'more'}
          className={`${toolButton} ${panel === 'more' ? 'border-neon-blue text-neon-blue' : 'border-slate-600 text-slate-300 hover:text-neon-blue hover:border-neon-blue'}`}
        >
          <Plus size={13} /> Generate more
        </button>
        <button
          onClick={() => toggle('write')}
          disabled={busy !== null}
          aria-expanded={panel === 'write'}
          className={`${toolButton} ${panel === 'write' ? 'border-neon-blue text-neon-blue' : 'border-slate-600 text-slate-300 hover:text-neon-blue hover:border-neon-blue'}`}
        >
          <PenLine size={13} /> Write one
        </button>
      </div>

      {/* The category's standing prompt. Every regeneration in this round
          uses it — the category's, a card's quick ↻ and its options panel —
          unless a card is given a prompt of its own. */}
      <div className="mb-3">
        <label className={labelClass} htmlFor={`instructions-${round.reviewId ?? round.roundNumber}`}>
          Instructions for this category
        </label>
        <textarea
          id={`instructions-${round.reviewId ?? round.roundNumber}`}
          value={round.instructions ?? ''}
          onChange={(e) => setRoundInstructions(round.roundNumber, e.target.value)}
          rows={1}
          maxLength={500}
          className={`${fieldClass} resize-y`}
          placeholder="e.g. 'all about 80s movies', 'nothing about sports stats' — used by every regeneration in this category"
        />
      </div>

      {(panel === 'regenerate' || panel === 'more') && (
        <div className="mb-4 p-3 rounded-lg border border-slate-700 bg-slate-900/60 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={labelClass} htmlFor={`count-${round.roundNumber}`}>
                {panel === 'regenerate' ? 'Questions in the round' : 'How many to add'}
              </label>
              <input
                id={`count-${round.roundNumber}`}
                type="number"
                min={panel === 'regenerate' ? Math.max(1, pinned) : 1}
                max={20}
                value={panel === 'regenerate' ? count : moreCount}
                onChange={(e) => {
                  const value = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                  if (panel === 'regenerate') setCount(value);
                  else setMoreCount(value);
                }}
                className={fieldClass}
              />
            </div>
            <div>
              <label className={labelClass} htmlFor={`level-${round.roundNumber}`}>Difficulty</label>
              <select
                id={`level-${round.roundNumber}`}
                value={level}
                onChange={(e) => setLevel(e.target.value as QuestionDifficulty | 'default')}
                className={fieldClass}
              >
                <option value="default">Game default ({DIFFICULTY[questionDifficulty].label})</option>
                {DIFFICULTY_LEVELS.map((candidate) => (
                  <option key={candidate} value={candidate}>{DIFFICULTY[candidate].label}</option>
                ))}
              </select>
            </div>
            <div>
              <span className={labelClass}>Formats</span>
              <div className="flex flex-col gap-1 text-sm text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" checked={formatMode === 'mix'} onChange={() => setFormatMode('mix')} />
                  Keep the mix
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" checked={formatMode === 'pick'} onChange={() => setFormatMode('pick')} />
                  Pick formats
                </label>
              </div>
            </div>
          </div>
          {formatMode === 'pick' && (
            <div className="flex flex-wrap gap-1.5">
              {offered.map((type) => {
                const info = QUESTION_TYPES[type];
                const on = formats.includes(type);
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleFormat(type)}
                    aria-pressed={on}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-mono uppercase tracking-wide border transition-colors ${
                      on ? `${info.tone} border-current` : 'border-slate-700 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {info.badge}
                  </button>
                );
              })}
            </div>
          )}
          <p className="text-xs text-slate-500">
            {panel === 'regenerate'
              ? pinned > 0
                ? `Pinned questions stay where they are; the other ${Math.max(0, count - pinned)} are written new, different from each other, the pinned ones and every other round.`
                : 'Every question is written new, different from the ones it replaces and from every other round. Pin a question (📌) to keep it.'
              : 'New questions go on the end of the round, different from everything already in the game.'}
            {round.instructions?.trim() ? ' The instructions above are used.' : ''}
          </p>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setPanel(null)}
              className={`${toolButton} border-slate-600 text-slate-400 hover:text-white`}
            >
              Cancel
            </button>
            <button
              onClick={panel === 'regenerate' ? runRegenerate : runMore}
              disabled={busy !== null}
              className={`${toolButton} border-neon-yellow text-neon-yellow hover:bg-neon-yellow/10`}
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              {panel === 'regenerate' ? 'Regenerate category' : `Generate ${moreCount}`}
            </button>
          </div>
        </div>
      )}

      {panel === 'write' && (
        <div className="mb-4">
          <QuestionEditor
            typedAnswers={typedAnswersEnabled}
            submitLabel="Add to round"
            onCancel={() => setPanel(null)}
            onSubmit={(row) => {
              const result = addManualQuestion(round.roundNumber, row);
              if (result.ok) {
                setPanel(null);
                setMessage({ tone: 'ok', text: 'Question added to the end of the round.' });
              }
              return result;
            }}
          />
        </div>
      )}

      {message && (
        <p
          role={message.tone === 'error' ? 'alert' : 'status'}
          className={`mb-3 text-xs flex items-start gap-2 ${
            message.tone === 'error' ? 'text-amber-300' : 'text-green-400'
          }`}
        >
          {message.tone === 'error' ? (
            <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          ) : (
            <CheckCircle size={13} className="shrink-0 mt-0.5" />
          )}
          <span>{message.tone === 'error' ? `Nothing changed: ${message.text}` : message.text}</span>
        </p>
      )}

      <Reorder.Group
        as="div"
        axis="y"
        values={ids}
        onReorder={(next: string[]) => {
          const move = inferMove(ids, next);
          if (move) moveQuestion(round.roundNumber, move.from, move.to);
        }}
        className={`space-y-2 ${busy === 'regenerate' ? 'opacity-60' : ''}`}
      >
        {round.questions.map((q, idx) => (
          <ReorderRow
            // Keyed by the question alone, which is unique within its round:
            // a stable key is what lets a row slide to its new place. (The
            // round's own panel is keyed by its reviewId, so two rounds of the
            // same category never share a list.)
            key={q.id}
            question={q}
            index={idx}
            count={round.questions.length}
            roundNumber={round.roundNumber}
            roundBusy={busy === 'regenerate'}
            onMove={(from, to) => moveQuestion(round.roundNumber, from, to)}
          />
        ))}
      </Reorder.Group>
    </section>
  );
};

export default ReviewRoundPanel;
