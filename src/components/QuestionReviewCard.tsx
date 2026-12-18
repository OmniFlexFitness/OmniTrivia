import React, { useState } from 'react';
import { Question, QuestionType } from '../types';
import { useGame } from '../context/GameContext';
import type { RegenerateOptions } from '../context/GameContext';
import {
  RefreshCw,
  Loader2,
  Trash2,
  AlertTriangle,
  SlidersHorizontal,
  Pencil,
  Pin,
} from 'lucide-react';
import { buildReveal, toPublicQuestion } from '../services/snapshot';
import { QUESTION_TYPES, questionSeconds, typeInfo } from '../services/questionTypes';
import { DIFFICULTY, DIFFICULTY_LEVELS, QuestionDifficulty } from '../services/difficulty';
import { ALL_FORMATS, isTypedFormat } from '../services/formatPreference';
import { questionToEditorRow } from '../services/reviewTools';
import AnswerReveal from './answers/AnswerReveal';
import { QuestionImage } from './answers/PinBoard';
import QuestionEditor from './QuestionEditor';

interface QuestionReviewCardProps {
  question: Question;
  /**
   * The round this question belongs to, by number rather than by category. A
   * game with more rounds than categories plays one twice, and naming a round
   * by its category would edit whichever copy came first.
   */
  roundNumber: number;
  questionIndex: number;
  /**
   * False when this is the only question left in its round. The round would be
   * a spin of the wheel onto nothing, so removing the round is the way out.
   */
  canRemove: boolean;
  /** The whole round is being rewritten; this card's own rewrite waits. */
  roundBusy?: boolean;
}

type FormatChoice = 'keep' | 'any' | QuestionType;

const fieldClass =
  'w-full bg-slate-900 border border-slate-600 rounded-lg px-2 py-1.5 text-sm text-white focus:border-neon-blue outline-none';
const labelClass = 'block text-[11px] font-mono uppercase tracking-widest text-slate-400 mb-1';

/**
 * One question on the review screen: the question, its answer as the room
 * will see it, and every way of changing it.
 *
 * ↻ rewrites it as a different question in the same format and at the same
 * level, and "different" is checked, not hoped for (see `generateDistinct`
 * in the context). The options panel behind it changes any of that — the
 * level, the format, a fresh question or the same idea at a new level, and a
 * prompt for this one question. The pencil edits it by hand, and the pin
 * keeps it when the whole category is regenerated.
 */
