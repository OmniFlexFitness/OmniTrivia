import React, { useState } from 'react';
import CodeRedBadge from "./CodeRedBadge";
import NeonNoelBadge from "./NeonNoelBadge";
import ThemeToggle from "./ThemeToggle";
import { useGame } from '../context/GameContext';
import Button from './Button';
import Instructions from './Instructions';
import CategoryPoolManager from './CategoryPoolManager';
import { MIN_HOST_PASSWORD_LENGTH, suggestHostPassword } from '../services/proof';
import { Settings, ArrowRight, KeyRound, Library, ListPlus, Loader2, RefreshCw, Upload, AlertTriangle } from 'lucide-react';
import LosersBracketToggle from './LosersBracketToggle';
import QualifyingRoundsControl from "./QualifyingRoundsControl";
import RoundRobinToggle from "./RoundRobinToggle";
import FreeForAllToggle from "./FreeForAllToggle";
import MatchPlayToggle from "./MatchPlayToggle";
import BotsToggle from './BotsToggle';
import TypedAnswersToggle from './TypedAnswersToggle';
import DifficultyPicker from './DifficultyPicker';
import QuestionFormatsPicker from './QuestionFormatsPicker';
import SavedDraftsPanel from './SavedDraftsPanel';
import { readFormatPreference, saveFormatPreference } from '../services/formatPreference';
import { QuestionType } from '../types';

