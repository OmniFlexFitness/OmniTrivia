import React, { useId, useState } from 'react';
import { AlertTriangle, Check, X } from 'lucide-react';
import { QuestionType } from '../types';
import { QUESTION_TYPES } from '../services/questionTypes';
import { ALL_FORMATS, isTypedFormat } from '../services/formatPreference';
import { EDITOR_HINTS, EditorRow } from '../services/reviewTools';
import type { ReviewResult } from '../context/GameContext';

/**
 * One form for writing a question by hand and for editing one that is
 * already in the game.
 *
 * It is a spreadsheet row with labels: a format, the question, the option
 * lines, the answer and the explanation, plus the unit or map the number and
 * pin formats need. What it produces goes through the importer's own
 * converter (`editorRowToQuestion`), so a question written here is graded
 * exactly like an imported one — and one the importer would refuse is
 * refused here with the importer's reason, shown under the form, rather than
 * played with a guessed answer.
 */

const NUMBER_TYPES = new Set<QuestionType>([QuestionType.SLIDER, QuestionType.RANGE, QuestionType.NUMBER]);
/** Formats whose options are written for them: the statement, or the word. */
const NO_OPTION_TYPES = new Set<QuestionType>([QuestionType.TRUE_FALSE, QuestionType.SCRAMBLE]);

const EMPTY_ROW: EditorRow = {
  type: QuestionType.MULTIPLE_CHOICE,
  question: '',
  options: [],
  correctAnswer: '',
  explanation: '',
  unit: '',
  map: 'world',
};

const inputClass =
  'w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:border-neon-blue outline-none';
const labelClass = 'block text-[11px] font-mono uppercase tracking-widest text-slate-400 mb-1';

