import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BroadcastSnapshot,
  Category,
  GamePhase,
  LaneStatus,
  PublicLane,
  PublicPlayer,
  PublicSeat,
  Question,
  RemoteCommand,
} from "../types";
import {
  PLAYER_ATTACH_TIMEOUT_MS,
  attachRoomChannel,
  canReachOtherDevices,
  claimRoomAsHost,
  detachRoomChannel,
  deviceIdentity,
  fetchHostState,
  pinFromUrl,
  pinViewToUrl,
  postMessage,
  reloadForNewBuild,
  roomFailureReason,
  snapshotFit,
  subscribeToMessages,
} from "../services/broadcastBus";
import { hostProof, remoteSignature } from "../services/proof";
import {
  LOCAL_UID,
  REMOTE_HEARTBEAT_MS,
  describeDevice,
  isPairingKey,
  pairingKeyFromHash,
  passwordSpellings,
} from "../services/remoteControl";
import { parseHostEnvelope, readHostSession } from "../services/hostSession";
import { buildReveal, publicAwayIds, seatsOf } from "../services/snapshot";
import {
  categoryOfMatch,
  fieldIsHeldFor,
  gameFormat,
  isFreeForAllRound,
  isMatchCloser,
  matchCountFor,
  matchLength,
  matchNumberOf,
  matchWinnerId,
  matchupById,
  roundRobinRounds,
  roundsToDecide,
  sideOf,
} from "../services/bracket";
import AvatarDisplay from "./AvatarDisplay";
import PrizePodium from "./PrizePodium";
import MatchBoard, { MatchLedger } from "./MatchBoard";
import { matchPlanText } from "./MatchPlayToggle";
import RoundPlacings from "./RoundPlacings";
import { PLACE_MULTIPLIER_TEXT } from "./FreeForAllToggle";
import QualifyingRoundsControl from "./QualifyingRoundsControl";
import { AVATARS, FINAL_BEST_OF, MATCH_ROUNDS } from "../constants";
import BracketView, { MatchupCard, SideTag } from "./BracketView";
import CategoryVotePanel from "./CategoryVotePanel";
import CategoryLikeButton from "./CategoryLikeButton";
import { BroadcastTextForm } from "./BroadcastTextEditor";
import {
  DEFAULT_BROADCAST_SUBTITLE,
  DEFAULT_BROADCAST_TITLE,
  renderBroadcastText,
} from "../services/broadcastText";
import SpectatorWheel from "./SpectatorWheel";
import Button from "./Button";
import ThemeToggle from "./ThemeToggle";
import CodeRedBadge from "./CodeRedBadge";
import NeonNoelBadge from "./NeonNoelBadge";
import { themeInfo, useApplyTheme } from "../services/theme";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Flag,
  Hourglass,
  KeyRound,
  Layers,
  ListChecks,
  Loader2,
  LogOut,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  ShieldAlert,
  Shuffle,
  SkipForward,
  TimerOff,
  Swords,
  Tablet,
  Trophy,
  Users,
  Zap,
} from "lucide-react";

/**
 * The host's remote — the round, run from a tablet on the floor.
 *
 * The host's own window keeps running the game: it holds the questions, scores
 * every answer and drives the big screen. This screen is a second set of hands
 * on it. It renders the same snapshot the projector does, and every button on
 * it sends a command the host window carries out with the very code its own
 * buttons call. So walking the room with an iPad changes where the host is
 * standing, not who is running the game.
 *
 * Getting in takes the PIN and the host password — the same two things that
 * take a lost game back — because this screen can end a round in front of a
 * room. The password never leaves this device: it becomes the proof, and the
 * proof only ever signs a hello bound to this device's identity (see
 * `services/remoteControl`).
 */

/** Where this remote remembers what it signed in with, for a reload. */
const SESSION_KEY = "omnitrivia:remote";

/** How long a command may go unanswered before the remote says so. */
const ACK_TIMEOUT_MS = 6000;

/** How often scores are re-read while a round is played — the host saves every 6s. */
const LIVE_SCORE_REFRESH_MS = 6000;

/** One player's points as the host window has them, ahead of the snapshot. */
interface LiveScore {
  score: number;
  roundScore: number;
}

/** How often to ask again when the host window has not answered a hello. */
const HELLO_RETRY_MS = 5000;

/** No word from the host window for this long and the remote says so. */
const HOST_TIMEOUT_MS = 8000;

type Status =
  | "signin"
  | "connecting"
  | "waiting"
  | "ready"
  | "wrong-password"
  | "no-game"
  | "unreachable"
  | "denied";

interface StoredRemote {
  pin: string;
  /**
   * The proofs this remote can sign with: one from a pairing QR, or one per
   * spelling of a typed password. Which of them is the right one only the
   * host window can say, and it says so by letting the remote in.
   */
  proofs: string[];
}

const readStored = (pin: string | null): StoredRemote | null => {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredRemote> & { proof?: string };
    // An earlier build kept a single proof.
    const proofs = Array.isArray(stored?.proofs)
      ? stored.proofs.filter(isPairingKey)
      : isPairingKey(stored?.proof)
        ? [stored.proof]
        : [];
    if (!stored?.pin || proofs.length === 0) return null;
    return !pin || stored.pin === pin ? { pin: stored.pin, proofs } : null;
  } catch {
    return null;
  }
};

const writeStored = (stored: StoredRemote | null): void => {
  try {
    if (stored) window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(stored));
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // No session storage: a reload asks for the password again.
  }
};

/**
 * What this page was opened with: a pairing key from the host's QR code, or
 * whatever this tab signed in with before a reload.
 *
 * A key read off the address is taken straight back out of it, so it does not
 * sit in the address bar, in this tab's history, or in a link somebody copies
 * from it.
 */
const initialRemote = (): StoredRemote | null => {
  const pin = pinFromUrl();
  try {
    const key = pairingKeyFromHash(window.location.hash);
    if (key && pin) {
      const url = new URL(window.location.href);
      url.hash = "";
      window.history.replaceState(null, "", url.toString());
      const paired = { pin, proofs: [key] };
      writeStored(paired);
      return paired;
    }
  } catch {
    // An address this browser will not rewrite: fall back to what is stored.
  }
  return readStored(pin);
};

