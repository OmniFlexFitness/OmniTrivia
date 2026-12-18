import { Category } from './types';

export const AVATARS = [
  '🐼', '🦊', '🦁', '🐯', '🐸', '🐙', '🦄', '🐲', '🤖', '👽', '👻', '🤡',
  '🤠', '🥳', '😎', '🤓', '😺', '😸', '🙈', '🙉', '🙊', '🐵', '🐶', '🐺',
  '🐗', '🐴', '🦓', '🦒', '🐘', '🦏', '🦛', '🐭', '🐹', '🐰', '🐿️', '🦔',
  '🦇', '🐻', '🐨', '🦘', '🦡', '🦃', '🐔', '🐓', '🐣', '🐤', '🐥', '🐦',
  '🦉', '🦅', '🦆', '🦢', '🦜', '🦩', '🦚', '🦈', '🐬', '🐳', '🐋', '🐟',
  '🐠', '🐡', '🦐', '🦞', '🦀', '🦑', '🐌', '🦋', '🐛', '🐜', '🐝', '🐞',
  // Costumes, for Code Red nights (and anyone who wants one the rest of the year).
  '🎃', '💀', '🧛', '🧟', '🧙', '🕷️', '😈', '🦴',
  // And for Neon Noel nights (or any other night someone feels festive).
  '🎅', '🤶', '⛄', '🦌', '🧝', '🎄', '🐧', '❄️'
];

export const AVATAR_COLORS = [
  'bg-slate-600', 'bg-red-500', 'bg-orange-500', 'bg-amber-500', 'bg-yellow-500', 
  'bg-lime-500', 'bg-green-500', 'bg-emerald-500', 'bg-teal-500', 'bg-cyan-500', 
  'bg-sky-500', 'bg-blue-500', 'bg-indigo-500', 'bg-violet-500', 'bg-purple-500', 
  'bg-fuchsia-500', 'bg-pink-500', 'bg-rose-500'
];

export const AVATAR_ACCESSORIES = [
  '', // None
  '👓', '🕶️', '🎩', '🧢', '👑', '🎧', '🎀', '🌹', '⭐', '🌙', '🔥', '💡', '🎮', '🎸', 
  '🍕', '🍔', '🏆', '🥇', '💎', '🎈', '🪄', '📷', '📱', '💻', '💼', '☂️',
  '🕯️', '🕸️', '🧹', '🪦',
  // Neon Noel's ('⭐' is already above).
  '🎁', '🔔', '🧣', '🎄'
];

export const CATEGORIES: Category[] = [
  { id: 'science', name: 'Science', icon: '🧬', color: 'bg-green-500' },
  { id: 'history', name: 'History', icon: '📜', color: 'bg-yellow-500' },
  { id: 'geography', name: 'Geography', icon: '🌍', color: 'bg-blue-500' },
  { id: 'entertainment', name: 'Pop Culture', icon: '🎬', color: 'bg-pink-500' },
  { id: 'sports', name: 'Sports', icon: '⚽', color: 'bg-orange-500' },
  { id: 'tech', name: 'Tech', icon: '💻', color: 'bg-purple-500' },
  { id: 'art', name: 'Art', icon: '🎨', color: 'bg-red-500' },
  { id: 'literature', name: 'Literature', icon: '📚', color: 'bg-indigo-500' },
  { id: 'music', name: 'Music', icon: '🎵', color: 'bg-teal-500' },
  { id: 'food', name: 'Food', icon: '🍔', color: 'bg-amber-500' },
];

/**
 * The seasonal category. Not in `CATEGORIES`, so an ordinary night never
 * draws it — a generated game under the Christmas theme deals it in as one of
 * its rounds instead (see `generateGame`), and a host can add it to any game
 * from the review screen's ADD A CATEGORY.
 */
export const CHRISTMAS_CATEGORY: Category = { id: 'christmas', name: 'Christmas', icon: '🎄', color: 'bg-red-500' };

export const BOT_NAMES = [
  'QuizMaster99', 'TriviaTitan', 'BrainyBot', 'FastFinger', 'KnowItAll', 'Guesser', 'SmartyPants', 'QuizWiz'
];

export const TIMER_DURATION = 15; // seconds per question

/**
 * Beat your opponent and that round's points count this many times over on
 * your total. It is what makes the running total mean something: it rewards
 * winning matchups, not just answering, and it is what the bracket is seeded
 * on after the qualifying rounds.
 */
export const WIN_MULTIPLIER = 1.5;
/**
 * A free-for-all's placement bonus: the round's 1st, 2nd and 3rd place count
 * this many times over on their totals. First matches WIN_MULTIPLIER, so
 * winning a round is worth what winning a matchup is in every other format;
 * second and third step down from it. Index 0 is 1st place.
 */
