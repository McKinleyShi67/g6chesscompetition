export type DivisionId = 'expert' | 'beginner' | 'lateCheckIn';

export type RoomSelection = 'Room 1' | 'Room 2' | 'All Rooms' | 'Late Check-In';

export type DivisionFormat = 'swiss' | 'round-robin';

export type SwissResult =
  | 'PENDING'
  | 'W_WIN'
  | 'DRAW'
  | 'B_WIN'
  | 'BYE'
  | 'W_FORFEIT_WIN'
  | 'B_FORFEIT_WIN'
  | 'DOUBLE_FORFEIT';

export type KnockoutResult =
  | 'PENDING'
  | 'BLITZ_LIVE'
  | 'W_WIN'
  | 'B_WIN'
  | 'W_TB'
  | 'B_TB';

export type MatchResult = SwissResult | KnockoutResult;

export type RoundStage = 'PRELIM' | 'KNOCKOUT' | 'SEMIFINAL' | 'FINAL';

export type ProjectorMode =
  | 'LIVE_SPLIT'
  | 'EXPERT_ONLY'
  | 'BEGINNER_ONLY'
  | 'STANDINGS'
  | 'BRACKET'
  | 'PODIUM'
  | 'AUTO_CYCLE';

export interface Player {
  id: string;
  name: string;
  classRoom: string;
  division: DivisionId;
  seed: number;
  basePoints?: number;
  baseBuchholz?: number;
  baseProgressive?: number;
  baseWins?: number;
  baseDraws?: number;
  baseLosses?: number;
  pinnedRank?: number;
  checkedIn: boolean;
  checkedInDay2: boolean;
  roundCheckIn?: Record<number, boolean>; // rounds 1..4
  elimCheckedIn?: boolean;
  assignedRoom?: 'Room 1' | 'Room 2' | 'Late Check-In';
  withdrawn: boolean;
  withdrawReason?: string;
}

export interface Match {
  id: string;
  boardNumber: number;
  boardLabel: string; // e.g. A1, B2
  roomIndex: number;
  roomName: string;
  timeSlot?: string;
  groupLabel?: string;
  whiteId: string;
  blackId: string | null; // null when BYE
  result: MatchResult;
  stage: RoundStage;
  knockoutRoundSize?: number; // e.g. 8 for QF, 4 for SF, 2 for Final
  knockoutSlot?: string; // e.g. 'QF1', 'SF1', 'FINAL', 'THIRD_PLACE'
  whiteSeed?: number;
  blackSeed?: number;
  lastResultAt?: number;
}

export interface Round {
  id: string;
  number: number; // 1..4 for Swiss, 5+ for Knockouts
  name: string; // e.g. "Round 1", "Quarterfinals", "Semifinals", "Championship & 3rd Place"
  stage: RoundStage;
  elimDay?: number;
  elimTimeSlot?: '12:30' | '12:40' | 'SPLIT';
  matches: Match[];
  createdAt: number;
}

export interface DivisionState {
  id: DivisionId;
  name: string;
  zoneLabel: string; // "Zone A" / "Zone B"
  boardPrefix: string; // "A" / "B"
  rooms: string[]; // Expert: ["Room 1"], Beginner: ["Room 2", "Room 3"]
  format: DivisionFormat;
  swissRoundCount: number; // default 4
  checkInFinalized: boolean;
  checkInDay2Finalized: boolean;
  finalizedCheckInRounds?: number[]; // rounds 1..4 finalized
  finalizedRoomCheckIns?: Record<string, number[]>; // per-room finalized rounds
  elimCheckInFinalized?: boolean;
  breakSize: number; // power of 2 closest to ~35% of checked-in players
  players: Player[];
  rounds: Round[];
  tiebreakOverrides: string[]; // optional player IDs for manual cutoff tie resolution
}

export interface TimerState {
  durationSec: number;
  remainingSecAtPause: number;
  startedAtMs: number | null;
  running: boolean;
  label: string;
  warnAtSec: number; // e.g. 240s (4m warning on 16m Swiss)
  soundEnabled: boolean;
}

export interface TournamentState {
  version: number;
  revision: number;
  updatedAt: number;
  lastClientId?: string;
  title: string;
  subtitle: string;
  isDemo: boolean;
  divisions: Record<DivisionId, DivisionState>;
  timer: TimerState;
  projectorMode: ProjectorMode;
  projectorRound?: 'AUTO' | number;
  projectorTimeSlot?: 'ALL' | '12:30' | '12:40';
  projectorBoardFilter?: string;
  currentElimDay?: number;
  tickerMessage: string;
}

export interface StandingRow {
  rank: number;
  player: Player;
  points: number;
  buchholz: number;
  progressive: number;
  wins: number;
  draws: number;
  losses: number;
  byes: number;
  gamesPlayed: number;
  colorBalance: number; // #W - #B
  lastColor: 'W' | 'B' | null;
  roundHistory: Array<{
    roundNumber: number;
    score: number;
    color: 'W' | 'B' | 'BYE';
    outcome: 'W' | 'D' | 'L' | 'BYE' | 'F';
  }>;
}

export interface PodiumSlots {
  first: Player | null;
  second: Player | null;
  third: Player | null;
  fourth: Player | null;
  complete: boolean;
}