const newId = (prefix: string) =>
  `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;

interface Feedback {
  commandId: string;
  label: string;
  state: "sent" | "done" | "refused" | "silent";
  reason?: string;
}

/* ------------------------------------------------------------------ *
 * The link to the host window
 * ------------------------------------------------------------------ */

const useRemoteLink = () => {
  const [initial] = useState(initialRemote);
  const [pin, setPin] = useState<string | null>(() => initial?.pin ?? pinFromUrl());
  const [proofs, setProofs] = useState<string[] | null>(() => initial?.proofs ?? null);
  const [status, setStatus] = useState<Status>(() => (initial ? "connecting" : "signin"));
  const [snapshot, setSnapshot] = useState<BroadcastSnapshot | null>(null);
  const [hostSeenAt, setHostSeenAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [answers, setAnswers] = useState<Map<string, Question>>(new Map());
  /** Each player's rejoin code, for the one who has lost theirs. */
  const [codes, setCodes] = useState<Map<string, string>>(new Map());
  // Scores as the host window has them right now. The snapshot holds a
  // round's points back until it is over — the room is not told who is
  // ahead mid-match — but the host's own desk shows them live, and so does
  // this. Empty when the saved game cannot be read.
  const [liveScores, setLiveScores] = useState<Map<string, LiveScore>>(new Map());
  /** The proof the database accepted, which is what reads the saved game. */
  const [readProof, setReadProof] = useState<string | null>(null);
  const canReadGame = readProof !== null;

  const controllerId = useRef(newId("remote"));
  const uidRef = useRef<string>(LOCAL_UID);
  const statusRef = useRef(status);
  statusRef.current = status;
  const lastHello = useRef(0);
  const followingHost = useRef<string | null>(null);
  const ackTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const sendHello = useCallback(() => {
    if (!pin || !proofs?.length) return;
    const at = Date.now();
    // An "unbound" answer and a reclaimed room can both ask for one at once.
    if (at - lastHello.current < 1500) return;
    lastHello.current = at;
    const [first, ...rest] = proofs.map((proof) =>
      remoteSignature(proof, pin, uidRef.current, controllerId.current),
    );
    postMessage({
      type: "remote-hello",
      pin,
      controllerId: controllerId.current,
      label: describeDevice(),
      signature: first,
      alternates: rest.length ? rest : undefined,
    });
  }, [pin, proofs]);

  /* --- connecting, and proving the password --- */
  useEffect(() => {
    if (!pin || !proofs?.length) return;
    let cancelled = false;

    void (async () => {
      setStatus("connecting");
      setReadProof(null);
      const remote = canReachOtherDevices();

      if (remote) {
        const attached = await attachRoomChannel(pin, false, PLAYER_ATTACH_TIMEOUT_MS);
        if (cancelled) return;
        if (!attached) {
          setStatus(roomFailureReason() === "denied" ? "denied" : "unreachable");
          return;
        }
        uidRef.current = (await deviceIdentity()) ?? LOCAL_UID;

        // Proving the password to the database as well is what lets this
        // device read the saved game — the answers, and every player's rejoin
        // code. It is not what gets the remote in: the host window decides
        // that, from the signed hello below. So a refusal here is not a wrong
        // password. It is just as often a database whose rules predate this
        // (the live site's did), and the remote works without it.
        for (const proof of proofs) {
          const claim = await claimRoomAsHost(pin, proof);
          if (cancelled) return;
          if (claim === "missing") {
            setStatus("no-game");
            return;
          }
          if (claim === "ok") {
            setReadProof(proof);
            break;
          }
          if (claim === "unreachable") break;
        }
      } else {
        // No network: the only host this can reach is a window of this same
        // browser, which keeps its own copy of the game to check against.
        const local = readHostSession(pin);
        const matching = local ? proofs.find((proof) => proof === local.proof) : undefined;
        if (local && !matching) {
          writeStored(null);
          setStatus("wrong-password");
          return;
        }
        setReadProof(matching ?? null);
        uidRef.current = LOCAL_UID;
      }

      if (cancelled) return;
      writeStored({ pin, proofs });
      setStatus("waiting");
      lastHello.current = 0;
      sendHello();
    })();

    return () => {
      cancelled = true;
    };
  }, [pin, proofs, sendHello]);

  // Leaving the page leaves the room.
  useEffect(() => () => void detachRoomChannel(), []);

  /* --- listening --- */
  useEffect(() => {
    if (!pin || !proofs) return;

    return subscribeToMessages((message) => {
      switch (message.type) {
        case "snapshot": {
          const fit = snapshotFit(message.snapshot);
          if (fit === "sender-is-newer") {
            reloadForNewBuild();
            return;
          }
          if (fit !== "ok" || message.snapshot.gamePin !== pin) return;
          followingHost.current = message.snapshot.hostId;
          setSnapshot(message.snapshot);
          setHostSeenAt(Date.now());
          return;
        }
        case "host-heartbeat":
          // Only the host whose game this is — a heartbeat carries no PIN.
          if (followingHost.current === message.hostId) setHostSeenAt(Date.now());
          return;
        case "remote-welcome":
          if (message.controllerId !== controllerId.current) return;
          setStatus("ready");
          return;
        case "remote-rejected":
          if (message.controllerId !== controllerId.current) return;
          if (message.reason === "password") {
            writeStored(null);
            setStatus("wrong-password");
          } else {
            // The host window has forgotten this remote — it reloaded, or the
            // game was taken back on another device. Introduce it again.
            setStatus("waiting");
            sendHello();
          }
          return;
        case "host-reclaimed":
          if (message.pin !== pin) return;
          setStatus("waiting");
          lastHello.current = 0;
          sendHello();
          return;
        case "remote-ack": {
          if (message.controllerId !== controllerId.current) return;
          clearTimeout(ackTimers.current.get(message.commandId));
          ackTimers.current.delete(message.commandId);
          setFeedback((current) =>
            current?.commandId === message.commandId
              ? {
                  ...current,
                  state: message.ok ? "done" : "refused",
                  reason: message.reason,
                }
              : current,
          );
          return;
        }
        default:
          return;
      }
    });
  }, [pin, proofs, sendHello]);

  /* --- staying in touch --- */
  useEffect(() => {
    if (!pin || !proofs) return;

    const beat = setInterval(() => {
      setNow(Date.now());
      const current = statusRef.current;
      if (current === "ready") {
        postMessage({ type: "remote-heartbeat", pin, controllerId: controllerId.current });
      } else if (current === "waiting") {
        // Nobody answered the last hello: the laptop may be asleep, or the
        // hello went out before its window was listening.
        if (Date.now() - lastHello.current >= HELLO_RETRY_MS) sendHello();
      }
    }, REMOTE_HEARTBEAT_MS);

    return () => clearInterval(beat);
  }, [pin, proofs, sendHello]);

  /* --- the answer key, for reading out on the floor --- */
  const fetchedAt = useRef(0);
  const refreshAnswers = useCallback(async (minGapMs = 4000) => {
    if (!pin || !readProof) return;
    if (Date.now() - fetchedAt.current < minGapMs) return;
    fetchedAt.current = Date.now();

    const state = canReachOtherDevices()
      ? parseHostEnvelope((await fetchHostState(pin))?.payload)?.state
      : readHostSession(pin)?.state;
    if (!state) return;

    const map = new Map<string, Question>();
    state.roundsConfig.forEach((round) =>
      round.questions.forEach((question) => map.set(question.id, question)),
    );
    state.questionsQueue.forEach((question) => map.set(question.id, question));
    setAnswers(map);

    const codeMap = new Map<string, string>();
    const scoreMap = new Map<string, LiveScore>();
    state.players.forEach((player) => {
      if (player.rejoinCode) codeMap.set(player.id, player.rejoinCode);
      scoreMap.set(player.id, { score: player.score, roundScore: player.roundScore ?? 0 });
    });
    setCodes(codeMap);
    setLiveScores(scoreMap);
  }, [pin, readProof]);

  // Only when the snapshot names a question this remote cannot answer: the
  // saved game carries every round's questions, so one read usually covers
  // the night.
  useEffect(() => {
    if (!snapshot) return;
    const ids = [
      snapshot.question?.id,
      ...snapshot.lanes.flatMap((lane) => seatsOf(lane).map((seat) => seat.question?.id)),
    ].filter((id): id is string => Boolean(id));
    if (ids.some((id) => !answers.has(id))) void refreshAnswers();
  }, [snapshot, answers, refreshAnswers]);

  // A player who joined since the last read has a code this remote has not
  // seen. Checked less eagerly than the answers: somebody who joined without
  // one would otherwise have the whole game re-read every few seconds.
  useEffect(() => {
    if (!snapshot) return;
    const missing = snapshot.players.some(
      (player) => !player.isBot && !player.isHost && !codes.has(player.id),
    );
    if (missing) void refreshAnswers(15000);
  }, [snapshot, codes, refreshAnswers]);

  // While a round is being played the saved game is re-read on the host's own
  // save cadence, so the scores here keep up with the desk's.
  const playing = snapshot?.phase === GamePhase.PLAYING;
  useEffect(() => {
    if (!playing || !readProof) return;
    void refreshAnswers(0);
    const timer = setInterval(() => void refreshAnswers(LIVE_SCORE_REFRESH_MS), LIVE_SCORE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [playing, readProof, refreshAnswers]);

  /* --- sending --- */
  const send = useCallback(
    (command: RemoteCommand, label: string) => {
      if (!pin) return;
      const commandId = newId("cmd");
      setFeedback({ commandId, label, state: "sent" });
      postMessage({
        type: "remote-command",
        pin,
        controllerId: controllerId.current,
        commandId,
        command,
      });
      ackTimers.current.set(
        commandId,
        setTimeout(() => {
          setFeedback((current) =>
            current?.commandId === commandId && current.state === "sent"
              ? { ...current, state: "silent" }
              : current,
          );
        }, ACK_TIMEOUT_MS),
      );
    },
    [pin],
  );

  const signIn = (nextPin: string, password: string) => {
    pinViewToUrl(nextPin);
    setPin(nextPin);
    setProofs(passwordSpellings(password).map((spelling) => hostProof(nextPin, spelling)));
  };

  const signOut = () => {
    writeStored(null);
    void detachRoomChannel();
    setProofs(null);
    setSnapshot(null);
    setAnswers(new Map());
    setStatus("signin");
  };

  const hostLive = hostSeenAt > 0 && now - hostSeenAt < HOST_TIMEOUT_MS;

  return {
    pin,
    status,
    snapshot,
    hostLive,
    feedback,
    answers,
    codes,
    liveScores,
    canReadGame,
    send,
    signIn,
    signOut,
  };
};

type Send = (command: RemoteCommand, label: string) => void;

/* ------------------------------------------------------------------ *
 * Signing in
 * ------------------------------------------------------------------ */

const SignIn: React.FC<{
  pin: string | null;
  status: Status;
  onSubmit: (pin: string, password: string) => void;
}> = ({ pin, status, onSubmit }) => {
  const [pinValue, setPinValue] = useState(pin ?? "");
  const [password, setPassword] = useState("");
  const validPin = /^\d{4}$/.test(pinValue);

  const problem =
    status === "wrong-password"
      ? `That host password does not match the game on PIN ${pinValue}.`
      : status === "no-game"
        ? `No game is running on PIN ${pinValue}.`
        : status === "unreachable"
          ? "Could not reach the game server from this device. Check its Wi-Fi and try again."
          : status === "denied"
            ? "The game server is refusing every device — its database rules have not been published (see MULTIPLAYER.md)."
            : null;

  return (
    <div className="min-h-screen tron-backdrop flex items-center justify-center p-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (validPin && password.trim()) onSubmit(pinValue, password.trim());
        }}
        className="w-full max-w-md bg-slate-800 border border-slate-700 rounded-2xl p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-center gap-3">
          <Tablet className="text-neon-blue" size={30} />
          <div>
            <h1 className="text-2xl font-black text-white">HOST REMOTE</h1>
            <p className="text-xs text-slate-400">
              Run the round from anywhere in the room. The host window keeps
              running the game — this drives it.
            </p>
          </div>
        </div>

        {problem && (
          <div className="flex items-start gap-2 text-sm text-amber-200 bg-amber-500/10 border border-amber-500/40 rounded-lg p-3">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            {problem}
          </div>
        )}

        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-slate-400 mb-1">
            Game PIN
          </span>
          <input
            value={pinValue}
            onChange={(event) => setPinValue(event.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            autoComplete="off"
            className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-3xl text-center font-mono tracking-[0.3em] text-white focus:border-neon-blue outline-none"
          />
        </label>

        <label className="block">
          <span className="block text-xs uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1.5">
            <KeyRound size={12} className="text-neon-yellow" /> Host password
          </span>
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="off"
            autoCapitalize="characters"
            className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-xl font-mono text-white focus:border-neon-yellow outline-none"
          />
          <span className="block text-[11px] text-slate-500 mt-1">
            The one on the host's lobby screen. It stays on this device — only a
            signature made with it is sent.
          </span>
        </label>

        <Button
          type="submit"
          variant="neon"
          fullWidth
          disabled={!validPin || !password.trim() || status === "connecting"}
          className="flex items-center justify-center gap-2 h-14 text-lg"
        >
          {status === "connecting" ? (
            <>
              <Loader2 className="animate-spin" size={18} /> CONNECTING…
            </>
          ) : (
            <>
              TAKE THE REMOTE <ArrowRight size={18} />
            </>
          )}
        </Button>

        {!canReachOtherDevices() && (
          <p className="text-[11px] text-slate-500">
            Multiplayer is not configured in this build, so a remote only
            reaches a host window in this same browser.
          </p>
        )}
      </form>
    </div>
  );
};

/* ------------------------------------------------------------------ *
 * Pieces
 * ------------------------------------------------------------------ */

const Card: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  action,
  children,
}) => (
  <section className="bg-slate-800/60 border border-slate-700 rounded-2xl p-4">
    <div className="flex items-center justify-between mb-3">
      <h2 className="text-xs font-mono uppercase tracking-[0.2em] text-slate-400">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

/** Everybody in a list, face and name — the lobby, and a round with no pairings to draw. */
const Roster: React.FC<{ players: PublicPlayer[] }> = ({ players }) => (
  <div className="flex flex-wrap gap-3">
    {players.map((player) => (
      <div key={player.id} className="flex flex-col items-center gap-1 w-16">
        <AvatarDisplay
          avatar={player.avatar}
          color={player.avatarColor}
          accessory={player.avatarAccessory}
          size="md"
        />
        <span className="text-[11px] text-slate-300 truncate w-full text-center">
          {player.name}
        </span>
      </div>
    ))}
  </div>
);

/** A button big enough to hit with a thumb while walking. */
const Big: React.FC<React.ComponentProps<typeof Button>> = ({ className = "", ...props }) => (
  <Button
    {...props}
    className={`flex items-center justify-center gap-2 min-h-[3.25rem] text-sm hover:scale-100 ${className}`}
  />
);

/**
 * Whether the host is still to answer the question at this place in the
 * round themselves. The desk holds the answer key back until they are
 * through it, so a host playing their own seat does not read the answer
 * before they have given one — and so does this.
 */
const hostStillOn = (snapshot: BroadcastSnapshot, index: number): boolean => {
  if (!snapshot.hostAnswering) return false;
  const host = snapshot.players.find((player) => player.isHost);
  const seat = host
    ? snapshot.lanes.flatMap(seatsOf).find((candidate) => candidate.playerId === host.id)
    : undefined;
  if (!seat || seat.status === LaneStatus.DONE) return false;
  return (
    index > seat.completed ||
    (index === seat.completed && seat.status !== LaneStatus.REVEAL)
  );
};

/**
 * The answer to one question, hidden until the host asks — players walk past.
 * Mounted per question (callers key it by id), so a peek at one answer never
 * carries over to show the next one unasked.
 */
const AnswerPeek: React.FC<{
  question: Question | undefined;
  canRead: boolean;
  /** The host has not answered this one on their own seat yet. */
  held?: boolean;
}> = ({ question, canRead, held = false }) => {
  const [shown, setShown] = useState(false);

  if (held) {
    return (
      <div className="text-xs text-slate-500">
        Answer it on your own seat first — the key shows once you are through it,
        or switch your answering off.
      </div>
    );
  }

  if (!question) {
    return (
      <div className="text-xs text-slate-500">
        {canRead ? "Fetching the answer…" : "Answers are on the host's desk only."}
      </div>
    );
  }

  const reveal = buildReveal(question);
  return (
    <button
      onClick={() => setShown((value) => !value)}
      className="w-full flex items-start gap-2 text-left bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2"
    >
      {shown ? <Eye size={16} className="text-green-400 mt-0.5" /> : <EyeOff size={16} className="text-slate-500 mt-0.5" />}
      <span className="flex-1 min-w-0">
        <span className="block text-[10px] font-mono uppercase tracking-widest text-slate-500">
          Answer
        </span>
        {shown ? (
          <>
            <span className="block font-bold text-green-400">{reveal.label}</span>
            {reveal.explanation && (
              <span className="block text-xs text-slate-400 mt-1 leading-snug">
                {reveal.explanation}
              </span>
            )}
          </>
        ) : (
          <span className="block text-slate-500 text-sm">Tap to show</span>
        )}
      </span>
    </button>
  );
};

const seatLine = (seat: PublicSeat, questions: number): string => {
  if (seat.status === LaneStatus.DONE) return "through the round";
  const where = `Q${Math.min(seat.completed + 1, questions)}/${questions}`;
  if (seat.status === LaneStatus.REVEAL) {
    const how = seat.revealReason === "time" && !seat.answered ? "timed out" : "locked in";
    return `${where} · ${how}${seat.revealSecondsLeft > 0 ? ` · next in ${seat.revealSecondsLeft}s` : ""}`;
  }
  if (seat.timerPaused) return `${where} · paused`;
  return `${where} · ${seat.timeLeft}s${seat.answered ? " · in" : ""}`;
};

/** The mark on a player the room has stopped waiting for. */
const AwayTag: React.FC = () => (
  <span className="px-1.5 rounded border border-amber-400/60 text-[9px] font-mono uppercase tracking-widest text-amber-300 shrink-0">
    AWAY
  </span>
);

/**
 * Mark one player away, or bring them back — the same switch the desk has.
 * Away, the big screen and the round stop waiting on them; they keep their
 * seat and score, and any answer from their phone brings them back.
 */
const AwayButton: React.FC<{ player: PublicPlayer; send: Send }> = ({ player, send }) => {
  const away = player.inactive === true;
  return (
    <button
      type="button"
      onClick={() =>
        send(
          { kind: "set-player-inactive", playerId: player.id, inactive: !away },
          away ? `Bring ${player.name} back` : `Mark ${player.name} away`,
        )
      }
      className={`shrink-0 px-2 py-2 rounded border text-[10px] font-mono uppercase tracking-widest ${
        away ? "border-neon-green/60 text-neon-green" : "border-slate-600 text-slate-400"
      }`}
    >
      {away ? "bring back" : "mark away"}
    </button>
  );
};

const LaneRemote: React.FC<{
  lane: PublicLane;
  snapshot: BroadcastSnapshot;
  answers: Map<string, Question>;
  canRead: boolean;
  send: Send;
}> = ({ lane, snapshot, answers, canRead, send }) => {
  const seats = seatsOf(lane);
  const playerOf = (id: string) => snapshot.players.find((p) => p.id === id);
  const matchup = matchupById(snapshot.bracket, lane.matchupId);
  const running = seats.some((seat) => seat.status === LaneStatus.ANSWERING && !seat.timerPaused);
  const done = lane.status === LaneStatus.DONE;
  // The question the slower player at this table is still reading.
  const slowest = seats
    .filter((seat) => seat.status !== LaneStatus.DONE && seat.question)
    .sort((a, b) => a.completed - b.completed)[0];

  return (
    <div
      className={`rounded-xl border p-3 space-y-2 ${
        done ? "border-slate-800 bg-slate-900/40" : "border-slate-700 bg-slate-900"
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-widest text-slate-500">
        <span className="flex items-center gap-2">
          {matchup && <SideTag side={sideOf(matchup)} />}
          {lane.redemption
            ? "redemption table"
            : matchup && sideOf(matchup) === "freeForAll"
              ? "own seat"
              : lane.playerIds.length < 2
                ? "bye"
                : "matchup"}
        </span>
        {done && (
          <span className="flex items-center gap-1 text-slate-400">
            <Flag size={11} /> match over
          </span>
        )}
      </div>

      {seats.map((seat, index) => {
        const player = playerOf(seat.playerId);
        return (
          <React.Fragment key={seat.playerId}>
            {index > 0 && <Swords size={12} className="mx-auto text-neon-pink" />}
            <div className="flex items-center gap-2">
              {player && (
                <AvatarDisplay
                  avatar={player.avatar}
                  color={player.avatarColor}
                  accessory={player.avatarAccessory}
                  size="sm"
                />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-white truncate">{player?.name ?? "Unknown"}</span>
                  {player?.inactive && <AwayTag />}
                </div>
                <div
                  className={`text-[11px] font-mono uppercase tracking-widest ${
                    seat.status === LaneStatus.ANSWERING && seat.timeLeft <= 5 && !seat.timerPaused
                      ? "text-red-400"
                      : "text-slate-400"
                  }`}
                >
                  {seatLine(seat, snapshot.questionsInRound)}
                </div>
              </div>
              {/* Bots are never away, and a finished seat has nothing left to wait on. */}
              {player && !player.isBot && seat.status !== LaneStatus.DONE && (
                <AwayButton player={player} send={send} />
              )}
            </div>
          </React.Fragment>
        );
      })}

      {/* Somebody in the pairing who is not answering — usually the host,
          running the room from this very remote — still belongs on the card. */}
      {lane.playerIds
        .filter((id) => !seats.some((seat) => seat.playerId === id))
        .map((id) => (
          <div key={id} className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
            {playerOf(id)?.name ?? "Unknown"} · not answering
          </div>
        ))}

      {!done && slowest?.question && (
        <div className="space-y-2 pt-1">
          <p className="text-sm text-slate-300 leading-snug">{slowest.question.text}</p>
          <AnswerPeek
            key={slowest.question.id}
            question={answers.get(slowest.question.id)}
            canRead={canRead}
            held={hostStillOn(snapshot, slowest.completed)}
          />
        </div>
      )}

      {!done && (
        <div className="grid grid-cols-3 gap-2 pt-1">
          <Big
            variant="secondary"
            onClick={() =>
              send(
                { kind: "lane-pause", laneId: lane.id, paused: running },
                running ? "Pause this table" : "Resume this table",
              )
            }
          >
            {running ? <Pause size={16} /> : <Play size={16} />}
            {running ? "Pause" : "Resume"}
          </Big>
          <Big
            variant="secondary"
            onClick={() =>
              send({ kind: "lane-add-time", laneId: lane.id, seconds: 10 }, "+10s at this table")
            }
          >
            +10s
          </Big>
          <Big
            variant="neon"
            onClick={() => send({ kind: "lane-close", laneId: lane.id }, "Close this table's question")}
          >
            <SkipForward size={16} /> Close
          </Big>
        </div>
      )}
    </div>
  );
};

/**
 * Latecomers waiting on the host, with the buttons that let them in or send
 * them away — the same two the desk has. Nobody else in the room sees this
 * list; the big screen leaves them off until they are dealt in. Only on
 * screen while somebody is on the bench.
 */
const BenchRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const bench = snapshot.players.filter((player) => player.benched);
  if (bench.length === 0) return null;
  const waiting = bench.filter((player) => !player.entering);
  // Match play holds the field for a whole match: the way in is the round
  // that opens the next one.
  const joinsRound =
    snapshot.phase === GamePhase.CATEGORY_SELECT ? snapshot.roundNumber : snapshot.roundNumber + 1;
  const held = fieldIsHeldFor(snapshot, joinsRound);

  return (
    <Card
      title={`Waiting to join · ${waiting.length}`}
      action={
        waiting.length > 1 ? (
          <button
            onClick={() => send({ kind: "deal-in-all" }, "Deal in everyone")}
            className="text-[10px] font-mono uppercase tracking-widest text-neon-green"
          >
            deal in everyone
          </button>
        ) : undefined
      }
    >
      <div className="space-y-1.5">
        {bench.map((player) => (
          <div key={player.id} className="flex items-center gap-2 bg-slate-900 rounded-lg px-2 py-1.5 text-sm">
            <AvatarDisplay avatar={player.avatar} color={player.avatarColor} size="sm" />
            <span className="flex-1 min-w-0 truncate font-bold">{player.name}</span>
            {player.entering ? (
              <span className="text-[10px] font-mono uppercase tracking-widest text-neon-green">
                {held ? "in from next match" : "in from next round"}
              </span>
            ) : (
              <>
                <button
                  onClick={() =>
                    send({ kind: "turn-away", playerId: player.id }, `Turn ${player.name} away`)
                  }
                  className="px-2 py-2 rounded border border-slate-600 text-[10px] font-mono uppercase tracking-widest text-slate-400"
                >
                  turn away
                </button>
                <Button
                  variant="neon"
                  className="!py-2 !px-3 text-xs"
                  onClick={() => send({ kind: "deal-in", playerId: player.id }, `Deal in ${player.name}`)}
                >
                  DEAL IN
                </Button>
              </>
            )}
          </div>
        ))}
      </div>
      <p className="text-[11px] text-slate-500 mt-2 leading-snug">
        {snapshot.phase === GamePhase.CATEGORY_SELECT && snapshot.roundNumber === 1
          ? "Round one is drawn again with them in it."
          : held
            ? `The field is held for the whole of match ${matchNumberOf(joinsRound)} — they are dealt in when the next match opens.`
            : snapshot.phase === GamePhase.PLAYING
              ? "In from the next round."
              : "Into the draw on the screen."}{" "}
        In qualifying they join the field; once the bracket is drawn they start on
        the Redemption Table.
      </p>
    </Card>
  );
};