export const PLACE_MULTIPLIERS: readonly number[] = [1.5, 1.25, 1.1];
/**
 * Match play, the option that pairs with a free-for-all: this many rounds —
 * this many separate categories — make one match, and the best score across
 * them wins it. The field is held for the whole of a match: nobody is dealt in
 * part-way through one.
 */
export const MATCH_ROUNDS = 3;
/**
 * A player who lets this many questions in a row run out on the clock without
 * answering is marked away, and the room stops waiting on them. One missed
 * question is somebody thinking too long; two in a row is a phone face-down on
 * the table. Any answer, or a tap on NEXT, brings them straight back.
 */
export const INACTIVE_AFTER_MISSES = 2;
/** Games in the final — first to more than half takes the night. */
export const FINAL_BEST_OF = 3;
/** Rounds before the bracket, unless the host chooses otherwise. */
export const DEFAULT_QUALIFYING_ROUNDS = 2;
export const MAX_QUALIFYING_ROUNDS = 5;
// How long a finished question holds before moving on — on a player's phone
// ("locked in", with a button to skip it) and on the big screen ("everyone is
// locked in"). No answer is shown in either place; answers wait for the end of
// the match, so this is only a beat to mark the handover, not reading time.
export const REVEAL_DURATION = 3; // seconds

// Bots stand in for the players a real backend would carry. They answer at a
// believable spread of times so the "answered / still answering" counter on
// the broadcast means something during a question.
export const BOT_ACCURACY = 0.6;
export const BOT_MIN_THINK_SECONDS = 2;
export const BOT_MAX_THINK_SECONDS = TIMER_DURATION - 2;

/**
 * How many options an end-of-round category vote puts up. Four reads cleanly
 * on a phone and on a projector; a pool smaller than this offers what it has.
 */
export const CATEGORY_VOTE_OPTIONS = 4;

/**
 * The pool an end-of-round vote draws its options from, before the host has
 * edited one of their own.
 *
 * This is deliberately wider than `CATEGORIES` — that list is what a generated
 * game picks its rounds from, this one is what a room is asked what it wants
 * to play next time, and those are not the same question.
 */
export const DEFAULT_CATEGORY_POOL: Category[] = [
  ...CATEGORIES,
  { id: 'fitness', name: 'Fitness', icon: '🏋️', color: 'bg-lime-500' },
  { id: 'nutrition', name: 'Nutrition', icon: '🥗', color: 'bg-emerald-500' },
  { id: 'anatomy', name: 'Anatomy', icon: '🦴', color: 'bg-rose-500' },
  { id: 'supplements', name: 'Supplements', icon: '💊', color: 'bg-cyan-500' },
  { id: 'movies', name: 'Movies', icon: '🍿', color: 'bg-fuchsia-500' },
  { id: 'gaming', name: 'Video Games', icon: '🎮', color: 'bg-violet-500' },
  { id: 'space', name: 'Space', icon: '🚀', color: 'bg-sky-500' },
  { id: 'animals', name: 'Animals', icon: '🐘', color: 'bg-orange-500' },
  { id: 'mythology', name: 'Mythology', icon: '🏛️', color: 'bg-amber-500' },
  { id: 'internet', name: 'Internet Culture', icon: '📡', color: 'bg-pink-500' },
];

/**
 * The question template and the guide to it, both in the public repository.
 * The import screen links to them, so a host on the deployed site can start
 * from the template without a copy of the code.
 */
export const QUESTION_TEMPLATE = {
  download: 'https://github.com/OmniFlexFitness/OmniTrivia/raw/master/questions.template.xlsx',
  guide: 'https://github.com/OmniFlexFitness/OmniTrivia/blob/master/QUESTION_FORMAT.md',
} as const;

/**
 * The premade question bank — the set a host plays when they have not written
 * anything themselves.
 *
 * It is an ordinary public Google Sheet in the format `QUESTION_FORMAT.md`
 * describes, read through the same importer as any other sheet, so the only
 * thing that makes it the default is that the app already knows the URL.
 * Questions added to the sheet are live in the app the next time a host loads
 * it — there is nothing to rebuild and nothing to redeploy.
 *
 * Swapping in a different bank is a one-line change here. Anything hosted this
 * way has to be shared as "anyone with the link can view", or every host gets
 * a 404 instead of a game.
 */
export const DEFAULT_QUESTION_BANK = {
  name: 'the OmniTrivia question bank',
  /** What the load button calls it. */
  label: 'OmniTrivia Question Bank',
  url: 'https://docs.google.com/spreadsheets/d/1tEnMpZmax8QIyIrQvKOb5vuXdBhXRhcMh7wP3_CDIXc/edit?gid=2001#gid=2001',
  /** Roughly what is in it, for the screen that offers it. */
  blurb: 'Hundreds of ready-made questions across general knowledge, geography, history, science, music, film and TV, food, sport and more.',
} as const;