const QuestionEditor: React.FC<{
  /** The question being edited, as a row. Omitted: a blank multiple choice. */
  initial?: EditorRow;
  /** Saves the row. Resolves to the converter's reason when it refuses it. */
  onSubmit: (row: EditorRow) => ReviewResult;
  onCancel: () => void;
  submitLabel?: string;
  /** Whether typed answers are on; off, the format is not offered for a new question. */
  typedAnswers: boolean;
}> = ({ initial, onSubmit, onCancel, submitLabel = 'Save question', typedAnswers }) => {
  // Two editors can be open at once (a card's edit and a round's WRITE ONE),
  // so the label ids are per form.
  const uid = useId();
  const start = initial ?? EMPTY_ROW;
  const [type, setType] = useState<QuestionType>(start.type);
  const [question, setQuestion] = useState(start.question);
  const [options, setOptions] = useState(start.options.join('\n'));
  const [correctAnswer, setCorrectAnswer] = useState(start.correctAnswer);
  const [explanation, setExplanation] = useState(start.explanation ?? '');
  const [unit, setUnit] = useState(start.unit ?? '');
  const [map, setMap] = useState(start.map || 'world');
  const [error, setError] = useState<string | null>(null);

  // A question already in that format keeps it on offer, so editing one never
  // silently changes its format; a new one follows the typed-answers switch.
  const formats = ALL_FORMATS.filter((t) => typedAnswers || !isTypedFormat(t) || t === start.type);
  const hint = EDITOR_HINTS[type];
  const customPicture = map !== 'world' && map !== 'usa';

  const changeType = (next: QuestionType) => {
    setType(next);
    setError(null);
    // The two puzzles whose answer cell is a fixed phrase get it filled in.
    if (next === QuestionType.MATCH) setCorrectAnswer('See the pairs');
    else if (next === QuestionType.CATEGORIZE) setCorrectAnswer('See the groups');
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const row: EditorRow = {
      type,
      question,
      options: NO_OPTION_TYPES.has(type)
        ? []
        : options.split('\n').map((line) => line.trim()).filter(Boolean),
      correctAnswer,
      explanation,
      unit: NUMBER_TYPES.has(type) ? unit : '',
      map: type === QuestionType.PIN ? map : '',
      // Cells this form has no box for, passed back exactly as they came in,
      // so saving an edit keeps an imported question's picture, clock and
      // margin. A question turned into a PIN drops its picture: the map is
      // a PIN's picture.
      picture: type === QuestionType.PIN ? '' : start.picture ?? '',
      timeLimit: start.timeLimit ?? '',
      margin: start.margin ?? '',
    };
    const result = onSubmit(row);
    if (!result.ok) setError(result.reason);
  };

  return (
    <form onSubmit={submit} className="space-y-3 bg-slate-900/70 border border-neon-blue/40 rounded-lg p-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelClass} htmlFor={`${uid}-type`}>Format</label>
          <select
            id={`${uid}-type`}
            value={type}
            onChange={(e) => changeType(e.target.value as QuestionType)}
            className={inputClass}
          >
            {formats.map((t) => (
              <option key={t} value={t}>{QUESTION_TYPES[t].label}</option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className={labelClass} htmlFor={`${uid}-question`}>
            {type === QuestionType.TRUE_FALSE ? 'Statement' : 'Question'}
          </label>
          <textarea
            id={`${uid}-question`}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={2}
            className={inputClass}
            placeholder={type === QuestionType.PIN ? 'Drop a pin on …' : 'One plain sentence, read against a clock'}
          />
        </div>
      </div>

      {!NO_OPTION_TYPES.has(type) && (
        <div>
          <label className={labelClass} htmlFor={`${uid}-options`}>Options — one per line</label>
          <textarea
            id={`${uid}-options`}
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            rows={Math.min(7, Math.max(3, options.split('\n').length + 1))}
            className={`${inputClass} font-mono`}
          />
          <p className="text-xs text-slate-500 mt-1">{hint.options}</p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className={labelClass} htmlFor={`${uid}-answer`}>Correct answer</label>
          {type === QuestionType.TRUE_FALSE ? (
            <select
              id={`${uid}-answer`}
              value={/^f/i.test(correctAnswer) ? 'False' : 'True'}
              onChange={(e) => setCorrectAnswer(e.target.value)}
              className={inputClass}
            >
              <option>True</option>
              <option>False</option>
            </select>
          ) : (
            <input
              id={`${uid}-answer`}
              value={correctAnswer}
              onChange={(e) => setCorrectAnswer(e.target.value)}
              className={inputClass}
            />
          )}
          <p className="text-xs text-slate-500 mt-1">{hint.answer}</p>
        </div>
        <div>
          <label className={labelClass} htmlFor={`${uid}-explanation`}>Explanation (optional)</label>
          <input
            id={`${uid}-explanation`}
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            className={inputClass}
            placeholder="A one-line fun fact for the reveal"
          />
        </div>
      </div>

      {NUMBER_TYPES.has(type) && (
        <div className="max-w-xs">
          <label className={labelClass} htmlFor={`${uid}-unit`}>Unit (optional)</label>
          <input
            id={`${uid}-unit`}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className={inputClass}
            placeholder="km, °F, years"
          />
        </div>
      )}

      {type === QuestionType.PIN && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor={`${uid}-map`}>Map</label>
            <select
              id={`${uid}-map`}
              value={customPicture ? 'picture' : map}
              onChange={(e) => setMap(e.target.value === 'picture' ? 'https://' : e.target.value)}
              className={inputClass}
            >
              <option value="world">World map</option>
              <option value="usa">US map (lower 48)</option>
              <option value="picture">A picture (https URL)</option>
            </select>
          </div>
          {customPicture && (
            <div>
              <label className={labelClass} htmlFor={`${uid}-picture`}>Picture URL</label>
              <input
                id={`${uid}-picture`}
                value={map}
                onChange={(e) => setMap(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-amber-300 flex items-start gap-2">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" />
          <span>Not saved: {error}.</span>
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-600 text-xs font-mono uppercase tracking-widest text-slate-400 hover:text-white hover:border-slate-400"
        >
          <X size={14} /> Cancel
        </button>
        <button
          type="submit"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neon-blue text-xs font-mono uppercase tracking-widest text-neon-blue hover:bg-neon-blue/10"
        >
          <Check size={14} /> {submitLabel}
        </button>
      </div>
    </form>
  );
};

export default QuestionEditor;