const Standings: React.FC<{
  players: PublicPlayer[];
  codes: Map<string, string>;
  showCodes: boolean;
  /** Set while there is a draw to send a knocked-out player back into. */
  reinstate?: (player: PublicPlayer) => void;
  /** Points as the host window has them right now, mid-round included. */
  live?: Map<string, LiveScore>;
  /** Set while a game is running: bring an away player back from this list. */
  bringBack?: (player: PublicPlayer) => void;
}> = ({ players, codes, showCodes, reinstate, live, bringBack }) => {
  const scoreOf = (player: PublicPlayer) => live?.get(player.id)?.score ?? player.score;
  return (
  <div className="space-y-1.5">
    {[...players]
      .sort((a, b) => scoreOf(b) - scoreOf(a))
      .map((player) => (
        <div
          key={player.id}
          className={`flex items-center gap-2 bg-slate-900 rounded-lg px-2 py-1.5 text-sm ${
            player.eliminated ? "opacity-40" : ""
          }`}
        >
          <AvatarDisplay avatar={player.avatar} color={player.avatarColor} size="sm" />
          {/* Redemption under the name rather than beside it, so the name
              keeps the row's width. */}
          <div className="flex-1 min-w-0 leading-tight">
            <div className="truncate font-bold">{player.name}</div>
            <div
              className="text-[9px] font-mono uppercase text-orange-300"
              title="Redemption points — every point answered all game"
            >
              R {player.redemptionScore ?? 0}
            </div>
          </div>
          {showCodes && codes.get(player.id) && (
            <span className="font-mono text-xs tracking-[0.2em] text-neon-yellow">
              {codes.get(player.id)}
            </span>
          )}
          {player.losersBracket && !player.eliminated && (
            <span className="px-1.5 rounded border border-orange-400/60 text-[9px] font-mono uppercase text-orange-300">
              LB
            </span>
          )}
          {player.wildcardUsed && !player.eliminated && (
            <span className="px-1.5 rounded border border-neon-yellow/60 text-[9px] font-mono uppercase text-neon-yellow">
              WC
            </span>
          )}
          {player.benched && (
            <span className="px-1.5 rounded border border-slate-500 text-[9px] font-mono uppercase text-slate-400">
              {player.entering ? "NEXT" : "BENCH"}
            </span>
          )}
          {player.inactive && <AwayTag />}
          {player.inactive && bringBack && (
            <button
              onClick={() => bringBack(player)}
              className="px-1.5 py-0.5 rounded border border-neon-green/60 text-[9px] font-mono uppercase text-neon-green"
            >
              bring back
            </button>
          )}
          {player.eliminated && !player.benched && reinstate && (
            player.entering ? (
              <span className="text-[9px] font-mono uppercase text-neon-green">back next round</span>
            ) : (
              <button
                onClick={() => reinstate(player)}
                className="px-1.5 py-0.5 rounded border border-neon-green/60 text-[9px] font-mono uppercase text-neon-green"
              >
                back in
              </button>
            )
          )}
          {(live?.get(player.id)?.roundScore ?? 0) > 0 && (
            <span className="font-mono text-[11px] text-neon-green">
              +{live?.get(player.id)?.roundScore}
            </span>
          )}
          <span className="font-mono font-bold text-neon-pink">{scoreOf(player)}</span>
        </div>
      ))}
  </div>
  );
};

