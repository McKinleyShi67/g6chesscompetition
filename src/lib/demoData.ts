import type { DivisionId, DivisionState, MatchResult, Player, TournamentState } from '../types/tournament';
import { CLIENT_ID } from './sync';
import {
  applyMatchResultWithRules,
  createDefaultLateCheckInDivision,
  createEmptyDivision,
  generateFinalRound,
  generateNextPrelimRound,
  generateSemifinalRound,
} from './engine';

const EXPERT_ROSTER: Array<[string, string]> = [
  ['Marcus Chen', '6-1'],
  ['Elena Vance', '6-3'],
  ['Liam Takahashi', '6-2'],
  ['Sophia Patel', '6-4'],
  ['Noah Lindqvist', '6-1'],
  ['Chloe Zhang', '6-5'],
  ['Ethan Brooks', '6-2'],
  ['Aria Kim', '6-6'],
  ['Lucas Rossi', '6-3'],
  ['Maya Al-Mansoor', '6-4'],
  ['Oliver Wu', '6-1'],
  ['Zoe Kowalski', '6-5'],
  ['Daniel Park', '6-2'],
  ['Hannah Müller', '6-6'],
  ['Isaac Morales', '6-3'],
  ['Grace Liu', '6-4'],
];

const BEGINNER_ROSTER: Array<[string, string]> = [
  ['Leo Ramirez', '6-1'],
  ['Mia Thompson', '6-2'],
  ['Aiden Xu', '6-3'],
  ['Ella Nguyen', '6-1'],
  ['Caleb Foster', '6-4'],
  ['Ruby Goldstein', '6-5'],
  ['Julian Cho', '6-2'],
  ['Nora Bennett', '6-6'],
  ['Owen Gallagher', '6-3'],
  ['Lily Sharma', '6-4'],
  ['Henry Sato', '6-5'],
  ['Violet Hughes', '6-1'],
  ['Dylan Ortiz', '6-2'],
  ['Claire Dubois', '6-6'],
  ['Samir Hassan', '6-3'],
  ['Isla MacLeod', '6-4'],
];

function buildPlayers(division: DivisionId, roster: Array<[string, string]>, checkedIn = false): Player[] {
  return roster.map(([name, classRoom], idx) => ({
    id: `${division}-p${idx + 1}`,
    name,
    classRoom,
    division,
    seed: idx + 1,
    checkedIn,
    checkedInDay2: checkedIn,
    roundCheckIn: { 1: checkedIn, 2: checkedIn, 3: checkedIn, 4: checkedIn },
    withdrawn: false,
  }));
}

export function createEmptyTournament(): TournamentState {
  return {
    version: 1,
    revision: 1,
    updatedAt: Date.now(),
    lastClientId: CLIENT_ID,
    title: 'G6 Chess Championship',
    subtitle: '4-Round Swiss Prelims & Top-4 Knockouts • Zone A & Zone B',
    isDemo: false,
    divisions: {
      expert: createEmptyDivision('expert'),
      beginner: createEmptyDivision('beginner'),
      lateCheckIn: createDefaultLateCheckInDivision(),
    },
    timer: {
      durationSec: 16 * 60,
      remainingSecAtPause: 16 * 60,
      startedAtMs: null,
      running: false,
      label: 'Swiss Round • 16:00',
      warnAtSec: 4 * 60,
      soundEnabled: true,
    },
    projectorMode: 'LIVE_SPLIT',
    tickerMessage: 'Welcome to the G6 Chess Championship! Touch-move in effect • No phones at the boards • Report results immediately to the arbiter desk.',
  };
}

export function createDemoPrelimTournament(): TournamentState {
  const expert: DivisionState = {
    ...createEmptyDivision('expert'),
    checkInFinalized: false,
    checkInDay2Finalized: false,
    breakSize: 0,
    players: buildPlayers('expert', EXPERT_ROSTER, false),
  };
  const beginner: DivisionState = {
    ...createEmptyDivision('beginner'),
    checkInFinalized: false,
    checkInDay2Finalized: false,
    breakSize: 0,
    players: buildPlayers('beginner', BEGINNER_ROSTER, false),
  };

  return {
    ...createEmptyTournament(),
    isDemo: true,
    divisions: {
      expert,
      beginner,
      lateCheckIn: createDefaultLateCheckInDivision(),
    },
    timer: {
      durationSec: 16 * 60,
      remainingSecAtPause: 16 * 60,
      startedAtMs: null,
      running: false,
      label: 'Day 1 Check-In • 16:00 Swiss',
      warnAtSec: 4 * 60,
      soundEnabled: true,
    },
    projectorMode: 'LIVE_SPLIT',
    tickerMessage: 'Welcome to the G6 Chess Championship! Expert Division plays in Room 1 • Beginner Division plays in Room 2 & Room 3.',
  };
}