const QuestionReviewCard: React.FC<QuestionReviewCardProps> = ({
  question,
  roundNumber,
  questionIndex,
  canRemove,
  roundBusy = false,
}) => {
  const {
    regenerateQuestion,
    removeQuestion,
    updateQuestion,
    toggleQuestionLock,
    moveQuestionToRound,
    lockedQuestionIds,
    questionDifficulty,
    typedAnswersEnabled,
    roundsConfig,
  } = useGame();
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [editing, setEditing] = useState(false);

  const questionType = question.type ?? QuestionType.MULTIPLE_CHOICE;
  const ownLevel: QuestionDifficulty = question.difficulty ?? questionDifficulty;
  const [mode, setMode] = useState<'fresh' | 'same-idea'>('fresh');
  const [level, setLevel] = useState<QuestionDifficulty>(ownLevel);
  const [format, setFormat] = useState<FormatChoice>('keep');
  const [prompt, setPrompt] = useState('');

  const locked = (lockedQuestionIds ?? []).includes(question.id);
  const info = typeInfo(questionType);
  const reveal = buildReveal(question);
  const seconds = questionSeconds(question);
  // Typed answers are not offered while they are switched off, as on the
  // setup screen's picker; the slot's own format is always "keep".
  const offered = ALL_FORMATS.filter((t) => typedAnswersEnabled || !isTypedFormat(t));
  const otherRounds = roundsConfig.filter((round) => round.roundNumber !== roundNumber);
  const busy = isRegenerating || roundBusy;

  const run = async (opts?: RegenerateOptions) => {
    setIsRegenerating(true);
    setFailure(null);
    const result = await regenerateQuestion(roundNumber, questionIndex, opts);
    setIsRegenerating(false);
    // Generation falls back to placeholders rather than throwing, and the
    // question is left alone when it does — as it is when nothing different
    // enough came back. Saying why beats a spinner that stops and changes
    // nothing.
    if (!result.ok) setFailure(result.reason);
    else setShowOptions(false);
  };

  const runWithOptions = () =>
    run({
      mode,
      difficulty: level,
      format: format === 'keep' ? undefined : format,
      instructions: prompt,
    });

  const renderAnswer = () => {
    switch (questionType) {
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTI_SELECT:
      case QuestionType.TRUE_FALSE: {
        const correct = new Set(reveal.correctIndices ?? [question.correctIndex]);
        return question.options.map((option, index) => (
          <p
            key={index}
            className={`flex items-center ${correct.has(index) ? 'text-green-400 font-bold' : 'text-slate-400'}`}
          >
            <span className="w-4 mr-2">{correct.has(index) ? '✓' : '•'}</span>
            {option}
          </p>
        ));
      }
      case QuestionType.TYPE_ANSWER:
        return <p className="text-green-400 font-bold">✓ Answers: {question.options.join(', ')}</p>;
      default:
        // Everything else is drawn: a ring on the map, a band on the scale,
        // the pairs, the groups — what the room will see at the end.
        return <AnswerReveal question={toPublicQuestion(question)} reveal={reveal} size="desk" showExplanation={false} />;
    }
  };

  const iconButton =
    'p-2 rounded-full text-slate-400 hover:bg-slate-700 transition-colors disabled:cursor-not-allowed disabled:text-slate-700 disabled:hover:bg-transparent';

  return (
    <div
      className={`bg-slate-900/50 p-4 rounded-lg border ${
        locked ? 'border-neon-yellow/60' : 'border-slate-800'
      }`}
    >
      <div className="flex justify-between items-start gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-slate-300">
            {/* The number is the play position: the round is dealt in this order. */}
            <span className="text-neon-blue font-bold mr-2" title="Play order">{questionIndex + 1}.</span>
            {question.text}
          </p>
          <span className={`text-xs font-mono uppercase px-2 py-0.5 rounded ml-7 mt-2 inline-block ${info.tone}`}>
            {info.badge}
          </span>
          <span className="text-xs font-mono text-slate-500 ml-2" title="Seconds on the clock">
            {seconds}s
            {question.margin && question.margin !== 'none' ? ` · ${question.margin} margin` : ''}
          </span>
          {question.difficulty && (
            <span
              className="text-[10px] font-mono uppercase tracking-wide ml-2 px-1.5 py-0.5 rounded border border-slate-600 text-slate-400"
              title="The level Claude was asked to write this at"
            >
              {DIFFICULTY[question.difficulty]?.label ?? question.difficulty}
            </span>
          )}
          {locked && (
            <span className="text-[10px] font-mono uppercase tracking-wide ml-2 text-neon-yellow">pinned</span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={() => toggleQuestionLock(question.id)}
            className={`${iconButton} ${locked ? 'text-neon-yellow' : 'hover:text-neon-yellow'}`}
            title={
              locked
                ? 'Pinned: regenerating the category keeps this question. Click to unpin.'
                : 'Pin this question, so regenerating the category keeps it'
            }
            aria-label={locked ? 'Unpin question' : 'Pin question'}
            aria-pressed={locked}
          >
            <Pin size={17} className={locked ? 'fill-current' : ''} />
          </button>
          <button
            onClick={() => run()}
            disabled={busy}
            className={`${iconButton} hover:text-neon-yellow disabled:cursor-wait`}
            title="Write a different question for this slot (same format, same level)"
            aria-label="Regenerate question"
          >
            {isRegenerating ? <Loader2 size={18} className="animate-spin" /> : <RefreshCw size={18} />}
          </button>
          <button
            onClick={() => {
              setShowOptions((open) => !open);
              setEditing(false);
            }}
            disabled={busy}
            className={`${iconButton} ${showOptions ? 'text-neon-blue' : 'hover:text-neon-blue'}`}
            title="Regenerate with options: level, format, a prompt"
            aria-label="Regenerate with options"
            aria-expanded={showOptions}
          >
            <SlidersHorizontal size={17} />
          </button>
          <button
            onClick={() => {
              setEditing((open) => !open);
              setShowOptions(false);
            }}
            disabled={busy}
            className={`${iconButton} ${editing ? 'text-neon-blue' : 'hover:text-neon-blue'}`}
            title="Edit this question by hand"
            aria-label="Edit question"
            aria-expanded={editing}
          >
            <Pencil size={16} />
          </button>
          <button
            onClick={() => removeQuestion(roundNumber, questionIndex)}
            disabled={busy || !canRemove}
            className={`${iconButton} hover:text-red-400`}
            title={
              canRemove
                ? 'Drop this question from the round'
                : 'The last question in a round stays — remove the whole round instead'
            }
            aria-label="Drop question"
          >
            <Trash2 size={18} />
          </button>
        </div>
      </div>

      {failure && (
        <p role="alert" className="mt-2 ml-7 text-xs text-amber-300 flex items-start gap-2">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>Nothing was replaced: {failure}</span>
        </p>
      )}

      {showOptions && (
        <div className="mt-3 ml-7 p-3 rounded-lg border border-slate-700 bg-slate-800/60 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className={labelClass}>Mode</span>
              <div className="flex flex-col gap-1 text-sm text-slate-300" role="radiogroup" aria-label="Regeneration mode">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="radio" checked={mode === 'fresh'} onChange={() => setMode('fresh')} />
                  Fresh question
                </label>
                <label className="flex items-center gap-2 cursor-pointer" title="Keep the subject, rewrite it at the level chosen">
                  <input type="radio" checked={mode === 'same-idea'} onChange={() => setMode('same-idea')} />
                  Same idea, new level
                </label>
              </div>
            </div>
            <div>
              <label className={labelClass} htmlFor={`lvl-${question.id}`}>Difficulty</label>
              <select
                id={`lvl-${question.id}`}
                value={level}
                onChange={(e) => setLevel(e.target.value as QuestionDifficulty)}
                className={fieldClass}
              >
                {DIFFICULTY_LEVELS.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {DIFFICULTY[candidate].label}
                    {candidate === ownLevel ? ' (current)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor={`fmt-${question.id}`}>Format</label>
              <select
                id={`fmt-${question.id}`}
                value={format}
                onChange={(e) => setFormat(e.target.value as FormatChoice)}
                className={fieldClass}
              >
                <option value="keep">Keep this format ({QUESTION_TYPES[questionType].label})</option>
                <option value="any">Any format I allow</option>
                {offered
                  .filter((t) => t !== questionType)
                  .map((t) => (
                    <option key={t} value={t}>{QUESTION_TYPES[t].label}</option>
                  ))}
              </select>
            </div>
          </div>
          <div>
            <label className={labelClass} htmlFor={`prompt-${question.id}`}>
              Prompt for this question (optional)
            </label>
            <textarea
              id={`prompt-${question.id}`}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={2}
              maxLength={500}
              className={fieldClass}
              placeholder="e.g. 'about the Moon landings', 'make the wrong answers trickier'. Empty: the category's instructions."
            />
          </div>
          <div className="flex justify-end">
            <button
              onClick={runWithOptions}
              disabled={busy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neon-yellow text-xs font-mono uppercase tracking-widest text-neon-yellow hover:bg-neon-yellow/10 disabled:opacity-50 disabled:cursor-wait"
            >
              {isRegenerating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Regenerate
            </button>
          </div>
        </div>
      )}

      {editing && (
        <div className="mt-3 ml-7">
          <QuestionEditor
            initial={questionToEditorRow(question)}
            typedAnswers={typedAnswersEnabled}
            onCancel={() => setEditing(false)}
            onSubmit={(row) => {
              const result = updateQuestion(roundNumber, questionIndex, row);
              if (result.ok) setEditing(false);
              return result;
            }}
          />
          {otherRounds.length > 0 && (
            <div className="mt-2 flex items-center justify-end gap-2 text-xs text-slate-500">
              <label htmlFor={`move-${question.id}`}>Move to round…</label>
              <select
                id={`move-${question.id}`}
                value=""
                disabled={!canRemove}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setEditing(false);
                  moveQuestionToRound(roundNumber, questionIndex, Number(e.target.value));
                }}
                className="bg-slate-900 border border-slate-600 rounded px-2 py-1 text-slate-300 disabled:opacity-50"
              >
                <option value="">{canRemove ? 'choose a round' : 'last question stays'}</option>
                {otherRounds.map((round) => (
                  <option key={round.reviewId ?? round.roundNumber} value={round.roundNumber}>
                    {round.category.icon} {round.category.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {questionType !== QuestionType.PIN && question.image && (
        <QuestionImage image={question.image} className="mt-3 pl-7 justify-start" />
      )}
      <div className="mt-3 pl-7 space-y-1 text-sm">
        {renderAnswer()}
      </div>
    </div>
  );
};

export default QuestionReviewCard;