/** Asks once before doing the one thing that cannot be taken back. */
const ConfirmBig: React.FC<{
  label: React.ReactNode;
  confirmText: string;
  onConfirm: () => void;
  variant?: "danger" | "secondary";
}> = ({ label, confirmText, onConfirm, variant = "danger" }) => {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Big
        variant="secondary"
        onClick={() => setAsking(true)}
        className={variant === "danger" ? "border-red-500/60 text-red-300" : ""}
      >
        {label}
      </Big>
    );
  }
  return (
    <div className="rounded-xl border border-red-500/50 bg-red-500/10 p-3 space-y-2">
      <p className="text-xs text-red-100">{confirmText}</p>
      <div className="grid grid-cols-2 gap-2">
        <Big variant="secondary" onClick={() => setAsking(false)}>
          Cancel
        </Big>
        <Big
          variant="danger"
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          Yes
        </Big>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ *
 * Phase panels
 * ------------------------------------------------------------------ */

/** Bots on or off, from the floor — up until round one is dealt. */
const BotsSwitch: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const bots = snapshot.players.filter((player) => player.isBot).length;
  const enabled = snapshot.botsEnabled !== false;
  return (
    <button
      onClick={() =>
        send(
          { kind: "set-bots", enabled: !enabled },
          enabled ? "Bots off" : "Bots on",
        )
      }
      className={`w-full flex items-center gap-3 rounded-xl border p-3 text-left ${
        enabled ? "border-neon-blue/60 bg-neon-blue/10 text-neon-blue" : "border-slate-600 text-slate-300"
      }`}
    >
      <Bot size={20} />
      <span className="flex-1">
        <span className="block font-bold">Bots {enabled ? "on" : "off"}</span>
        <span className="block text-xs text-slate-400">
          {snapshot.phase === GamePhase.LOBBY
            ? enabled
              ? `${bots} in the lobby — tap to remove them and stop more joining.`
              : "Only real players will be drawn."
            : enabled && bots > 0
              ? `${bots} in round one's draw — tap to remove them and redraw.`
              : "No bots in this game."}
        </span>
      </span>
    </button>
  );
};