function simulateCompletedPrelims(div: DivisionState): DivisionState {
  let current = div;
  const pattern: MatchResult[][] = [
    ['W_WIN', 'B_WIN', 'W_WIN', 'DRAW', 'W_WIN', 'B_WIN', 'DRAW', 'W_WIN'],
    ['W_WIN', 'DRAW', 'W_WIN', 'B_WIN', 'DRAW', 'W_WIN', 'B_WIN', 'W_WIN'],
    ['B_WIN', 'W_WIN', 'DRAW', 'W_WIN', 'B_WIN', 'W_WIN', 'DRAW', 'B_WIN'],
    ['W_WIN', 'DRAW', 'B_WIN', 'W_WIN', 'W_WIN', 'DRAW', 'B_WIN', 'W_WIN'],
  ];

  for (let r = 0; r < 4; r++) {
    const round = generateNextPrelimRound(current);
    if (!round) break;
    current = { ...current, rounds: [...current.rounds, round] };
    round.matches.forEach((m, idx) => {
      const res = pattern[r][idx % pattern[r].length];
      current = applyMatchResultWithRules(current, round.id, m.id, res);
    });
  }
  return current;
}

export function createDemoKnockoutTournament(): TournamentState {
  let expert = simulateCompletedPrelims({
    ...createEmptyDivision('expert'),
    checkInFinalized: true,
    checkInDay2Finalized: true,
    breakSize: 4,
    players: buildPlayers('expert', EXPERT_ROSTER, true),
  });
  let beginner = simulateCompletedPrelims({
    ...createEmptyDivision('beginner'),
    checkInFinalized: true,
    checkInDay2Finalized: true,
    breakSize: 4,
    players: buildPlayers('beginner', BEGINNER_ROSTER, true),
  });

  const eSf = generateSemifinalRound(expert)!;
  expert = { ...expert, rounds: [...expert.rounds, eSf] };
  expert = applyMatchResultWithRules(expert, eSf.id, eSf.matches[0].id, 'W_WIN');
  expert = applyMatchResultWithRules(expert, eSf.id, eSf.matches[1].id, 'BLITZ_LIVE');

  const bSf = generateSemifinalRound(beginner)!;
  beginner = { ...beginner, rounds: [...beginner.rounds, bSf] };
  beginner = applyMatchResultWithRules(beginner, bSf.id, bSf.matches[0].id, 'B_TB');
  beginner = applyMatchResultWithRules(beginner, bSf.id, bSf.matches[1].id, 'PENDING');

  return {
    ...createEmptyTournament(),
    isDemo: true,
    divisions: {
      expert,
      beginner,
      lateCheckIn: createDefaultLateCheckInDivision(),
    },
    timer: {
      durationSec: 14 * 60,
      remainingSecAtPause: 5 * 60 + 12,
      startedAtMs: null,
      running: false,
      label: 'Thursday Semifinals • 7m Clock',
      warnAtSec: 120,
      soundEnabled: true,
    },
    projectorMode: 'BRACKET',
    tickerMessage: 'Thursday Top-4 Knockouts! Drawn regulation games go straight to 3-minute sudden-death blitz tiebreaks with swapped colors!',
  };
}

export function createDemoPodiumTournament(): TournamentState {
  const ko = createDemoKnockoutTournament();
  let expert = ko.divisions.expert;
  let beginner = ko.divisions.beginner;

  const eSf = expert.rounds.find((r) => r.stage === 'SEMIFINAL')!;
  expert = applyMatchResultWithRules(expert, eSf.id, eSf.matches[1].id, 'W_TB');
  const eFinal = generateFinalRound(expert)!;
  expert = { ...expert, rounds: [...expert.rounds, eFinal] };
  expert = applyMatchResultWithRules(expert, eFinal.id, eFinal.matches[0].id, 'W_WIN');
  expert = applyMatchResultWithRules(expert, eFinal.id, eFinal.matches[1].id, 'B_WIN');

  const bSf = beginner.rounds.find((r) => r.stage === 'SEMIFINAL')!;
  beginner = applyMatchResultWithRules(beginner, bSf.id, bSf.matches[1].id, 'W_WIN');
  const bFinal = generateFinalRound(beginner)!;
  beginner = { ...beginner, rounds: [...beginner.rounds, bFinal] };
  beginner = applyMatchResultWithRules(beginner, bFinal.id, bFinal.matches[0].id, 'B_TB');
  beginner = applyMatchResultWithRules(beginner, bFinal.id, bFinal.matches[1].id, 'W_WIN');

  return {
    ...ko,
    divisions: {
      expert,
      beginner,
      lateCheckIn: ko.divisions.lateCheckIn ?? createDefaultLateCheckInDivision(),
    },
    timer: {
      durationSec: 12 * 60,
      remainingSecAtPause: 0,
      startedAtMs: null,
      running: false,
      label: 'Awards Ceremony',
      warnAtSec: 0,
      soundEnabled: true,
    },
    projectorMode: 'PODIUM',
    tickerMessage: 'Congratulations to our G6 Chess Champions, Runners-Up, and Finalists! Formal awards will be presented at Friday Grade Assembly.',
  };
}