const HostConfigScreen: React.FC = () => {
  const {
    generateGame,
    loading,
    error,
    initImport,
    loadQuestionBank,
    gameName,
    setGameName,
    hostPassword,
    setHostPassword,
    losersBracket,
    setLosersBracket,
    qualifyingRounds,
    setQualifyingRounds,
    roundRobin,
    setRoundRobin,
    freeForAll,
    setFreeForAll,
    matchPlay,
    setMatchPlay,
    botsEnabled,
    setBotsEnabled,
    typedAnswersEnabled,
    setTypedAnswersEnabled,
    questionDifficulty,
    setQuestionDifficulty,
    theme,
    setTheme,
  } = useGame();
  // Seven covers two qualifying rounds, a seeded bracket for eight and a
  // best-of-3 final; the lobby says exactly how many the room needs.
  const [rounds, setRounds] = useState(7);
  const [questions, setQuestions] = useState(5);
  const [showPool, setShowPool] = useState(false);
  const [formats, setFormats] = useState<QuestionType[]>(readFormatPreference);
  const chooseFormats = (next: QuestionType[]) => {
    setFormats(next);
    saveFormatPreference(next);
  };
  // The bank is fetched over the network, so this screen owns a spinner of its
  // own rather than borrowing the one that says GENERATING GAME CONTENT.
  const [loadingBank, setLoadingBank] = useState(false);

  // Blank is fine — a password is suggested when the lobby opens, and the
  // lobby shows whatever it ended up being. Two characters is not fine, and
  // the place to say so is before a room is waiting on this game.
  const password = hostPassword.trim();
  const passwordTooShort =
    password.length > 0 && password.length < MIN_HOST_PASSWORD_LENGTH;

  const handleGenerate = () => {
    if (passwordTooShort) return;
    generateGame(rounds, questions, formats);
  };

  // The sliders above are the shape of the game either way round. An import
  // that arrived without them is what turned a 40-question file into one
  // 40-question round.
  const handleImport = () => {
    if (passwordTooShort) return;
    initImport(rounds, questions);
  };

  // The premade set: no API key, no spreadsheet, no questions to write. It
  // lands on the same WHAT TO PLAY screen an imported file does, because a
  // bank of several hundred questions is a library and still has to be cut
  // down to the night that was dialled in above.
  const handleQuestionBank = async () => {
    if (passwordTooShort || loadingBank) return;
    setLoadingBank(true);
    await loadQuestionBank(rounds, questions);
    setLoadingBank(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-900 text-white">
        <Loader2 size={64} className="text-neon-blue animate-spin mb-4" />
        <p className="text-xl font-mono animate-pulse">GENERATING GAME CONTENT...</p>
        <p className="text-slate-400 mt-2">Creating {rounds} rounds of trivia</p>
        <p className="text-slate-600 text-sm mt-4">This falls back to placeholder questions if the API cannot be reached.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-slate-900">
      {showPool && <CategoryPoolManager onClose={() => setShowPool(false)} />}

      <div className="w-full max-w-md mb-4">
        <Instructions guide="hostConfig" />
      </div>

      <div className="w-full max-w-md bg-slate-800 border border-slate-700 p-8 rounded-2xl shadow-2xl">
        <div className="flex items-center gap-3 mb-8">
          <Settings className="text-neon-blue" size={32} />
          <h2 className="text-3xl font-bold text-white">GAME SETUP</h2>
          <CodeRedBadge size="sm" label="" className="ml-auto" />
          <NeonNoelBadge size="sm" label="" className="ml-auto" />
        </div>

        {error && (
          <div className="bg-red-900/50 border border-red-500 text-red-300 p-4 rounded-lg mb-6 flex items-center gap-3">
            <AlertTriangle className="shrink-0" />
            <span className="text-sm">{error}</span>
          </div>
        )}

        <div className="space-y-8">
          {/* A set already shaped on the review screen, kept on this device.
              First, because a host with one usually came back for it. Renders
              nothing when there are no drafts. */}
          <SavedDraftsPanel
            blockedReason={
              passwordTooShort
                ? `The host password needs at least ${MIN_HOST_PASSWORD_LENGTH} characters before a draft can be opened.`
                : null
            }
          />

          <div>
            <label className="block text-slate-400 mb-2 text-sm uppercase tracking-wider">Game Name</label>
            <input
              type="text"
              value={gameName}
              onChange={(e) => setGameName(e.target.value)}
              placeholder="Thursday Night Trivia"
              maxLength={60}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white focus:border-neon-blue outline-none"
            />
            <p className="text-xs text-slate-500 mt-2">
              What this game is called. The PIN is just the code players type to
              get in — it is not the name of the room.
            </p>
          </div>

          {/* The one thing on this screen that is not about the questions.
              A host's window is the whole game, so a host who loses it needs
              something to prove the game is theirs — and the moment to decide
              that is before there is a room waiting on them. */}
          <div>
            <label className="block text-slate-400 mb-2 text-sm uppercase tracking-wider">
              Host Password
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={hostPassword}
                onChange={(e) => setHostPassword(e.target.value)}
                placeholder="something you will remember"
                maxLength={64}
                className="flex-1 bg-slate-900 border border-slate-600 rounded-lg p-3 text-white font-mono focus:border-neon-yellow outline-none"
              />
              <button
                type="button"
                onClick={() => setHostPassword(suggestHostPassword())}
                title="Suggest another"
                className="px-3 rounded-lg border border-slate-600 text-slate-400 hover:text-neon-yellow hover:border-neon-yellow transition-colors"
              >
                <RefreshCw size={16} />
              </button>
            </div>
            <p
              className={`text-xs mt-2 flex items-start gap-1.5 ${
                passwordTooShort ? 'text-amber-300' : 'text-slate-500'
              }`}
            >
              <KeyRound size={13} className="shrink-0 mt-0.5 text-neon-yellow" />
              <span>
                {passwordTooShort
                  ? `At least ${MIN_HOST_PASSWORD_LENGTH} characters — this is the only thing that gets the game back if this window dies.`
                  : 'Write this down. With it and the PIN you can take this game back from any device — after a reload, a closed tab, or a dead laptop.'}
              </span>
            </p>
          </div>

          <div>
            <label className="block text-slate-400 mb-2 text-sm uppercase tracking-wider">Number of Rounds</label>
            <div className="flex items-center gap-4">
              <input 
                type="range" 
                min="1" 
                max="15" 
                value={rounds} 
                onChange={(e) => setRounds(parseInt(e.target.value))}
                className="flex-1 h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-neon-pink"
              />
              <span className="text-2xl font-mono font-bold text-neon-pink w-12 text-center">{rounds}</span>
            </div>
          </div>

          <div>
            <label className="block text-slate-400 mb-2 text-sm uppercase tracking-wider">Questions per Round</label>
            <div className="flex items-center gap-4">
              <input 
                type="range" 
                min="1" 
                max="20" 
                value={questions} 
                onChange={(e) => setQuestions(parseInt(e.target.value))}
                className="flex-1 h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-neon-blue"
              />
              <span className="text-2xl font-mono font-bold text-neon-blue w-12 text-center">{questions}</span>
            </div>
            <p className="text-xs text-slate-500 mt-2">
              Both of these apply to an import too — a file with more categories
              or more questions than this is trimmed to fit, and you choose what
              is kept.
            </p>
          </div>

          {/* The shape of the night, not of the questions — but it decides
              how many rounds the night needs, so it belongs beside the two
              sliders that say how many there are. A round robin has no
              bracket, so the bracket's own settings step aside for it. */}
          <FreeForAllToggle
            enabled={freeForAll}
            onChange={setFreeForAll}
            matchPlay={matchPlay}
          />

          {/* Pairs with the free-for-all: it groups that format's rounds
              into matches, so there is nothing for it to do without one. */}
          {freeForAll && (
            <MatchPlayToggle enabled={matchPlay} onChange={setMatchPlay} />
          )}

          {/* A free-for-all has nobody to pair, so every pairing format
              steps aside for it. */}
          {!freeForAll && (
            <RoundRobinToggle enabled={roundRobin} onChange={setRoundRobin} />
          )}

          {!freeForAll && !roundRobin && (
            <>
              <QualifyingRoundsControl
                rounds={qualifyingRounds}
                onChange={setQualifyingRounds}
              />

              <LosersBracketToggle
                enabled={losersBracket}
                onChange={setLosersBracket}
                qualifying={qualifyingRounds}
              />
            </>
          )}

          {/* Bots fill a lobby for a host testing alone. A real night does
              not want them, and the place to say so is before the lobby
              starts seating them. */}
          <BotsToggle enabled={botsEnabled} onChange={setBotsEnabled} stage="setup" />

          {/* The room's theme — Neon, Code Red or Neon Noel. Only looks, so
              it can wait until the lobby or the middle of the game — but it
              is here too. */}
          <ThemeToggle theme={theme} onChange={setTheme} />

          {/* One switch for the format a room likes least, applied to every
              way questions come in — so it sits above the picker that only
              shapes generated games. */}
          <TypedAnswersToggle enabled={typedAnswersEnabled} onChange={setTypedAnswersEnabled} />

          {/* How hard Claude pitches a generated game. High school by
              default: the first nights were pitched at people who follow
              the subject, and the room guessed. */}
          <DifficultyPicker level={questionDifficulty} onChange={setQuestionDifficulty} />

          <QuestionFormatsPicker
            selected={formats}
            onChange={chooseFormats}
            typedAnswers={typedAnswersEnabled}
          />

          <div className="pt-4 space-y-3">
            <Button onClick={handleGenerate} fullWidth variant="neon" disabled={passwordTooShort || loadingBank} className="flex items-center justify-center gap-2">
              GENERATE & REVIEW <ArrowRight />
            </Button>
            {/* The premade set, and the only one of these three that needs
                neither an API key nor a file. It is the answer to "I just want
                to run a trivia night", so it sits above the file picker and
                says what it is rather than making the host go and look. */}
            <div>
              <Button
                onClick={handleQuestionBank}
                fullWidth
                variant="secondary"
                disabled={passwordTooShort || loadingBank}
                className="flex items-center justify-center gap-2 border-neon-blue/60 text-neon-blue"
              >
                {loadingBank ? (
                  <>
                    <Loader2 size={18} className="animate-spin" /> LOADING THE QUESTION BANK…
                  </>
                ) : (
                  <>
                    <Library size={18} /> USE THE QUESTION BANK
                  </>
                )}
              </Button>
              <p className="text-xs text-slate-500 mt-2">
                Hundreds of ready-made questions across thirty-odd categories.
                No API key, nothing to write — you still pick what to play and
                review it before anyone sees it.
              </p>
            </div>
            <Button onClick={handleImport} fullWidth variant="secondary" disabled={passwordTooShort || loadingBank} className="flex items-center justify-center gap-2 border-slate-600">
              <Upload size={18} /> IMPORT MY OWN QUESTIONS
            </Button>
            {/* The pool is not part of this game's setup — it is the standing
                list the end-of-round vote offers — but this is where a host is
                already thinking about categories. */}
            <button
              onClick={() => setShowPool(true)}
              className="w-full flex items-center justify-center gap-2 text-xs font-mono uppercase tracking-widest text-slate-500 hover:text-neon-blue transition-colors pt-1"
            >
              <ListPlus size={14} /> edit the category pool
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HostConfigScreen;