/**
 * The host's own player — name and avatar — the EDIT MY PLAYER the lobby has
 * on the desk. Lobby only, there as here: after START GAME a name is on the
 * bracket.
 */
const HostPlayerRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const host = snapshot.players.find((player) => player.isHost);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(host?.name ?? "Host");
  const [avatar, setAvatar] = useState(host?.avatar ?? AVATARS[0]);

  // Follow the desk while this is closed, so opening it starts from what the
  // game has now rather than from what it had when the remote signed in.
  useEffect(() => {
    if (open || !host) return;
    setName(host.name);
    setAvatar(host.avatar);
  }, [open, host?.name, host?.avatar]);

  return (
    <Card
      title="Your player"
      action={
        <button
          onClick={() => setOpen((value) => !value)}
          className="text-[10px] font-mono uppercase tracking-widest text-slate-400"
        >
          {open ? "close" : host ? "edit" : "join"}
        </button>
      }
    >
      {!open ? (
        <div className="flex items-center gap-2 text-sm">
          {host ? (
            <>
              <AvatarDisplay avatar={host.avatar} color={host.avatarColor} size="sm" />
              <span className="font-bold">{host.name}</span>
            </>
          ) : (
            <span className="text-slate-400">You are not playing this game.</span>
          )}
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            send({ kind: "set-host-player", name: name.trim(), avatar }, "Your player");
            setOpen(false);
          }}
        >
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={24}
            aria-label="Your name"
            className="w-full bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-white focus:border-neon-blue outline-none"
          />
          <div className="grid grid-cols-8 gap-1.5 max-h-32 overflow-y-auto">
            {AVATARS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setAvatar(option)}
                className={`p-1.5 rounded text-xl ${
                  avatar === option ? "bg-neon-blue/20 border border-neon-blue" : "border border-transparent"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <Big variant="neon" fullWidth type="submit" disabled={!name.trim()}>
            SAVE
          </Big>
        </form>
      )}
    </Card>
  );
};

const LobbyRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  // Older hosts publish no qualifying count; they were elimination from round one.
  const qualifying = snapshot.qualifyingRounds ?? 0;
  // Older hosts publish no free-for-all setting; their games were never one.
  const freeForAll = snapshot.freeForAll === true;
  // Older hosts publish no match-play setting either.
  const matchPlay = freeForAll && snapshot.matchPlay === true;
  const needed = roundsToDecide(
    snapshot.players.length,
    snapshot.losersBracket,
    qualifying,
    FINAL_BEST_OF,
  );

  return (
    <div className="space-y-4">
      <Card title={`Lobby · ${snapshot.players.length} in`} action={<Users size={14} className="text-neon-pink" />}>
        <Roster players={snapshot.players} />
      </Card>

      <Card title={freeForAll || snapshot.roundRobin ? "Format" : "Bracket"}>
        <button
          onClick={() =>
            send(
              { kind: "set-free-for-all", enabled: !freeForAll },
              freeForAll ? "Free-for-all off" : "Free-for-all on",
            )
          }
          className={`w-full flex items-center gap-3 rounded-xl border p-3 text-left mb-3 ${
            freeForAll
              ? "border-neon-purple/70 bg-neon-purple/10 text-white"
              : "border-slate-600 text-slate-300"
          }`}
        >
          <Users size={20} className={freeForAll ? "text-neon-purple" : ""} />
          <span className="flex-1">
            <span className="block font-bold">
              Free-for-all {freeForAll ? "on" : "off"}
            </span>
            <span className="block text-xs text-slate-400">
              {freeForAll
                ? `Everyone against everyone · top 3 each round count ${PLACE_MULTIPLIER_TEXT} · ${snapshot.totalRounds} rounds, ${matchPlay ? "most matches won wins" : "highest total wins"}`
                : "Off — players are paired off each round"}
            </span>
          </span>
        </button>
        {freeForAll && (
          <button
            onClick={() =>
              send(
                { kind: "set-match-play", enabled: !matchPlay },
                matchPlay ? "Match play off" : "Match play on",
              )
            }
            className={`w-full flex items-center gap-3 rounded-xl border p-3 text-left mb-3 ${
              matchPlay
                ? "border-neon-blue/70 bg-neon-blue/10 text-white"
                : "border-slate-600 text-slate-300"
            }`}
          >
            <Layers size={20} className={matchPlay ? "text-neon-blue" : ""} />
            <span className="flex-1">
              <span className="block font-bold">
                Match play {matchPlay ? "on" : "off"} · best of {MATCH_ROUNDS} categories
              </span>
              <span className="block text-xs text-slate-400">
                {matchPlay
                  ? `Every ${MATCH_ROUNDS} rounds are one match with its own winner, the same players stay in for the whole match, most matches won takes the night · ${snapshot.totalRounds} rounds loaded: ${matchPlanText(snapshot.totalRounds)}`
                  : "Off — one running total decides the night"}
              </span>
            </span>
          </button>
        )}
        {!freeForAll && (
        <button
          onClick={() =>
            send(
              { kind: "set-round-robin", enabled: !snapshot.roundRobin },
              snapshot.roundRobin ? "Round robin off" : "Round robin on",
            )
          }
          className={`w-full flex items-center gap-3 rounded-xl border p-3 text-left mb-3 ${
            snapshot.roundRobin
              ? "border-violet-400/70 bg-violet-500/10 text-violet-200"
              : "border-slate-600 text-slate-300"
          }`}
        >
          <Repeat size={20} />
          <span className="flex-1">
            <span className="block font-bold">
              Round robin {snapshot.roundRobin ? "on" : "off"}
            </span>
            <span className="block text-xs text-slate-400">
              {snapshot.roundRobin
                ? `Everybody plays everybody, highest total wins · ${roundRobinRounds(snapshot.players.length)} rounds for ${snapshot.players.length} players · ${snapshot.totalRounds} loaded`
                : "Off — the night is a bracket"}
            </span>
          </span>
        </button>
        )}
        {!freeForAll && !snapshot.roundRobin && (
        <>
        <button
          onClick={() =>
            send(
              { kind: "set-losers-bracket", enabled: !snapshot.losersBracket },
              snapshot.losersBracket ? "Loser's bracket off" : "Loser's bracket on",
            )
          }
          className={`w-full flex items-center gap-3 rounded-xl border p-3 text-left ${
            snapshot.losersBracket
              ? "border-orange-400/70 bg-orange-500/10 text-orange-200"
              : "border-slate-600 text-slate-300"
          }`}
        >
          <ShieldAlert size={20} />
          <span className="flex-1">
            <span className="block font-bold">
              Loser's bracket {snapshot.losersBracket ? "on" : "off"}
            </span>
            <span className="block text-xs text-slate-400">
              Needs up to {needed} round{needed === 1 ? "" : "s"} for{" "}
              {snapshot.players.length} players · {snapshot.totalRounds} loaded
            </span>
          </span>
        </button>
        <div className="mt-3">
          <QualifyingRoundsControl
            rounds={qualifying}
            onChange={(rounds) =>
              send(
                { kind: "set-qualifying-rounds", rounds },
                `${rounds} qualifying round${rounds === 1 ? "" : "s"}`,
              )
            }
          />
        </div>
        </>
        )}
      </Card>

      <Card title="Bots">
        <BotsSwitch snapshot={snapshot} send={send} />
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Big
          variant="secondary"
          disabled={!snapshot.botsEnabled}
          onClick={() => send({ kind: "add-bot" }, "Add a bot")}
        >
          <Bot size={18} /> ADD BOT
        </Big>
        <Big
          variant="neon"
          disabled={snapshot.players.length < 1}
          onClick={() => send({ kind: "start-game" }, "Start the game")}
        >
          <Zap size={18} /> START GAME
        </Big>
      </div>
    </div>
  );
};

const WheelRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const [settled, setSettled] = useState<Category | null>(null);
  const [picking, setPicking] = useState(false);
  const round = snapshot.bracket[snapshot.roundNumber - 1];
  const landed = !snapshot.wheelSpinning && snapshot.category;
  const matchNumber = matchNumberOf(snapshot.roundNumber);
  const inMatches = snapshot.freeForAll === true && snapshot.matchPlay === true;
  // A wheel with one slice left has nothing to choose between.
  const canPick = snapshot.wheelSlices.length > 1;
  // A free-for-all round seats everybody alone: there is nobody across from
  // them to draw, so the round is shown as who is in it, in seat order.
  const seated = round && isFreeForAllRound(round)
    ? round.matchups.flatMap((matchup) =>
        snapshot.players.filter((player) => player.id === matchup.playerAId),
      )
    : null;

  return (
    <div className="space-y-4">
      <Card
        title={`Round ${snapshot.roundNumber} of ${snapshot.totalRounds} · the wheel${
          inMatches
            ? ` · match ${matchNumber}, category ${categoryOfMatch(snapshot.roundNumber)} of ${matchLength(matchNumber, snapshot.totalRounds)}`
            : ""
        }`}
      >
        <div className="flex flex-col items-center gap-4">
          {snapshot.wheelSlices.length > 0 && (
            <SpectatorWheel
              categories={snapshot.wheelSlices}
              spinning={snapshot.wheelSpinning}
              landed={snapshot.category}
              roundNumber={snapshot.roundNumber}
              onSettled={setSettled}
              className="w-56 h-56"
            />
          )}
          <div className="text-xl font-black text-white text-center min-h-[1.75rem]">
            {snapshot.wheelSpinning
              ? "Spinning…"
              : settled
                ? `${settled.icon} ${settled.name}`
                : landed
                  ? "Landing…"
                  : "Ready to spin"}
          </div>

          <div className="grid grid-cols-2 gap-3 w-full">
            <Big
              variant={landed ? "secondary" : "neon"}
              disabled={snapshot.wheelSpinning}
              onClick={() =>
                send({ kind: "spin", round: snapshot.roundNumber }, landed ? "Respin" : "Spin the wheel")
              }
            >
              <RotateCcw size={18} /> {landed ? "RESPIN" : "SPIN"}
            </Big>
            <Big
              variant="neon"
              disabled={!landed}
              onClick={() =>
                send({ kind: "start-round", round: snapshot.roundNumber }, "Start the round")
              }
            >
              START ROUND <ArrowRight size={18} />
            </Big>
          </div>

          {/* The host's own choice instead of the wheel's: the wheel turns to
              the slice picked, so the room still sees it land. */}
          {canPick && (
            <div className="w-full">
              <button
                type="button"
                disabled={snapshot.wheelSpinning}
                onClick={() => setPicking((open) => !open)}
                aria-expanded={picking}
                className="w-full flex items-center justify-center gap-2 py-2 text-[11px] font-mono uppercase tracking-widest text-slate-400 disabled:opacity-40"
              >
                <ListChecks size={14} />
                {picking ? "close the list" : "or pick the category yourself"}
              </button>
              {picking && (
                <div className="grid grid-cols-2 gap-2 mt-1">
                  {snapshot.wheelSlices.map((category) => {
                    const chosen = landed && snapshot.category?.id === category.id;
                    return (
                      <button
                        key={category.id}
                        type="button"
                        disabled={snapshot.wheelSpinning}
                        onClick={() => {
                          send(
                            {
                              kind: "pick-category",
                              round: snapshot.roundNumber,
                              categoryId: category.id,
                            },
                            `Pick ${category.name}`,
                          );
                          setPicking(false);
                        }}
                        className={`flex items-center gap-2 rounded-lg border px-3 py-3 text-left text-sm font-bold disabled:opacity-40 ${
                          chosen
                            ? "border-neon-green/70 bg-neon-green/10 text-white"
                            : "border-slate-600 text-slate-200"
                        }`}
                      >
                        <span className="text-lg shrink-0">{category.icon}</span>
                        <span className="min-w-0 truncate">{category.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </Card>

      {snapshot.roundNumber === 1 && (
        <Card title="Before round one">
          <BotsSwitch snapshot={snapshot} send={send} />
        </Card>
      )}

      {seated ? (
        <Card
          title={`In this round · ${seated.length} player${seated.length === 1 ? "" : "s"}`}
          action={<Users size={14} className="text-neon-purple" />}
        >
          <Roster players={seated} />
        </Card>
      ) : round && (
        <Card title="This round's matchups">
          <div className="space-y-2">
            {round.matchups.map((matchup) => (
              <MatchupCard
                key={matchup.id}
                matchup={matchup}
                players={snapshot.players}
                isLive={false}
                size="sm"
                showSide
              />
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};

/** The big screen moving itself on once the field is through a question. */
const AutoAdvanceSwitch: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => (
  <button
    onClick={() =>
      send(
        { kind: "set-auto-advance", enabled: !snapshot.autoAdvance },
        `Auto-advance ${snapshot.autoAdvance ? "off" : "on"}`,
      )
    }
    className={`px-2 py-1 rounded border text-[10px] font-mono uppercase tracking-widest ${
      snapshot.autoAdvance ? "border-neon-green text-neon-green" : "border-slate-600 text-slate-400"
    }`}
  >
    auto-advance {snapshot.autoAdvance ? "on" : "off"}
  </button>
);

const PlayingRemote: React.FC<{
  snapshot: BroadcastSnapshot;
  send: Send;
  answers: Map<string, Question>;
  canRead: boolean;
}> = ({ snapshot, send, answers, canRead }) => {
  const seats = snapshot.lanes.flatMap(seatsOf);
  const anyRunning = seats.some(
    (seat) => seat.status === LaneStatus.ANSWERING && !seat.timerPaused,
  );
  // Players the room has stopped waiting for — nobody, when every seat in
  // the round is away, exactly as the host window counts it.
  const awayIds = publicAwayIds(snapshot);
  const open = seats.filter((seat) => seat.status !== LaneStatus.DONE);
  const away = open.filter((seat) => awayIds.has(seat.playerId));
  const live = open.length - away.length;
  // What "Time's up, all" would close: every seat still on a question.
  const closing = seats.filter((seat) => seat.status === LaneStatus.ANSWERING).length;
  const closingAway = seats.filter(
    (seat) => seat.status === LaneStatus.ANSWERING && awayIds.has(seat.playerId),
  ).length;
  const soloSeats = snapshot.freeForAll === true;
  const ordered = [...snapshot.lanes].sort(
    (a, b) => Number(a.status === LaneStatus.DONE) - Number(b.status === LaneStatus.DONE),
  );

  return (
    <div className="space-y-4">
      <Card
        title={`Round ${snapshot.roundNumber} · every table`}
        action={
          <span className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
            {seats.length - open.length}/{seats.length - away.length} through
            {away.length > 0 ? ` · ${away.length} away` : ""}
          </span>
        }
      >
        <div className="grid grid-cols-2 gap-2">
          <Big
            variant="secondary"
            onClick={() =>
              send({ kind: "pause-all", paused: anyRunning }, anyRunning ? "Pause every clock" : "Resume every clock")
            }
          >
            {anyRunning ? <Pause size={16} /> : <Play size={16} />}
            {anyRunning ? "Pause all" : "Resume all"}
          </Big>
          <Big variant="secondary" onClick={() => send({ kind: "add-time-all", seconds: 10 }, "+10s to everyone")}>
            +10s all
          </Big>
          {/* Asks first, and never wears a skip icon: it sits just above
              MOVE THE ROOM ON, and a tap meant to move the big screen on
              ended every player's question with nothing locked in. */}
          <ConfirmBig
            variant="secondary"
            label={
              <>
                <TimerOff size={16} /> Time's up, all
              </>
            }
            confirmText={
              // Every seat this closes, away players' included: the room is
              // not waiting on them, but their question is closed all the same.
              closing > 0
                ? `Ends the question ${closing} player${closing === 1 ? " is" : "s are"} on right now${
                    closingAway > 0 ? ` (${closingAway} of them away)` : ""
                  } — anyone who has not locked in scores nothing for it. To move the big screen on instead, use MOVE THE ROOM ON.`
                : "Nobody is still answering, so there is nothing to close."
            }
            onConfirm={() => send({ kind: "close-all" }, "Close every question")}
          />
          <ConfirmBig
            label={
              <>
                <Flag size={16} /> End round
              </>
            }
            confirmText={
              live > 0
                ? `${live} player${live === 1 ? "" : "s"} still answering${
                    away.length > 0 ? ` (${away.length} more away)` : ""
                  }. The round is settled on the scores as they stand.`
                : "Everyone is through — go straight to the results?"
            }
            onConfirm={() => send({ kind: "end-round", round: snapshot.roundNumber }, "End the round")}
          />
        </div>
      </Card>

      <Card
        title={`Big screen · Q${snapshot.questionNumber} of ${snapshot.questionsInRound}`}
        action={<AutoAdvanceSwitch snapshot={snapshot} send={send} />}
      >
        {snapshot.question && (
          <div className="space-y-2">
            <p className="text-sm text-slate-200">{snapshot.question.text}</p>
            <AnswerPeek
              key={snapshot.question.id}
              question={answers.get(snapshot.question.id)}
              canRead={canRead}
              held={hostStillOn(snapshot, snapshot.questionNumber - 1)}
            />
            <div className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
              {snapshot.lanesCompleted}/{snapshot.lanesInPlay}{" "}
              {soloSeats ? "players" : "matchups"} through it
              {away.length > 0 ? ` · ${away.length} away, not waited on` : ""}
            </div>
            {snapshot.roomLockedIn && snapshot.autoAdvance && snapshot.revealSecondsLeft > 0 && !snapshot.roomAnswer && (
              <div className="text-[11px] font-mono uppercase tracking-widest text-neon-green">
                moves on in {snapshot.revealSecondsLeft}s
              </div>
            )}
            {snapshot.roomLockedIn && (
              <Big
                variant="secondary"
                fullWidth
                onClick={() =>
                  send(
                    {
                      kind: "set-room-answer",
                      shown: !snapshot.roomAnswer,
                      questionNumber: snapshot.questionNumber,
                    },
                    snapshot.roomAnswer ? "Hide the answer" : "Show the answer on the big screen",
                  )
                }
              >
                {snapshot.roomAnswer ? <EyeOff size={16} /> : <Eye size={16} />}
                {snapshot.roomAnswer ? "HIDE THE ANSWER" : "SHOW ANSWER ON BIG SCREEN"}
              </Big>
            )}
            {snapshot.roomLockedIn && (
              <Big variant="neon" fullWidth onClick={() => send({ kind: "advance-room" }, "Move the room on")}>
                MOVE THE ROOM ON <ArrowRight size={16} />
              </Big>
            )}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {ordered.map((lane) => (
          <LaneRemote
            key={lane.id}
            lane={lane}
            snapshot={snapshot}
            answers={answers}
            canRead={canRead}
            send={send}
          />
        ))}
      </div>
    </div>
  );
};

/**
 * The ballot on what to play next, with the host's own vote — the desk lets
 * the host vote from their seat, so this does too — and a redraw.
 */
const BallotRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const poll = snapshot.categoryPoll;
  const host = snapshot.players.find((player) => player.isHost);
  if (!poll) {
    return (
      <Card title="The vote on what to play next">
        <p className="text-xs text-slate-500 leading-snug">
          No ballot this round — the category pool is empty, or every category
          in it was played tonight. The pool is edited on the host's desk.
        </p>
      </Card>
    );
  }
  return (
    <Card
      title="The vote on what to play next"
      action={
        <button
          onClick={() => send({ kind: "redraw-ballot" }, "Draw different options")}
          className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-widest text-slate-400"
        >
          <Shuffle size={12} /> redraw
        </button>
      }
    >
      <CategoryVotePanel
        poll={poll}
        readOnly={!host}
        myVote={host ? (poll.votes[host.id] ?? null) : null}
        onVote={(categoryId) =>
          send({ kind: "host-vote", pollId: poll.id, categoryId }, "Your vote")
        }
      />
    </Card>
  );
};

/** Liking the round just played, from the host's own seat. */
const LikeRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const category = snapshot.category;
  const host = snapshot.players.find((player) => player.isHost);
  if (!category || !host) return null;
  const row = snapshot.categoryLikes.find((like) => like.categoryId === category.id);
  const liked = Boolean(row?.playerIds.includes(host.id));
  return (
    <div className="flex flex-wrap items-center gap-3">
      <CategoryLikeButton
        category={category}
        count={row?.playerIds.length ?? 0}
        liked={liked}
        onToggle={(next) =>
          send(
            { kind: "host-like", categoryId: category.id, liked: next },
            next ? `Liked ${category.name}` : `Unliked ${category.name}`,
          )
        }
        compact
      />
      <span className="text-[11px] font-mono uppercase tracking-widest text-slate-500">
        {row?.playerIds.length
          ? `${row.playerIds.length} liked this round`
          : "no likes on this one yet"}
      </span>
    </div>
  );
};

const RoundEndRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const round = snapshot.bracket[snapshot.roundNumber - 1];
  const isLast = snapshot.championId !== null || snapshot.roundNumber >= snapshot.totalRounds;
  // Match play: which match this round belongs to, and whether it decided it.
  const inMatches =
    Boolean(round && isFreeForAllRound(round)) && snapshot.matchPlay === true;
  const matchNumber = matchNumberOf(snapshot.roundNumber);
  const matchOver = inMatches && isMatchCloser(snapshot.roundNumber, snapshot.totalRounds);
  const matchWinner = matchOver
    ? snapshot.players.find(
        (p) => p.id === matchWinnerId(snapshot.bracket, matchNumber, snapshot.totalRounds),
      )
    : undefined;

  return (
    <div className="space-y-4">
      <Big
        variant="neon"
        fullWidth
        className="h-16 text-lg"
        onClick={() =>
          send(
            { kind: "next-round", round: snapshot.roundNumber },
            isLast ? "Show the final results" : `Start round ${snapshot.roundNumber + 1}`,
          )
        }
      >
        {isLast ? "SHOW FINAL RESULTS" : `START ROUND ${snapshot.roundNumber + 1}`}
        <ArrowRight size={20} />
      </Big>

      <Card title={`Round ${snapshot.roundNumber} complete`}>
        <div className="space-y-3">
          <p className="text-sm text-slate-400">
            {snapshot.championId
              ? "The bracket is decided — one player is left standing."
              : inMatches
                ? matchOver
                  ? `Match ${matchNumber} is decided${matchWinner ? ` — ${matchWinner.name} takes it` : ", and nobody scored in it"}. ${
                      snapshot.roundNumber < snapshot.totalRounds
                        ? `Match ${matchNumber + 1} of ${matchCountFor(snapshot.totalRounds)} is up next: everybody starts it level.`
                        : "That was the last match — most matches won takes the night."
                    }`
                  : `Category ${categoryOfMatch(snapshot.roundNumber)} of ${matchLength(matchNumber, snapshot.totalRounds)} in match ${matchNumber} is in. The same players carry on to the next category.`
              : round && isFreeForAllRound(round)
                ? snapshot.roundNumber < snapshot.totalRounds
                  ? `The round's 1st, 2nd and 3rd are paid. Round ${snapshot.roundNumber + 1} of ${snapshot.totalRounds} is up next — the highest total after round ${snapshot.totalRounds} wins.`
                  : "That was the last round — the highest total takes the night."
              : snapshot.nextRoundMatchups
                ? `${snapshot.nextRoundMatchups.length} matchup(s) drawn for round ${snapshot.roundNumber + 1}.`
                : snapshot.roundNumber < snapshot.totalRounds
                  ? `Round ${snapshot.roundNumber + 1} of ${snapshot.totalRounds} is up next.`
                  : "No further rounds are configured."}
          </p>
          <LikeRemote snapshot={snapshot} send={send} />
        </div>
      </Card>

      {inMatches && (
        <Card title={matchOver ? `Match ${matchNumber} result` : `Match ${matchNumber} so far`}>
          <MatchBoard
            rounds={snapshot.bracket}
            matchNumber={matchNumber}
            totalRounds={snapshot.totalRounds}
            players={snapshot.players}
            size="desk"
          />
        </Card>
      )}

      {round && isFreeForAllRound(round) ? (
        <Card title={`Round ${snapshot.roundNumber} leaderboard`}>
          <RoundPlacings round={round} players={snapshot.players} size="desk" />
        </Card>
      ) : round && (
        <Card title={`Round ${snapshot.roundNumber} results`}>
          <div className="space-y-2">
            {round.matchups.map((matchup) => (
              <MatchupCard
                key={matchup.id}
                matchup={matchup}
                players={snapshot.players}
                isLive={false}
                size="sm"
                showSide
              />
            ))}
          </div>
        </Card>
      )}

      <BallotRemote snapshot={snapshot} send={send} />
    </div>
  );
};

const GameOverRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => {
  const champion = snapshot.players.find((p) => p.id === snapshot.championId);
  const matchPlay = snapshot.freeForAll === true && snapshot.matchPlay === true;
  return (
    <div className="space-y-4">
      <Card title="Game over">
        <div className="text-center space-y-2">
          <Crown size={36} className="mx-auto text-yellow-400" />
          <div className="text-[11px] font-mono uppercase tracking-[0.3em] text-yellow-400">
            1st place{gameFormat(snapshot) === "bracket" ? " · Champion" : ""}
          </div>
          <div className="text-3xl font-black text-white">{champion?.name ?? "No one"}</div>
          <PrizePodium
            players={snapshot.players}
            bracket={snapshot.bracket}
            championId={snapshot.championId}
            format={gameFormat(snapshot)}
            matchPlay={matchPlay}
            hideChampion
            className="pt-2 text-left"
          />
          <div className="text-xs text-slate-500">
            Ending the game for good — closing the room — is done from the host's
            own window.
          </div>
        </div>
      </Card>
      {matchPlay && (
        <Card title="Match by match">
          <MatchLedger rounds={snapshot.bracket} players={snapshot.players} size="desk" />
        </Card>
      )}
      <ConfirmBig
        variant="secondary"
        label={
          <>
            <RotateCcw size={16} /> PLAY AGAIN
          </>
        }
        confirmText="Replay the same questions with every score reset and the bracket redrawn?"
        onConfirm={() => send({ kind: "play-again" }, "Play again")}
      />
      {snapshot.categoryPoll && <BallotRemote snapshot={snapshot} send={send} />}
    </div>
  );
};

/**
 * END GAME from the floor: on the wheel, during a round and between rounds.
 * The host window settles a round in play first, then calls the places.
 */
const EndGameRemote: React.FC<{ snapshot: BroadcastSnapshot; send: Send }> = ({
  snapshot,
  send,
}) => (
  <ConfirmBig
    label={
      <>
        <Trophy size={16} /> END GAME
      </>
    }
    confirmText={`${
      snapshot.phase === GamePhase.PLAYING
        ? "The round in play is settled on the scores as they stand, then the game ends."
        : "The game ends on the rounds already played."
    } 1st, 2nd and 3rd go up on every screen. This cannot be undone.`}
    onConfirm={() => send({ kind: "end-game" }, "End the game")}
  />
);

/* ------------------------------------------------------------------ *
 * Shell
 * ------------------------------------------------------------------ */

const FEEDBACK_TONE: Record<Feedback["state"], string> = {
  sent: "border-slate-600 text-slate-300",
  done: "border-neon-green/60 text-neon-green",
  refused: "border-amber-500/60 text-amber-200",
  silent: "border-red-500/60 text-red-300",
};

const RemoteControlScreen: React.FC = () => {
  const link = useRemoteLink();
  const { snapshot, status, feedback, send } = link;

  // A result the host has already acted on fades rather than sitting there.
  const [visibleFeedback, setVisibleFeedback] = useState<Feedback | null>(null);
  useEffect(() => {
    setVisibleFeedback(feedback);
    if (!feedback || feedback.state === "sent") return;
    const timer = setTimeout(() => setVisibleFeedback(null), 3500);
    return () => clearTimeout(timer);
  }, [feedback]);

  const [showCodes, setShowCodes] = useState(false);
  const [showText, setShowText] = useState(false);

  const hostPlayer = useMemo(
    () => snapshot?.players.find((player) => player.isHost),
    [snapshot],
  );

  // The host's theme, as the host window last published it. Before it has,
  // neon, like every other window that has heard nothing yet. Not this
  // device's `readThemePreference()`: that is the seasonal theme a new game
  // opens in, not the room's, and in December it would paint Neon Noel here
  // until the first snapshot corrected it. See DEFAULT_THEME.
  useApplyTheme(snapshot?.theme);

  if (
    !link.pin ||
    status === "signin" ||
    status === "wrong-password" ||
    status === "no-game" ||
    status === "denied" ||
    (status === "unreachable" && !snapshot)
  ) {
    return <SignIn pin={link.pin} status={status} onSubmit={link.signIn} />;
  }

  const ready = status === "ready";

  const body = () => {
    if (!snapshot) {
      return (
        <div className="text-center py-20 space-y-3">
          <Loader2 size={40} className="mx-auto text-neon-blue animate-spin" />
          <p className="text-slate-300 font-mono uppercase tracking-widest">
            {status === "connecting" ? "Connecting to the room…" : "Waiting for the host window…"}
          </p>
          <p className="text-sm text-slate-500 max-w-sm mx-auto">
            The laptop running the game has to be open on PIN {link.pin}. It
            answers within a few seconds of waking up.
          </p>
        </div>
      );
    }

    switch (snapshot.phase) {
      case GamePhase.LOBBY:
        return (
          <>
            <LobbyRemote snapshot={snapshot} send={send} />
            <div className="mt-4">
              <HostPlayerRemote snapshot={snapshot} send={send} />
            </div>
          </>
        );
      case GamePhase.CATEGORY_SELECT:
        return <WheelRemote snapshot={snapshot} send={send} />;
      case GamePhase.PLAYING:
        return (
          <PlayingRemote
            snapshot={snapshot}
            send={send}
            answers={link.answers}
            canRead={link.canReadGame}
          />
        );
      case GamePhase.ROUND_END:
        return <RoundEndRemote snapshot={snapshot} send={send} />;
      case GamePhase.GAME_OVER:
        return <GameOverRemote snapshot={snapshot} send={send} />;
      default:
        return (
          <p className="text-slate-400 text-center py-10">
            The host is still setting this game up.
          </p>
        );
    }
  };

  return (
    <div className="min-h-screen tron-backdrop text-white p-3 md:p-5 pb-24">
      <header className="flex flex-wrap items-center gap-3 mb-4">
        <div className="text-lg font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-neon-blue to-neon-pink">
          OMNI<span className="text-white">TRIVIA</span>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-[10px] font-mono uppercase tracking-widest text-neon-yellow">
          remote
        </span>
        {snapshot?.gameName && (
          <span className="text-sm font-bold text-slate-300 truncate max-w-[12rem]">
            {snapshot.gameName}
          </span>
        )}
        <span className="text-xs font-mono text-slate-500">PIN {link.pin}</span>
        <CodeRedBadge size="sm" label="" />
        <NeonNoelBadge size="sm" label="" />
        {snapshot && snapshot.roundNumber > 0 && (
          <span className="text-xs font-mono text-slate-500">
            R{snapshot.roundNumber}/{snapshot.totalRounds}
          </span>
        )}

        <span
          className={`ml-auto flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-widest ${
            ready && link.hostLive ? "text-neon-green" : "text-amber-300 animate-pulse"
          }`}
        >
          {ready && link.hostLive ? <Radio size={13} /> : <Hourglass size={13} />}
          {ready ? (link.hostLive ? "host live" : "host quiet") : "not linked yet"}
        </span>
        <button
          onClick={link.signOut}
          className="p-2 rounded-lg border border-slate-700 text-slate-400"
          title="Sign this remote out"
          aria-label="Sign this remote out"
        >
          <LogOut size={14} />
        </button>
      </header>

      {!ready && snapshot && (
        <p className="mb-4 text-sm text-amber-200 border border-amber-500/40 bg-amber-500/10 rounded-lg px-3 py-2">
          Showing the game, but the host window has not let this remote in yet —
          buttons will not do anything until it does. Is the host laptop awake,
          with the game open?
        </p>
      )}

      {snapshot && hostPlayer && snapshot.phase !== GamePhase.GAME_OVER && (
        <button
          onClick={() =>
            send(
              { kind: "set-host-answering", enabled: !snapshot.hostAnswering },
              `Your answering ${snapshot.hostAnswering ? "off" : "on"}`,
            )
          }
          className={`mb-4 w-full flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs ${
            snapshot.hostAnswering
              ? "border-neon-green/60 text-neon-green"
              : "border-slate-700 text-slate-400"
          }`}
        >
          <CheckCircle2 size={14} />
          <span className="flex-1">
            Your seat ({hostPlayer.name}) is{" "}
            {snapshot.hostAnswering ? "answering" : "not answering"} — tap to switch.
            {snapshot.hostAnswering && " Nothing on this remote plays for you, so switch it off while you walk the room."}
          </span>
        </button>
      )}

      {/* The theme, from the floor: Neon, Code Red or Neon Noel. Open all
          night: it is only how the screens look. The host window does the
          switching, so the remote shows the theme it reports, not the one
          this tap asked for. */}
      {snapshot && (
        <div className="mb-4">
          <ThemeToggle
            theme={snapshot.theme ?? "neon"}
            onChange={(theme) =>
              send({ kind: "set-theme", theme }, `Theme: ${themeInfo(theme).label}`)
            }
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 space-y-4">
          {body()}
          {snapshot &&
            (snapshot.phase === GamePhase.CATEGORY_SELECT ||
              snapshot.phase === GamePhase.PLAYING ||
              snapshot.phase === GamePhase.ROUND_END) && (
              <EndGameRemote snapshot={snapshot} send={send} />
            )}
        </div>
        {snapshot && (
          <div className="space-y-4">
            <BenchRemote snapshot={snapshot} send={send} />
            {snapshot.phase !== GamePhase.PLAYING && snapshot.phase !== GamePhase.LOBBY && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
                <span className="text-[11px] text-slate-400">
                  Big screen moves itself on next round
                </span>
                <AutoAdvanceSwitch snapshot={snapshot} send={send} />
              </div>
            )}
            <Card
              title="Scores"
              action={
                link.codes.size > 0 ? (
                  <button
                    onClick={() => setShowCodes((shown) => !shown)}
                    className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-widest text-slate-400"
                  >
                    {showCodes ? <EyeOff size={12} /> : <Eye size={12} />} rejoin codes
                  </button>
                ) : undefined
              }
            >
              <Standings
                players={snapshot.players}
                codes={link.codes}
                showCodes={showCodes}
                live={snapshot.phase === GamePhase.PLAYING ? link.liveScores : undefined}
                bringBack={
                  snapshot.phase === GamePhase.CATEGORY_SELECT ||
                  snapshot.phase === GamePhase.PLAYING ||
                  snapshot.phase === GamePhase.ROUND_END
                    ? (player) =>
                        send(
                          { kind: "set-player-inactive", playerId: player.id, inactive: false },
                          `Bring ${player.name} back`,
                        )
                    : undefined
                }
                reinstate={
                  snapshot.phase === GamePhase.CATEGORY_SELECT ||
                  snapshot.phase === GamePhase.PLAYING ||
                  snapshot.phase === GamePhase.ROUND_END
                    ? (player) =>
                        send({ kind: "reinstate", playerId: player.id }, `${player.name} back in the bracket`)
                    : undefined
                }
              />
            </Card>
            <Card
              title="Big screen text"
              action={
                <button
                  onClick={() => setShowText((shown) => !shown)}
                  className="text-[10px] font-mono uppercase tracking-widest text-slate-400"
                >
                  {showText ? "close" : "edit"}
                </button>
              }
            >
              {showText ? (
                <BroadcastTextForm
                  compact
                  broadcastTitle={snapshot.broadcastTitle}
                  broadcastSubtitle={snapshot.broadcastSubtitle}
                  onApply={(text) =>
                    send(
                      { kind: "set-broadcast-text", title: text.title, subtitle: text.subtitle },
                      "Big screen text",
                    )
                  }
                />
              ) : (
                <p className="text-xs text-slate-400 truncate">
                  {renderBroadcastText(snapshot.broadcastTitle, DEFAULT_BROADCAST_TITLE)} —{" "}
                  {renderBroadcastText(snapshot.broadcastSubtitle, DEFAULT_BROADCAST_SUBTITLE)}
                </p>
              )}
            </Card>
            {snapshot.bracket.length > 0 && (
              <Card
                title={
                  snapshot.freeForAll
                    ? "Free-for-all"
                    : snapshot.roundRobin
                      ? "Round robin"
                      : "Bracket"
                }
              >
                <BracketView
                  bracket={snapshot.bracket}
                  players={snapshot.players}
                  currentRound={snapshot.roundNumber}
                  championId={snapshot.championId}
                />
              </Card>
            )}
          </div>
        )}
      </div>

      {visibleFeedback && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] rounded-full border bg-slate-900/95 px-4 py-2 text-sm shadow-xl flex items-center gap-2 ${FEEDBACK_TONE[visibleFeedback.state]}`}
          role="status"
        >
          {visibleFeedback.state === "sent" && <Loader2 size={14} className="animate-spin" />}
          <span className="font-bold">{visibleFeedback.label}</span>
          <span className="opacity-80">
            {visibleFeedback.state === "sent"
              ? "sending…"
              : visibleFeedback.state === "done"
                ? "done"
                : visibleFeedback.state === "refused"
                  ? `— ${visibleFeedback.reason ?? "not done"}`
                  : "— no answer from the host window"}
          </span>
        </div>
      )}
    </div>
  );
};

export default RemoteControlScreen;
