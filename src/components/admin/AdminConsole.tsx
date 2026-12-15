import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  ExternalLink,
  Plus,
  Search,
  Shuffle,
  Trash2,
  Upload,
  UserCheck,
  UserX,
} from 'lucide-react';
import type {
  DivisionFormat,
  DivisionId,
  DivisionState,
  Match,
  MatchResult,
  Player,
  ProjectorMode,
  RoomSelection,
  Round,
  TournamentState,
} from '../../types/tournament';
import {
  applyMatchResultWithRules,
  balanceRoomsAcrossDivisions,
  computeBreakSize,
  computeStandings,
  finalizeBothRound1CheckIn,
  finalizeRoundCheckIn,
  generateEliminationRoundForSlot,
  generateInitialKnockoutRound,
  generateNextKnockoutRound,
  generateNextPrelimRound,
  getKnockoutRounds,
  getPrelimRounds,
  getTargetBreakSize,
  isMatchCompleted,
  isPlayerActive,
  isRoundCompleted,
} from '../../lib/engine';
import {
  createDemoKnockoutTournament,
  createDemoPodiumTournament,
  createDemoPrelimTournament,
  createEmptyTournament,
} from '../../lib/demoData';

interface AdminConsoleProps {
  state: TournamentState;
  onUpdateState: (updater: (prev: TournamentState) => TournamentState) => void;
  selectedRoom: RoomSelection;
  onSwitchRoom: () => void;
}

type AdminTab = 'players' | 'checkin' | 'pairings' | 'standings';

const PROJECTOR_MODES: Array<{ id: ProjectorMode; label: string }> = [
  { id: 'LIVE_SPLIT', label: 'Live Split' },
  { id: 'EXPERT_ONLY', label: 'Expert Only' },
  { id: 'BEGINNER_ONLY', label: 'Beginner Only' },
  { id: 'STANDINGS', label: 'Standings' },
  { id: 'BRACKET', label: 'Bracket' },
  { id: 'PODIUM', label: 'Podium' },
  { id: 'AUTO_CYCLE', label: 'Auto-Cycle' },
];

export function AdminConsole({
  state,
  onUpdateState,
  selectedRoom,
  onSwitchRoom,
}: AdminConsoleProps) {
  const isLateCheckIn = selectedRoom === 'Late Check-In';
  const prelimsAllDone = (['expert', 'beginner'] as const).every((id) => {
    const div = state.divisions[id];
    const p = getPrelimRounds(div);
    return p.length >= div.swissRoundCount && p.every(isRoundCompleted);
  });
  const anyKoRounds =
    getKnockoutRounds(state.divisions.expert).length > 0 ||
    getKnockoutRounds(state.divisions.beginner).length > 0;

  const [tab, setTab] = useState<AdminTab>(() => {
    if (selectedRoom === 'Late Check-In') {
      return state.divisions.lateCheckIn.rounds.length === 0 ? 'checkin' : 'pairings';
    }
    if (prelimsAllDone) {
      if (selectedRoom === 'Room 1' && !state.divisions.beginner.elimCheckInFinalized) return 'checkin';
      if (selectedRoom === 'Room 2' && !state.divisions.expert.elimCheckInFinalized) return 'checkin';
      return 'pairings';
    }
    return state.divisions.expert.rounds.length === 0 && state.divisions.beginner.rounds.length === 0
      ? 'checkin'
      : 'pairings';
  });
  const [viewMode, setViewMode] = useState<'PRELIMS' | number>(() =>
    prelimsAllDone || anyKoRounds ? state.currentElimDay ?? 1 : 'PRELIMS'
  );
  const [divFilter, setDivFilter] = useState<'both' | DivisionId>('both');
  const [roomFilter, setRoomFilter] = useState<string>(
    selectedRoom === 'All Rooms' ? 'all' : selectedRoom
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [checkInSearch, setCheckInSearch] = useState('');
  const [showProjectorGuide, setShowProjectorGuide] = useState(false);
  const [selectedRoundIdx, setSelectedRoundIdx] = useState<Record<DivisionId, number | null>>({
    expert: null,
    beginner: null,
    lateCheckIn: null,
  });

  // Player add state
  const [newPlayerName, setNewPlayerName] = useState<Record<DivisionId, string>>({
    expert: '',
    beginner: '',
    lateCheckIn: '',
  });
  const [newPlayerClass, setNewPlayerClass] = useState<Record<DivisionId, string>>({
    expert: '6-1',
    beginner: '6-1',
    lateCheckIn: '6-1',
  });
  const [bulkText, setBulkText] = useState<Record<DivisionId, string>>({
    expert: '',
    beginner: '',
    lateCheckIn: '',
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const expertStandings = useMemo(() => computeStandings(state.divisions.expert), [state.divisions.expert]);
  const beginnerStandings = useMemo(
    () => computeStandings(state.divisions.beginner),
    [state.divisions.beginner]
  );
  const lateCheckInStandings = useMemo(
    () => computeStandings(state.divisions.lateCheckIn),
    [state.divisions.lateCheckIn]
  );

  const standingsMap = useMemo(() => {
    const map = new Map<string, number>();
    expertStandings.forEach((s) => map.set(s.player.id, s.points));
    beginnerStandings.forEach((s) => map.set(s.player.id, s.points));
    lateCheckInStandings.forEach((s) => map.set(s.player.id, s.points));
    return map;
  }, [expertStandings, beginnerStandings, lateCheckInStandings]);

  const seedMap = useMemo(() => {
    const map = new Map<string, number>();
    expertStandings.forEach((s) => map.set(s.player.id, s.rank));
    beginnerStandings.forEach((s) => map.set(s.player.id, s.rank));
    lateCheckInStandings.forEach((s) => map.set(s.player.id, s.rank));
    return map;
  }, [expertStandings, beginnerStandings, lateCheckInStandings]);

  const renderSeedBadge = (seed: number | undefined) =>
    seed ? (
      <span
        className="mono"
        style={{
          display: 'inline-block',
          fontSize: 11,
          fontWeight: 700,
          color: '#4338ca',
          background: '#eef2ff',
          border: '1px solid #c7d2fe',
          padding: '0px 5px',
          borderRadius: 4,
          marginRight: 6,
          verticalAlign: 'middle',
        }}
      >
        #{seed}
      </span>
    ) : null;

  const openProjector = () => {
    const url =
      selectedRoom === 'All Rooms'
        ? '/?view=projector'
        : `/?view=projector&room=${encodeURIComponent(selectedRoom)}`;
    window.open(url, 'g6_chess_projector', 'noopener');
  };

  const updateDivision = (divId: DivisionId, updater: (div: DivisionState) => DivisionState) => {
    onUpdateState((prev) => ({
      ...prev,
      isDemo: false,
      divisions: {
        ...prev.divisions,
        [divId]: updater(prev.divisions[divId]),
      },
    }));
  };

  const handleSetResult = (divId: DivisionId, roundId: string, matchId: string, result: MatchResult) => {
    updateDivision(divId, (div) => applyMatchResultWithRules(div, roundId, matchId, result));
  };

  const handleSwapColors = (divId: DivisionId, roundId: string, matchId: string) => {
    updateDivision(divId, (div) => ({
      ...div,
      rounds: div.rounds.map((r) =>
        r.id !== roundId
          ? r
          : {
              ...r,
              matches: r.matches.map((m) =>
                m.id !== matchId || !m.blackId
                  ? m
                  : {
                      ...m,
                      whiteId: m.blackId,
                      blackId: m.whiteId,
                      whiteSeed: m.blackSeed,
                      blackSeed: m.whiteSeed,
                    }
              ),
            }
      ),
    }));
  };

  const handleRandomColors = (divId: DivisionId, roundId: string, matchId: string) => {
    if (Math.random() < 0.5) {
      handleSwapColors(divId, roundId, matchId);
    }
  };

  const handleDrawUnfinished = (divId: DivisionId, roundId: string) => {
    updateDivision(divId, (div) => {
      let next = div;
      const round = div.rounds.find((r) => r.id === roundId);
      if (!round) return div;
      for (const m of round.matches) {
        if (selectedRoom !== 'All Rooms' && m.roomName && m.roomName !== selectedRoom) continue;
        if (m.result === 'PENDING' && m.blackId) {
          next = applyMatchResultWithRules(next, roundId, m.id, 'DRAW');
        }
      }
      return next;
    });
  };

  const handleToggleElimCheckIn = (divId: DivisionId, playerId: string) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) =>
        p.id === playerId ? { ...p, elimCheckedIn: !(p.elimCheckedIn === true) } : p
      ),
    }));
  };

  const handleSetAllElimCheckIn = (divId: DivisionId, checkedIn: boolean) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) => ({ ...p, elimCheckedIn: checkedIn })),
    }));
  };

  const handleFinalizeElimCheckInAndDraw = (divId: DivisionId) => {
    onUpdateState((prev) => {
      const div = prev.divisions[divId];
      const updatedDiv: DivisionState = {
        ...div,
        elimCheckInFinalized: true,
        players: div.players.map((p) => ({ ...p, elimCheckedIn: p.elimCheckedIn === true })),
      };
      const koRound = generateInitialKnockoutRound(updatedDiv);
      return {
        ...prev,
        isDemo: false,
        currentElimDay: Math.max(prev.currentElimDay ?? 1, 1),
        divisions: {
          ...prev.divisions,
          [divId]: koRound
            ? { ...updatedDiv, rounds: [...updatedDiv.rounds, koRound] }
            : updatedDiv,
        },
      };
    });
    setSelectedRoundIdx((prev) => ({ ...prev, [divId]: null }));
    setViewMode(1);
    setTab('pairings');
  };

  const handleGenerate1240Slot = (divId: DivisionId, elimDay: number) => {
    onUpdateState((prev) => {
      const div = prev.divisions[divId];
      const nextRound = generateEliminationRoundForSlot(div, elimDay, '12:40');
      if (!nextRound) return prev;
      return {
        ...prev,
        isDemo: false,
        divisions: {
          ...prev.divisions,
          [divId]: {
            ...div,
            rounds: [...div.rounds, nextRound],
          },
        },
      };
    });
  };

  const handleProceedDivToNextElimDay = (divId: 'expert' | 'beginner', nextDay: number) => {
    onUpdateState((prev) => {
      const div = prev.divisions[divId];
      const finalRound = div.rounds.find((r) => r.stage === 'FINAL');
      if (finalRound && isRoundCompleted(finalRound)) return prev;
      const alreadyHasSlot = div.rounds.some(
        (r) => r.stage !== 'PRELIM' && r.elimDay === nextDay && r.elimTimeSlot === '12:30'
      );
      if (alreadyHasSlot) return prev;
      const nextRound = generateEliminationRoundForSlot(div, nextDay, '12:30');
      if (!nextRound) return prev;

      return {
        ...prev,
        isDemo: false,
        currentElimDay: Math.max(prev.currentElimDay ?? 1, nextDay),
        divisions: {
          ...prev.divisions,
          [divId]: {
            ...div,
            rounds: [...div.rounds, nextRound],
          },
        },
      };
    });
    setViewMode(nextDay);
  };

  const handleResetEliminationOnly = () => {
    if (
      !window.confirm(
        'Reset all Elimination check-ins and brackets while keeping Prelim Rounds 1–3 and standings?'
      )
    ) {
      return;
    }
    const resetElimDiv = (div: DivisionState): DivisionState => ({
      ...div,
      elimCheckInFinalized: false,
      rounds: getPrelimRounds(div),
      players: div.players.map((p) => ({
        ...p,
        elimCheckedIn: undefined,
      })),
    });

    onUpdateState((prev) => ({
      ...prev,
      currentElimDay: 1,
      divisions: {
        ...prev.divisions,
        expert: resetElimDiv(prev.divisions.expert),
        beginner: resetElimDiv(prev.divisions.beginner),
      },
    }));
    setViewMode(1);
    setTab('checkin');
  };

  const handleGenerateNext = (divId: DivisionId) => {
    updateDivision(divId, (div) => {
      const prelims = getPrelimRounds(div);
      const koRounds = getKnockoutRounds(div);

      let nextRound: Round | null = null;
      if (prelims.length < div.swissRoundCount && koRounds.length === 0) {
        nextRound = generateNextPrelimRound(div);
      } else {
        nextRound = generateNextKnockoutRound(div);
      }

      if (!nextRound) return div;
      return {
        ...div,
        rounds: [...div.rounds, nextRound],
      };
    });
    setSelectedRoundIdx((prev) => ({ ...prev, [divId]: null }));
  };

  const handleToggleCheckIn = (divId: DivisionId, playerId: string, roundNum: 1 | 2 | 3 | 4) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) => {
        if (p.id !== playerId) return p;
        const curr = roundNum === 1 ? (p.roundCheckIn?.[1] ?? p.checkedIn) : (p.roundCheckIn?.[roundNum] ?? false);
        const nextVal = !curr;
        return {
          ...p,
          checkedIn: roundNum === 1 ? nextVal : p.checkedIn,
          roundCheckIn: { ...(p.roundCheckIn ?? {}), [roundNum]: nextVal },
        };
      }),
    }));
  };

  const handleSetAllCheckIn = (divId: DivisionId, checkedIn: boolean, roundNum: 1 | 2 | 3 | 4) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) => {
        if (roundNum === 1) {
          return {
            ...p,
            checkedIn,
            roundCheckIn: { ...(p.roundCheckIn ?? {}), 1: checkedIn },
          };
        }
        // Round 1 absentees never appear / never get checked in for R2-R4, and only check in players in this room
        if (p.withdrawn || (p.roundCheckIn?.[1] ?? p.checkedIn) === false) return p;
        if (selectedRoom !== 'All Rooms') {
          const pRoom = p.assignedRoom ?? (div.id === 'expert' ? 'Room 1' : selectedRoom);
          if (pRoom !== selectedRoom) return p;
        }
        return {
          ...p,
          roundCheckIn: { ...(p.roundCheckIn ?? {}), [roundNum]: checkedIn },
        };
      }),
    }));
  };

  const handleFinalizeCheckInAndDraw = (divId: DivisionId, roundNum: 1 | 2 | 3 | 4) => {
    onUpdateState((prev) => {
      if (divId === 'lateCheckIn') {
        const updatedLate = finalizeRoundCheckIn(prev.divisions.lateCheckIn, roundNum);
        return {
          ...prev,
          isDemo: false,
          divisions: {
            ...prev.divisions,
            lateCheckIn: updatedLate,
          },
        };
      }
      if (roundNum === 1) {
        const updatedDiv = finalizeRoundCheckIn(prev.divisions[divId], 1);
        let nextExpert = divId === 'expert' ? updatedDiv : prev.divisions.expert;
        let nextBeginner = divId === 'beginner' ? updatedDiv : prev.divisions.beginner;
        const balanced = balanceRoomsAcrossDivisions(nextExpert, nextBeginner);
        nextExpert = balanced.expert;
        nextBeginner = balanced.beginner;
        return {
          ...prev,
          isDemo: false,
          divisions: { ...prev.divisions, expert: nextExpert, beginner: nextBeginner },
        };
      }
      const updatedDiv = finalizeRoundCheckIn(
        prev.divisions[divId],
        roundNum,
        selectedRoom === 'Room 1' || selectedRoom === 'Room 2' ? selectedRoom : undefined
      );
      return {
        ...prev,
        isDemo: false,
        divisions: {
          ...prev.divisions,
          [divId]: updatedDiv,
        },
      };
    });
    setSelectedRoundIdx((prev) => ({ ...prev, [divId]: roundNum - 1 }));
    setTab('pairings');
  };

  const handleFinalizeBothRound1 = () => {
    onUpdateState((prev) => {
      const { expert, beginner } = finalizeBothRound1CheckIn(
        prev.divisions.expert,
        prev.divisions.beginner
      );
      return {
        ...prev,
        isDemo: false,
        divisions: { ...prev.divisions, expert, beginner },
      };
    });
    setSelectedRoundIdx((prev) => ({ ...prev, expert: 0, beginner: 0 }));
    setTab('pairings');
  };

  const handleDeleteLatestRound = (divId: DivisionId) => {
    updateDivision(divId, (div) => {
      if (div.rounds.length === 0) return div;
      const nextRounds = div.rounds.slice(0, -1);
      const stillHasKo = nextRounds.some((r) => r.stage !== 'PRELIM');
      return {
        ...div,
        elimCheckInFinalized: stillHasKo ? div.elimCheckInFinalized : false,
        rounds: nextRounds,
      };
    });
    setSelectedRoundIdx((prev) => ({ ...prev, [divId]: null }));
  };

  const handleAddPlayer = (divId: DivisionId) => {
    const name = newPlayerName[divId].trim();
    if (!name) return;
    const classRoom = newPlayerClass[divId].trim() || '6-1';

    updateDivision(divId, (div) => {
      const nextSeed = div.players.length + 1;
      const newP: Player = {
        id: `${divId}-p${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        classRoom,
        division: divId,
        seed: nextSeed,
        checkedIn: false,
        checkedInDay2: false,
        roundCheckIn: { 1: false, 2: false, 3: false, 4: false },
        withdrawn: false,
      };
      return { ...div, players: [...div.players, newP] };
    });

    setNewPlayerName((prev) => ({ ...prev, [divId]: '' }));
  };

  const handleBulkAdd = (divId: DivisionId) => {
    const lines = bulkText[divId]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    updateDivision(divId, (div) => {
      let seed = div.players.length + 1;
      const added: Player[] = lines.map((line, i) => {
        const parts = line
          .split(/[,\t|]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const name = parts[0];
        const classRoom = parts[1] || '6-1';
        return {
          id: `${divId}-bulk-${Date.now()}-${i}`,
          name,
          classRoom,
          division: divId,
          seed: seed++,
          checkedIn: false,
          checkedInDay2: false,
          roundCheckIn: { 1: false, 2: false, 3: false, 4: false },
          withdrawn: false,
        };
      });
      return { ...div, players: [...div.players, ...added] };
    });
    setBulkText((prev) => ({ ...prev, [divId]: '' }));
  };

  const handleToggleWithdraw = (divId: DivisionId, playerId: string) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) =>
        p.id === playerId
          ? {
              ...p,
              withdrawn: !p.withdrawn,
              withdrawReason: !p.withdrawn ? 'Manual' : undefined,
            }
          : p
      ),
    }));
  };

  const handleRemovePlayer = (divId: DivisionId, playerId: string) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players
        .filter((p) => p.id !== playerId)
        .map((p, idx) => ({ ...p, seed: idx + 1 })),
    }));
  };

  const handleResetCheckInAndDraws = () => {
    if (
      !window.confirm(
        'Reset all check-ins, draws, and results? Your registered players, rooms, and tournament setup will be kept.'
      )
    ) {
      return;
    }
    const resetDiv = (div: DivisionState): DivisionState => ({
      ...div,
      checkInFinalized: false,
      checkInDay2Finalized: false,
      finalizedCheckInRounds: [],
      finalizedRoomCheckIns: {},
      elimCheckInFinalized: false,
      breakSize: 0,
      tiebreakOverrides: [],
      rounds: [],
      players: div.players.map((p) => ({
        ...p,
        checkedIn: false,
        checkedInDay2: false,
        roundCheckIn: { 1: false, 2: false, 3: false, 4: false },
        elimCheckedIn: undefined,
        assignedRoom: undefined,
        withdrawn: false,
        withdrawReason: undefined,
      })),
    });

    onUpdateState((prev) => {
      if (isLateCheckIn) {
        return {
          ...prev,
          divisions: {
            ...prev.divisions,
            lateCheckIn: resetDiv(prev.divisions.lateCheckIn),
          },
        };
      }
      return {
        ...prev,
        currentElimDay: 1,
        divisions: {
          ...prev.divisions,
          expert: resetDiv(prev.divisions.expert),
          beginner: resetDiv(prev.divisions.beginner),
        },
      };
    });
    setSelectedRoundIdx({ expert: null, beginner: null, lateCheckIn: null });
    setViewMode('PRELIMS');
    setTab('checkin');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `g6-chess-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as TournamentState;
        if (parsed && parsed.divisions?.expert && parsed.divisions?.beginner) {
          onUpdateState(() => parsed);
        }
      } catch {
        // Ignore invalid JSON
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const isRoundCompletedForRoom = (round: Round | undefined): boolean => {
    if (!round || round.matches.length === 0) return false;
    if (selectedRoom === 'All Rooms' || round.stage !== 'PRELIM') {
      return isRoundCompleted(round);
    }
    const roomMatches = round.matches.filter((m) => m.roomName === selectedRoom);
    return roomMatches.length === 0 || roomMatches.every(isMatchCompleted);
  };

  const renderDivisionPairings = (div: DivisionState) => {
    const playerMap = new Map(
      [...state.divisions.expert.players, ...state.divisions.beginner.players, ...div.players].map(
        (p) => [p.id, p]
      )
    );
    const rounds = div.rounds;
    const firstIncompleteIdx = rounds.findIndex((r) => !isRoundCompletedForRoom(r));
    const maxUnlockedIdx = firstIncompleteIdx >= 0 ? firstIncompleteIdx : Math.max(0, rounds.length - 1);
    const rawIdx =
      selectedRoundIdx[div.id] !== null && selectedRoundIdx[div.id]! < rounds.length
        ? selectedRoundIdx[div.id]!
        : maxUnlockedIdx;
    const activeIdx = Math.min(rawIdx, maxUnlockedIdx);
    const currentRound = activeIdx >= 0 ? rounds[activeIdx] : undefined;
    const currentRoundDone = isRoundCompletedForRoom(currentRound);
    const hasNextExistingRound = activeIdx >= 0 && activeIdx + 1 < rounds.length;

    const prelims = getPrelimRounds(div);
    const koRounds = getKnockoutRounds(div);
    const hasFinal = rounds.some((r) => r.stage === 'FINAL');
    const allRoundsDone = rounds.length === 0 || rounds.every(isRoundCompleted);

    let nextButtonLabel = 'Pair Round 1';
    if (rounds.length > 0) {
      if (prelims.length < div.swissRoundCount && koRounds.length === 0) {
        nextButtonLabel = `Generate Round ${prelims.length + 1}`;
      } else if (koRounds.length === 0) {
        const checkedElimCount = div.players.filter((p) => p.elimCheckedIn === true).length;
        nextButtonLabel = div.elimCheckInFinalized
          ? `Generate Elimination Bracket (${checkedElimCount} Players)`
          : 'Elimination Check-In →';
      } else if (!hasFinal) {
        const latestKo = koRounds[koRounds.length - 1];
        nextButtonLabel =
          latestKo.stage === 'SEMIFINAL'
            ? 'Generate Final & 3rd Place'
            : latestKo.matches.length === 4
              ? 'Generate Semifinals'
              : 'Generate Next Knockout Round';
      } else {
        nextButtonLabel = 'Tournament Complete';
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const filteredMatches = (currentRound?.matches ?? []).filter((m) => {
      if (
        selectedRoom !== 'All Rooms' &&
        currentRound?.stage === 'PRELIM' &&
        m.roomName &&
        m.roomName !== selectedRoom &&
        roomFilter !== 'all'
      ) {
        return false;
      }
      if (roomFilter !== 'all' && m.roomName !== roomFilter) return false;
      if (!q) return true;
      const wName = playerMap.get(m.whiteId)?.name.toLowerCase() ?? '';
      const bName = m.blackId ? playerMap.get(m.blackId)?.name.toLowerCase() ?? '' : 'bye';
      const wSeed = m.whiteSeed ?? seedMap.get(m.whiteId) ?? playerMap.get(m.whiteId)?.seed;
      const bSeed = m.blackId ? m.blackSeed ?? seedMap.get(m.blackId) ?? playerMap.get(m.blackId)?.seed : undefined;
      const rName = (m.roomName ?? '').toLowerCase();
      return (
        m.boardLabel.toLowerCase().includes(q) ||
        wName.includes(q) ||
        bName.includes(q) ||
        rName.includes(q) ||
        (wSeed ? `#${wSeed}`.includes(q) : false) ||
        (bSeed ? `#${bSeed}`.includes(q) : false)
      );
    });

    const completedCount = filteredMatches.filter(isMatchCompleted).length;

    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>{div.name}</span>
            <span className="admin-badge">{div.zoneLabel}</span>
            {currentRound && (
              <span className="admin-badge mono">
                {completedCount}/{filteredMatches.length} done
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {currentRound && currentRound.stage === 'PRELIM' && completedCount < filteredMatches.length && (
              <button
                className="btn btn-sm"
                onClick={() => handleDrawUnfinished(div.id, currentRound.id)}
                title="Mark all remaining pending boards as 1-1 Draw (16m Bell)"
              >
                Draw Unfinished
              </button>
            )}
            {nextButtonLabel !== 'Tournament Complete' && (
              <button
                className="btn btn-sm btn-primary"
                disabled={
                  (prelims.length >= div.swissRoundCount && koRounds.length === 0
                    ? div.players.length < 2
                    : div.players.filter(isPlayerActive).length < 2) ||
                  (rounds.length > 0 && !allRoundsDone)
                }
                title={
                  rounds.length > 0 && !allRoundsDone
                    ? 'Finish all prelim rounds before generating bracket'
                    : nextButtonLabel
                }
                onClick={() => {
                  if (prelims.length >= div.swissRoundCount && koRounds.length === 0 && !div.elimCheckInFinalized) {
                    setTab('checkin');
                  } else {
                    handleGenerateNext(div.id);
                  }
                }}
              >
                {nextButtonLabel}
              </button>
            )}
            {rounds.length > 0 && (
              <button
                className="btn btn-sm btn-danger"
                onClick={() => handleDeleteLatestRound(div.id)}
                title="Remove latest round"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        </div>

        {rounds.length > 0 && (
          <div
            style={{
              padding: '8px 16px',
              borderBottom: '1px solid #e5e7eb',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
              background: '#f9fafb',
            }}
          >
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {rounds.map((r, idx) => {
                const isLocked = idx > maxUnlockedIdx;
                return (
                  <button
                    key={r.id}
                    disabled={isLocked}
                    className={`remote-pill ${idx === activeIdx ? 'active' : ''}`}
                    style={{
                      border: idx === activeIdx ? '1px solid #d1d5db' : '1px solid transparent',
                      opacity: isLocked ? 0.4 : 1,
                      cursor: isLocked ? 'not-allowed' : 'pointer',
                    }}
                    title={isLocked ? 'Finish previous round first' : r.name}
                    onClick={() => {
                      if (!isLocked) {
                        setSelectedRoundIdx((prev) => ({ ...prev, [div.id]: idx }));
                      }
                    }}
                  >
                    {r.name}
                  </button>
                );
              })}
            </div>

            {hasNextExistingRound && (
              <button
                className="btn btn-sm btn-primary"
                disabled={!currentRoundDone}
                title={
                  currentRoundDone
                    ? `Go to ${rounds[activeIdx + 1].name}`
                    : 'Finish all boards in this round first'
                }
                onClick={() =>
                  setSelectedRoundIdx((prev) => ({ ...prev, [div.id]: activeIdx + 1 }))
                }
              >
                Next: {rounds[activeIdx + 1].name} →
              </button>
            )}
          </div>
        )}

        {!currentRound ? (
          <div style={{ padding: 28, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>
            {div.players.length < 2
              ? 'Add at least 2 players in Players & Setup to pair Round 1.'
              : `${div.players.filter((p) => !p.withdrawn).length} active players ready. Click "Pair Round 1" above.`}
          </div>
        ) : (
          <table className="match-table">
            <thead>
              <tr>
                <th style={{ width: 58 }}>Bd</th>
                <th>White</th>
                <th style={{ textAlign: 'center', width: currentRound.stage === 'PRELIM' ? 190 : 250 }}>
                  Result
                </th>
                <th>Black</th>
                <th style={{ width: 78, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredMatches.map((m: Match) => {
                const white = playerMap.get(m.whiteId);
                const black = m.blackId ? playerMap.get(m.blackId) : null;
                const wPts = standingsMap.get(m.whiteId) ?? 0;
                const bPts = m.blackId ? standingsMap.get(m.blackId) ?? 0 : 0;
                const isKnockout = m.stage !== 'PRELIM';

                return (
                  <tr key={m.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>
                      {m.boardLabel}
                      <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 500 }}>
                        {m.roomName || div.rooms?.[m.roomIndex ?? 0] || `Room ${(m.roomIndex ?? 0) + 1}`}
                        {m.timeSlot ? ` • ${m.timeSlot}` : ''}
                      </div>
                      {m.groupLabel && (
                        <div style={{ fontSize: 10, color: '#0369a1', fontWeight: 600 }}>{m.groupLabel}</div>
                      )}
                      {m.knockoutSlot && (
                        <div style={{ fontSize: 10, color: '#4f46e5' }}>{m.knockoutSlot}</div>
                      )}
                    </td>
                    <td>
                      <div className="player-cell-name">
                        {renderSeedBadge(m.whiteSeed ?? (white ? seedMap.get(white.id) ?? white.seed : undefined))}
                        {white?.name ?? 'TBD'}
                      </div>
                      <div className="player-cell-meta">
                        {white?.classRoom} • {wPts} pts
                      </div>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      {!black ? (
                        <span className="admin-badge">BYE (+2)</span>
                      ) : !isKnockout ? (
                        <div className="score-seg">
                          <button
                            className={`score-btn ${m.result === 'W_WIN' ? 'active-w' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'W_WIN')}
                          >
                            1–0
                          </button>
                          <button
                            className={`score-btn ${m.result === 'DRAW' ? 'active-d' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'DRAW')}
                          >
                            ½–½
                          </button>
                          <button
                            className={`score-btn ${m.result === 'B_WIN' ? 'active-b' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'B_WIN')}
                          >
                            0–1
                          </button>
                          <button
                            className={`score-btn ${m.result === 'DOUBLE_FORFEIT' ? 'active-ff' : ''}`}
                            onClick={() =>
                              handleSetResult(div.id, currentRound.id, m.id, 'DOUBLE_FORFEIT')
                            }
                            title="0–0 (0 points for each player)"
                          >
                            0–0
                          </button>
                        </div>
                      ) : (
                        <div className="score-seg">
                          <button
                            className={`score-btn ${m.result === 'W_WIN' ? 'active-w' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'W_WIN')}
                          >
                            1–0
                          </button>
                          <button
                            className={`score-btn ${m.result === 'BLITZ_LIVE' ? 'active-blitz' : ''}`}
                            onClick={() =>
                              handleSetResult(div.id, currentRound.id, m.id, 'BLITZ_LIVE')
                            }
                            title="Drawn in regulation: 3m swap-color blitz tiebreak"
                          >
                            ⚡3m
                          </button>
                          <button
                            className={`score-btn ${m.result === 'W_TB' ? 'active-w' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'W_TB')}
                          >
                            W TB
                          </button>
                          <button
                            className={`score-btn ${m.result === 'B_TB' ? 'active-b' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'B_TB')}
                          >
                            B TB
                          </button>
                          <button
                            className={`score-btn ${m.result === 'B_WIN' ? 'active-b' : ''}`}
                            onClick={() => handleSetResult(div.id, currentRound.id, m.id, 'B_WIN')}
                          >
                            0–1
                          </button>
                        </div>
                      )}
                    </td>
                    <td>
                      {black ? (
                        <>
                          <div className="player-cell-name">
                            {renderSeedBadge(m.blackSeed ?? seedMap.get(black.id) ?? black.seed)}
                            {black.name}
                          </div>
                          <div className="player-cell-meta">
                            {black.classRoom} • {bPts} pts
                          </div>
                        </>
                      ) : (
                        <span style={{ color: '#9ca3af', fontStyle: 'italic' }}>Unpaired Bye</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {black && (
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleSwapColors(div.id, currentRound.id, m.id)}
                            title="Swap White & Black"
                          >
                            <ArrowLeftRight size={12} />
                          </button>
                          {isKnockout && (
                            <button
                              className="btn btn-sm"
                              onClick={() => handleRandomColors(div.id, currentRound.id, m.id)}
                              title="Random Color Draw"
                            >
                              <Shuffle size={12} />
                            </button>
                          )}
                          <select
                            aria-label="More match actions"
                            className="input"
                            style={{ padding: '3px 4px', fontSize: 11, width: 26 }}
                            value=""
                            onChange={(e) => {
                              const val = e.target.value as MatchResult;
                              if (val) handleSetResult(div.id, currentRound.id, m.id, val);
                            }}
                          >
                            <option value="">⋯</option>
                            <option value="PENDING">Clear Result</option>
                            <option value="W_FORFEIT_WIN">White Win by Forfeit (+2/0)</option>
                            <option value="B_FORFEIT_WIN">Black Win by Forfeit (0/+2)</option>
                            <option value="DOUBLE_FORFEIT">Double Forfeit (0/0)</option>
                          </select>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    );
  };

  const renderEliminationDayView = (viewDay: number) => {
    const expert = state.divisions.expert;
    const beginner = state.divisions.beginner;
    const expertMap = new Map(expert.players.map((p) => [p.id, p]));
    const beginnerMap = new Map(beginner.players.map((p) => [p.id, p]));

    const isDivFinished = (div: DivisionState) => {
      const fin = div.rounds.find((r) => r.stage === 'FINAL');
      return Boolean(fin && isRoundCompleted(fin));
    };

    const isDayCompleteForDiv = (div: DivisionState, day: number): boolean => {
      if (isDivFinished(div)) return true;
      const dayRounds = getKnockoutRounds(div).filter((r) => (r.elimDay ?? 1) === day);
      if (day === 1) {
        return Boolean(div.elimCheckInFinalized && dayRounds.length > 0 && dayRounds.every(isRoundCompleted));
      }
      const slot1230 = dayRounds.find((r) => r.elimTimeSlot === '12:30');
      if (!slot1230 || !isRoundCompleted(slot1230)) return false;
      if (slot1230.stage === 'FINAL') return true;
      const slot1240 = dayRounds.find((r) => r.elimTimeSlot === '12:40');
      return Boolean(slot1240 && isRoundCompleted(slot1240));
    };

    const hasDaySlot = (div: DivisionState, day: number, slot: '12:30' | '12:40') =>
      getKnockoutRounds(div).some((r) => (r.elimDay ?? 1) === day && r.elimTimeSlot === slot);

    const bothDivisionsFinished = isDivFinished(expert) && isDivFinished(beginner);
    const nextDay = viewDay + 1;
    const expertCanProceed =
      !isDivFinished(expert) &&
      !hasDaySlot(expert, nextDay, '12:30') &&
      isDayCompleteForDiv(expert, viewDay);
    const beginnerCanProceed =
      !isDivFinished(beginner) &&
      !hasDaySlot(beginner, nextDay, '12:30') &&
      isDayCompleteForDiv(beginner, viewDay);

    const allDayRounds: Array<{ div: DivisionState; round: Round; pMap: Map<string, Player> }> = [];
    for (const r of getKnockoutRounds(expert)) {
      if ((r.elimDay ?? 1) === viewDay) allDayRounds.push({ div: expert, round: r, pMap: expertMap });
    }
    for (const r of getKnockoutRounds(beginner)) {
      if ((r.elimDay ?? 1) === viewDay) allDayRounds.push({ div: beginner, round: r, pMap: beginnerMap });
    }

    const r1Playable = allDayRounds.flatMap(({ round }) =>
      round.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 1')
    );
    const r2Playable = allDayRounds.flatMap(({ round }) =>
      round.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 2')
    );

    const q = searchQuery.trim().toLowerCase();

    const renderTimeSlotPanel = (slotTime: '12:30' | '12:40') => {
      const slotItems: Array<{ div: DivisionState; round: Round; match: Match; pMap: Map<string, Player> }> = [];
      for (const { div, round, pMap } of allDayRounds) {
        if (divFilter !== 'both' && div.id !== divFilter) continue;
        for (const m of round.matches) {
          if (m.timeSlot !== slotTime) continue;
          if (roomFilter !== 'all' && m.roomName !== roomFilter) continue;
          if (q) {
            const wName = pMap.get(m.whiteId)?.name.toLowerCase() ?? '';
            const bName = m.blackId ? pMap.get(m.blackId)?.name.toLowerCase() ?? '' : 'bye';
            const wSeed = m.whiteSeed ?? seedMap.get(m.whiteId) ?? pMap.get(m.whiteId)?.seed;
            const bSeed = m.blackId ? m.blackSeed ?? seedMap.get(m.blackId) ?? pMap.get(m.blackId)?.seed : undefined;
            const gName = (m.groupLabel ?? '').toLowerCase();
            if (
              !m.boardLabel.toLowerCase().includes(q) &&
              !wName.includes(q) &&
              !bName.includes(q) &&
              !gName.includes(q) &&
              !div.name.toLowerCase().includes(q) &&
              !(wSeed && `#${wSeed}`.includes(q)) &&
              !(bSeed && `#${bSeed}`.includes(q))
            ) {
              continue;
            }
          }
          slotItems.push({ div, round, match: m, pMap });
        }
      }

      const playableItems = slotItems.filter((item) => item.match.blackId !== null);
      const byeItems = slotItems.filter((item) => item.match.blackId === null);
      const doneCount = playableItems.filter((item) => isMatchCompleted(item.match)).length;

      // Day 2+ 12:40 generation buttons
      const slot1240Generators: DivisionState[] = [];
      if (slotTime === '12:40' && viewDay >= 2) {
        const candidateDivs: DivisionState[] =
          selectedRoom === 'Room 1'
            ? [beginner]
            : selectedRoom === 'Room 2'
              ? [expert]
              : [beginner, expert];
        for (const d of candidateDivs) {
          if (isDivFinished(d)) continue;
          const has1240 = getKnockoutRounds(d).some(
            (r) => (r.elimDay ?? 1) === viewDay && r.elimTimeSlot === '12:40'
          );
          const slot1230 = getKnockoutRounds(d).find(
            (r) => (r.elimDay ?? 1) === viewDay && r.elimTimeSlot === '12:30'
          );
          if (!has1240 && slot1230 && slot1230.stage !== 'FINAL') {
            slot1240Generators.push(d);
          }
        }
      }

      const showDay1CheckInPrompt =
        slotTime === '12:30' &&
        viewDay === 1 &&
        ((selectedRoom === 'Room 1' && !beginner.elimCheckInFinalized) ||
          (selectedRoom === 'Room 2' && !expert.elimCheckInFinalized) ||
          (selectedRoom === 'All Rooms' && (!beginner.elimCheckInFinalized || !expert.elimCheckInFinalized)));

      return (
        <div className="panel" key={slotTime} style={{ marginBottom: 16 }}>
          <div className="panel-header">
            <div className="panel-title">
              <span style={{ fontSize: 15, fontWeight: 800, color: '#111827' }}>{slotTime}</span>
              <span className="admin-badge mono">
                {doneCount}/{playableItems.length} done
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {showDay1CheckInPrompt && (
                <button className="btn btn-sm btn-primary" onClick={() => setTab('checkin')}>
                  Go to Elimination Check-In →
                </button>
              )}
              {slot1240Generators.map((d) => {
                const slot1230 = getKnockoutRounds(d).find(
                  (r) => (r.elimDay ?? 1) === viewDay && r.elimTimeSlot === '12:30'
                );
                const ready = Boolean(slot1230 && isRoundCompleted(slot1230));
                return (
                  <button
                    key={d.id}
                    className="btn btn-sm btn-primary"
                    disabled={!ready}
                    title={
                      ready
                        ? `Generate 12:40 ${d.name} pairings`
                        : `Finish all 12:30 ${d.name} boards first`
                    }
                    onClick={() => handleGenerate1240Slot(d.id, viewDay)}
                  >
                    Generate 12:40 {d.name} Pairings →
                  </button>
                );
              })}
            </div>
          </div>

          {playableItems.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>
              {viewDay === 1 && slotTime === '12:30'
                ? 'Awaiting Elimination Check-In to generate Day 1 pairings.'
                : viewDay >= 2 && slotTime === '12:40' && slot1240Generators.length > 0
                  ? 'Finish all 12:30 boards, then click "Generate 12:40 Pairings" above.'
                  : `No ${slotTime} matches scheduled in ${roomFilter === 'all' ? 'any room' : roomFilter}.`}
            </div>
          ) : (
            <table className="match-table">
              <thead>
                <tr>
                  <th style={{ width: 96 }}>Bd / Div</th>
                  <th>White</th>
                  <th style={{ textAlign: 'center', width: 250 }}>Result</th>
                  <th>Black</th>
                  <th style={{ width: 78, textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {playableItems.map(({ div, round, match: m, pMap }) => {
                  const white = pMap.get(m.whiteId);
                  const black = m.blackId ? pMap.get(m.blackId) : null;
                  const wPts = standingsMap.get(m.whiteId) ?? 0;
                  const bPts = m.blackId ? standingsMap.get(m.blackId) ?? 0 : 0;

                  return (
                    <tr key={m.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        <div>{m.boardLabel}</div>
                        <div style={{ fontSize: 10, color: '#374151', fontWeight: 600 }}>
                          {div.id === 'expert' ? 'Expert' : 'Beginner'} • {round.name}
                        </div>
                        <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 500 }}>
                          {m.roomName}
                          {m.groupLabel ? ` • ${m.groupLabel}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="player-cell-name">
                          {renderSeedBadge(m.whiteSeed ?? (white ? seedMap.get(white.id) ?? white.seed : undefined))}
                          {white?.name ?? 'TBD'}
                        </div>
                        <div className="player-cell-meta">
                          {white?.classRoom} • {wPts} pts
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <div className="score-seg">
                          <button
                            className={`score-btn ${m.result === 'W_WIN' ? 'active-w' : ''}`}
                            onClick={() => handleSetResult(div.id, round.id, m.id, 'W_WIN')}
                          >
                            1–0
                          </button>
                          <button
                            className={`score-btn ${m.result === 'BLITZ_LIVE' ? 'active-blitz' : ''}`}
                            onClick={() => handleSetResult(div.id, round.id, m.id, 'BLITZ_LIVE')}
                            title="Drawn in regulation: 3m swap-color blitz tiebreak"
                          >
                            ⚡3m
                          </button>
                          <button
                            className={`score-btn ${m.result === 'W_TB' ? 'active-w' : ''}`}
                            onClick={() => handleSetResult(div.id, round.id, m.id, 'W_TB')}
                          >
                            W TB
                          </button>
                          <button
                            className={`score-btn ${m.result === 'B_TB' ? 'active-b' : ''}`}
                            onClick={() => handleSetResult(div.id, round.id, m.id, 'B_TB')}
                          >
                            B TB
                          </button>
                          <button
                            className={`score-btn ${m.result === 'B_WIN' ? 'active-b' : ''}`}
                            onClick={() => handleSetResult(div.id, round.id, m.id, 'B_WIN')}
                          >
                            0–1
                          </button>
                        </div>
                      </td>
                      <td>
                        <div className="player-cell-name">
                          {renderSeedBadge(m.blackSeed ?? (black ? seedMap.get(black.id) ?? black.seed : undefined))}
                          {black?.name ?? 'TBD'}
                        </div>
                        <div className="player-cell-meta">
                          {black?.classRoom} • {bPts} pts
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleSwapColors(div.id, round.id, m.id)}
                            title="Swap White & Black"
                          >
                            <ArrowLeftRight size={12} />
                          </button>
                          <button
                            className="btn btn-sm"
                            onClick={() => handleRandomColors(div.id, round.id, m.id)}
                            title="Random Color Draw"
                          >
                            <Shuffle size={12} />
                          </button>
                          <select
                            aria-label="More match actions"
                            className="input"
                            style={{ padding: '3px 4px', fontSize: 11, width: 26 }}
                            value=""
                            onChange={(e) => {
                              const val = e.target.value as MatchResult;
                              if (val) handleSetResult(div.id, round.id, m.id, val);
                            }}
                          >
                            <option value="">⋯</option>
                            <option value="PENDING">Clear Result</option>
                            <option value="W_FORFEIT_WIN">White Win by Forfeit (+2/0)</option>
                            <option value="B_FORFEIT_WIN">Black Win by Forfeit (0/+2)</option>
                            <option value="DOUBLE_FORFEIT">Double Forfeit (0/0)</option>
                          </select>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {byeItems.length > 0 && (
            <div
              style={{
                padding: '8px 16px',
                background: '#f9fafb',
                borderTop: '1px solid #e5e7eb',
                fontSize: 12,
                color: '#4b5563',
              }}
            >
              <strong>BYE — Auto-Advances:</strong>{' '}
              {byeItems
                .map(({ div, match: m, pMap }) => {
                  const p = pMap.get(m.whiteId);
                  const s = m.whiteSeed ?? (p ? seedMap.get(p.id) ?? p.seed : undefined);
                  return `#${s ?? '?'} ${p?.name ?? 'TBD'} [${div.id === 'expert' ? 'Expert' : 'Beginner'}]`;
                })
                .join(', ')}
            </div>
          )}
        </div>
      );
    };

    return (
      <div>
        <div
          className="panel"
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>Elimination — Day {viewDay}</strong>
            <span className="admin-badge mono">
              Room 1 (McKinley): {r1Playable.filter((m) => isMatchCompleted(m)).length}/{r1Playable.length}
            </span>
            <span className="admin-badge mono">
              Room 2 (Michelle): {r2Playable.filter((m) => isMatchCompleted(m)).length}/{r2Playable.length}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {bothDivisionsFinished ? (
              <span className="admin-badge" style={{ background: '#dcfce7', color: '#166534', fontWeight: 700 }}>
                Tournament Complete 🏆
              </span>
            ) : (
              <>
                {(selectedRoom === 'Room 2' || selectedRoom === 'All Rooms') && !isDivFinished(expert) && !hasDaySlot(expert, nextDay, '12:30') && (
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={!expertCanProceed}
                    title={
                      expertCanProceed
                        ? `Advance Room 2 (Expert) to Day ${nextDay} (12:30)`
                        : `Finish all Day ${viewDay} Expert matches in Room 2 first`
                    }
                    onClick={() => handleProceedDivToNextElimDay('expert', nextDay)}
                  >
                    Proceed Room 2 (Expert) to Day {nextDay} →
                  </button>
                )}
                {(selectedRoom === 'Room 1' || selectedRoom === 'All Rooms') && !isDivFinished(beginner) && !hasDaySlot(beginner, nextDay, '12:30') && (
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={!beginnerCanProceed}
                    title={
                      beginnerCanProceed
                        ? `Advance Room 1 (Beginner) to Day ${nextDay} (12:30)`
                        : `Finish all Day ${viewDay} Beginner matches first`
                    }
                    onClick={() => handleProceedDivToNextElimDay('beginner', nextDay)}
                  >
                    Proceed Room 1 (Beginner) to Day {nextDay} →
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {renderTimeSlotPanel('12:30')}
        {renderTimeSlotPanel('12:40')}
      </div>
    );
  };

  const renderDivisionStandings = (div: DivisionState) => {
    const rows =
      div.id === 'expert'
        ? expertStandings
        : div.id === 'lateCheckIn'
          ? lateCheckInStandings
          : beginnerStandings;
    const breakSize = getTargetBreakSize(div) || 4;
    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>{div.name} Standings</span>
            <span className="admin-badge">{div.zoneLabel}</span>
            <span className="admin-badge mono">Break: Top {breakSize}</span>
          </div>
          <span style={{ fontSize: 12, color: '#6b7280' }}>
            Win=2 • Draw=1 • Loss=0 • Tiebreak: BH → Prog
          </span>
        </div>
        <table className="match-table">
          <thead>
            <tr>
              <th style={{ width: 52 }}>Seed</th>
              <th>Player</th>
              <th className="mono" style={{ textAlign: 'right' }}>
                Pts
              </th>
              <th className="mono" style={{ textAlign: 'right' }}>
                BH
              </th>
              <th className="mono" style={{ textAlign: 'right' }}>
                Prog
              </th>
              <th className="mono" style={{ textAlign: 'right' }}>
                W-D-L
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.player.id}
                style={{
                  background: row.rank <= breakSize && !row.player.withdrawn ? '#fffbeb' : undefined,
                  opacity: row.player.withdrawn ? 0.55 : 1,
                }}
              >
                <td className="mono" style={{ fontWeight: 700 }}>
                  {row.rank}
                </td>
                <td>
                  <div className="player-cell-name">
                    {renderSeedBadge(row.rank)}
                    {row.player.name}{' '}
                    {row.rank <= breakSize && !row.player.withdrawn && (
                      <span className="admin-badge" style={{ background: '#fef3c7', color: '#92400e' }}>
                        Top {breakSize}
                      </span>
                    )}
                    {row.player.withdrawn && (
                      <span className="admin-badge" style={{ background: '#fee2e2', color: '#991b1b' }}>
                        Withdrawn
                      </span>
                    )}
                  </div>
                  <div className="player-cell-meta">{row.player.classRoom}</div>
                </td>
                <td className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                  {row.points}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {row.buchholz}
                </td>
                <td className="mono" style={{ textAlign: 'right' }}>
                  {row.progressive}
                </td>
                <td className="mono" style={{ textAlign: 'right', fontSize: 12 }}>
                  {row.wins}-{row.draws}-{row.losses}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderDivisionCheckIn = (div: DivisionState) => {
    const finalizedRounds = div.finalizedCheckInRounds ?? [];
    const prelims = getPrelimRounds(div);
    const koRounds = getKnockoutRounds(div);
    const r1Done = prelims.length > 0 || finalizedRounds.includes(1);
    const isElimCheckIn = r1Done && prelims.length >= div.swissRoundCount;
    const prelimsCompleted = prelims.every(isRoundCompleted);
    const q = checkInSearch.trim().toLowerCase();

    if (isElimCheckIn) {
      const standings = computeStandings(div);
      const elimCheckedCount = standings.filter((r) => r.player.elimCheckedIn === true).length;
      const totalCount = standings.length;
      const elimLocked = Boolean(div.elimCheckInFinalized && koRounds.length > 0);

      const filteredRows = standings.filter((r) => {
        if (!q) return true;
        return (
          r.player.name.toLowerCase().includes(q) ||
          r.player.classRoom.toLowerCase().includes(q) ||
          `#${r.rank}`.includes(q)
        );
      });

      return (
        <div className="panel" key={div.id}>
          <div className="panel-header">
            <div className="panel-title">
              <span className={`zone-dot ${div.id}`} />
              <span>{div.name} — Elimination Check-In</span>
              <span className="admin-badge mono">
                {elimCheckedCount}/{totalCount} checked in
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm"
                disabled={elimLocked || totalCount === 0}
                onClick={() => handleSetAllElimCheckIn(div.id, true)}
              >
                Check In All
              </button>
              <button
                className="btn btn-sm"
                disabled={elimLocked || totalCount === 0}
                onClick={() => handleSetAllElimCheckIn(div.id, false)}
              >
                Clear All
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={elimLocked || !prelimsCompleted || elimCheckedCount < 2}
                title={
                  !prelimsCompleted
                    ? 'Finish all prelim rounds first'
                    : elimLocked
                      ? 'Elimination bracket already generated'
                      : 'Generate elimination bracket from checked-in players'
                }
                onClick={() => handleFinalizeElimCheckInAndDraw(div.id)}
              >
                {elimLocked
                  ? 'Elimination Bracket Generated'
                  : `Finalize Check-In & Generate Bracket (${elimCheckedCount})`}
              </button>
            </div>
          </div>

          <div
            style={{
              padding: '10px 16px',
              background: '#f8fafc',
              borderBottom: '1px solid #e5e7eb',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              fontSize: 12,
              color: '#4b5563',
            }}
          >
            <div>
              <strong>Elimination Seeding:</strong>{' '}
              <span>
                All checked-in players advance into a single-elimination bracket based on standings (Best vs Worst, 2nd Best vs 2nd Worst, etc.).
              </span>
            </div>
            {!prelimsCompleted && (
              <span style={{ color: '#b91c1c', fontWeight: 600 }}>
                Finish all prelim rounds before generating the bracket.
              </span>
            )}
          </div>

          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            <table className="match-table">
              <thead>
                <tr>
                  <th style={{ width: 52 }}>Seed</th>
                  <th>Contestant</th>
                  <th style={{ width: 70 }}>Class</th>
                  <th style={{ width: 56 }}>Pts</th>
                  <th style={{ width: 170, textAlign: 'right' }}>Elimination Check-In</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const isIn = row.player.elimCheckedIn === true;
                  return (
                    <tr
                      key={row.player.id}
                      style={{
                        background: isIn ? '#f0fdf4' : undefined,
                      }}
                    >
                      <td className="mono" style={{ fontWeight: 700 }}>
                        #{row.rank}
                      </td>
                      <td className="player-cell-name">
                        {renderSeedBadge(row.rank)}
                        {row.player.name}
                      </td>
                      <td className="mono">{row.player.classRoom}</td>
                      <td className="mono">{row.points}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className={`btn btn-sm ${isIn ? 'btn-primary' : ''}`}
                          disabled={elimLocked}
                          onClick={() => handleToggleElimCheckIn(div.id, row.player.id)}
                          style={
                            isIn
                              ? { background: '#15803d', borderColor: '#15803d', color: '#ffffff' }
                              : undefined
                          }
                        >
                          {isIn ? '✓ Present' : 'Check In'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    const roster = div.players;

    const checkedInCount = roster.filter((p) => (p.roundCheckIn?.[1] ?? p.checkedIn) !== false).length;
    const totalCount = roster.length;
    const breakSize = computeBreakSize(
      div.players.filter((p) => !p.withdrawn && (p.roundCheckIn?.[1] ?? p.checkedIn) !== false).length
    );
    const pct = totalCount > 0 ? Math.round((breakSize / Math.max(1, totalCount)) * 100) : 0;

    const locked = r1Done;

    const filteredPlayers = roster.filter((p) => {
      if (!q) return true;
      const room = (p.assignedRoom ?? '').toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.classRoom.toLowerCase().includes(q) ||
        room.includes(q)
      );
    });

    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>{div.name} — Round 1 Check-In</span>
            <span className="admin-badge mono">
              {checkedInCount}/{totalCount} checked in
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              disabled={locked || totalCount === 0}
              onClick={() => handleSetAllCheckIn(div.id, true, 1)}
            >
              Check In All
            </button>
            <button
              className="btn btn-sm"
              disabled={locked || totalCount === 0}
              onClick={() => handleSetAllCheckIn(div.id, false, 1)}
            >
              Clear All
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={locked || checkedInCount < 2}
              onClick={() => handleFinalizeCheckInAndDraw(div.id, 1)}
            >
              {r1Done ? '4-Round Draws Generated' : 'Finalize R1 & Generate 4 Draws'}
            </button>
          </div>
        </div>

        <div
          style={{
            padding: '10px 16px',
            background: '#f8fafc',
            borderBottom: '1px solid #e5e7eb',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: 12,
          }}
        >
          <div>
            <strong>Break (~35%, power of 2):</strong>{' '}
            <span className="mono" style={{ fontWeight: 700, color: '#111827' }}>
              {breakSize > 0 ? `Top ${breakSize} (${pct}%)` : 'Need 2+ checked in'}
            </span>
          </div>
          <div style={{ color: '#4b5563' }}>
            <strong>Room Assignment:</strong>{' '}
            <span className="mono">
              {div.id === 'expert'
                ? 'All Experts in Room 1'
                : 'Balanced across Room 1 & Room 2'}
            </span>
          </div>
        </div>

        <div style={{ maxHeight: 420, overflowY: 'auto' }}>
          {filteredPlayers.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: '#6b7280', fontSize: 13 }}>
              No contestants in {div.name} yet. Add players in Players & Setup first.
            </div>
          ) : (
            <table className="match-table">
              <thead>
                <tr>
                  <th style={{ width: 40 }}>#</th>
                  <th>Contestant</th>
                  <th style={{ width: 70 }}>Class</th>
                  <th style={{ width: 150, textAlign: 'right' }}>Round 1 Check-In</th>
                </tr>
              </thead>
              <tbody>
                {filteredPlayers.map((p, idx) => {
                  const isIn = (p.roundCheckIn?.[1] ?? p.checkedIn) !== false;
                  return (
                    <tr
                      key={p.id}
                      style={{
                        background: isIn ? '#f0fdf4' : undefined,
                      }}
                    >
                      <td className="mono">{idx + 1}</td>
                      <td className="player-cell-name">
                        {renderSeedBadge(seedMap.get(p.id) ?? p.seed)}
                        {p.name}
                      </td>
                      <td className="mono">{p.classRoom}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className={`btn btn-sm ${isIn ? 'btn-primary' : ''}`}
                          disabled={locked}
                          onClick={() => handleToggleCheckIn(div.id, p.id, 1)}
                          style={
                            isIn
                              ? { background: '#15803d', borderColor: '#15803d', color: '#ffffff' }
                              : undefined
                          }
                        >
                          {isIn ? '✓ Present' : 'Check In'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  };

  const renderDivisionSetup = (div: DivisionState) => {
    const activeCount = div.players.filter((p) => !p.withdrawn).length;
    const prelimsStarted = div.rounds.length > 0;

    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>{div.name}</span>
            <span className="admin-badge">{activeCount} active</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <select
              className="input"
              disabled={prelimsStarted}
              value={div.format}
              onChange={(e) =>
                updateDivision(div.id, (d) => ({
                  ...d,
                  format: e.target.value as DivisionFormat,
                }))
              }
            >
              <option value="swiss">4-Round Swiss</option>
              <option value="round-robin">Single Round-Robin</option>
            </select>
          </div>
        </div>

        {activeCount > 0 && activeCount < 12 && div.format === 'swiss' && !prelimsStarted && (
          <div
            style={{
              padding: '8px 16px',
              background: '#fffbeb',
              borderBottom: '1px solid #fde68a',
              fontSize: 12,
              color: '#92400e',
            }}
          >
            Fewer than 12 players ({activeCount}). Proposal allows switching this division to Single Round-Robin above.
          </div>
        )}

        <div style={{ padding: 14, borderBottom: '1px solid #e5e7eb', display: 'flex', gap: 8 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Player Name"
            value={newPlayerName[div.id]}
            onChange={(e) => setNewPlayerName((p) => ({ ...p, [div.id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddPlayer(div.id);
            }}
          />
          <input
            className="input"
            style={{ width: 84 }}
            placeholder="Class"
            value={newPlayerClass[div.id]}
            onChange={(e) => setNewPlayerClass((p) => ({ ...p, [div.id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddPlayer(div.id);
            }}
          />
          <button className="btn btn-primary" onClick={() => handleAddPlayer(div.id)}>
            <Plus size={14} /> Add
          </button>
        </div>

        <div style={{ padding: '10px 14px', borderBottom: '1px solid #e5e7eb', background: '#f9fafb' }}>
          <textarea
            className="input"
            rows={2}
            style={{ width: '100%', resize: 'vertical', marginBottom: 6 }}
            placeholder="Bulk add (one per line: Name, Class or Name[Tab]Class e.g. Alice Wang	6-2)"
            value={bulkText[div.id]}
            onChange={(e) => setBulkText((p) => ({ ...p, [div.id]: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                const el = e.currentTarget;
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const nextVal = `${el.value.slice(0, start)}\t${el.value.slice(end)}`;
                setBulkText((p) => ({ ...p, [div.id]: nextVal }));
                requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = start + 1;
                });
              }
            }}
          />
          <button className="btn btn-sm" onClick={() => handleBulkAdd(div.id)}>
            Bulk Add Lines
          </button>
        </div>

        <div style={{ maxHeight: 360, overflowY: 'auto' }}>
          <table className="match-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Name</th>
                <th style={{ width: 70 }}>Class</th>
                <th style={{ width: 120, textAlign: 'right' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {div.players.map((p, idx) => (
                <tr key={p.id} style={{ opacity: p.withdrawn ? 0.55 : 1 }}>
                  <td className="mono">{idx + 1}</td>
                  <td className="player-cell-name">
                    {renderSeedBadge(seedMap.get(p.id) ?? p.seed)}
                    {p.name}
                    {p.withdrawReason && (
                      <span style={{ fontSize: 11, color: '#b91c1c', marginLeft: 6 }}>
                        ({p.withdrawReason})
                      </span>
                    )}
                  </td>
                  <td className="mono">{p.classRoom}</td>
                  <td style={{ textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => handleToggleWithdraw(div.id, p.id)}
                        title={p.withdrawn ? 'Reinstate player' : 'Withdraw player'}
                      >
                        {p.withdrawn ? <UserCheck size={13} /> : <UserX size={13} />}
                      </button>
                      {!prelimsStarted && (
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => handleRemovePlayer(div.id, p.id)}
                          title="Delete player"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="admin-title-group">
          <input
            className="admin-title-input"
            value={state.title}
            onChange={(e) => onUpdateState((p) => ({ ...p, title: e.target.value }))}
            aria-label="Tournament Title"
          />
          <span className="admin-badge">Arbiter Console</span>
          <span
            className="admin-badge"
            style={{ background: '#111827', color: '#ffffff', borderColor: '#111827' }}
          >
            {selectedRoom}
          </span>
          <button className="btn btn-sm" onClick={onSwitchRoom}>
            Switch Room
          </button>
        </div>

        <div className="admin-header-actions" style={{ position: 'relative' }}>
          <button
            className="btn btn-sm"
            onClick={() => setShowProjectorGuide((v) => !v)}
            title="How to display Projector View on a classroom projector"
          >
            {showProjectorGuide ? 'Hide Guide' : '? How to Project'}
          </button>
          <button className="btn btn-primary" onClick={openProjector}>
            Open Projector View <ExternalLink size={14} />
          </button>
          {showProjectorGuide && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                marginTop: 8,
                width: 360,
                maxWidth: '90vw',
                background: '#ffffff',
                border: '1px solid #d1d5db',
                borderRadius: 8,
                padding: '12px 14px',
                boxShadow: '0 10px 25px rgba(0, 0, 0, 0.12)',
                fontSize: 12,
                lineHeight: 1.55,
                color: '#374151',
                zIndex: 50,
              }}
            >
              <div style={{ fontWeight: 700, color: '#111827', marginBottom: 6 }}>
                How to Put on Projector (Mac)
              </div>
              Click &quot;Open Projector View&quot;. It will open another tab. Click and hold on
              that tab, then drag it out into a new page. Then, go to the application System
              Settings on your Mac. Go to Displays. Click on the other display other than the
              Built-in Display. Go to the first line. Use as: Choose &quot;Extended display&quot;.
              Go back to the sole page containing the Projector tab. Drag to the right side of
              your screen in one fast motion, making sure your mouse goes hard against the edge of
              the screen. The page should appear on the projector. Resize it to
              fill the screen, or just click the green button. Bring your mouse to the left side of
              the projector display to bring it back to your own Mac screen.
            </div>
          )}
        </div>
      </header>

      <div className="admin-control-strip">
        <div className="remote-strip">
          <span style={{ fontSize: 12, fontWeight: 600, color: '#6b7280' }}>Projector:</span>
          <div className="remote-pills">
            {PROJECTOR_MODES.map((m) => (
              <button
                key={m.id}
                className={`remote-pill ${state.projectorMode === m.id ? 'active' : ''}`}
                onClick={() => onUpdateState((p) => ({ ...p, projectorMode: m.id }))}
              >
                {m.label}
              </button>
            ))}
          </div>
          <select
            aria-label="Projector Round"
            className="input"
            style={{ fontSize: 12, padding: '4px 8px' }}
            value={String(state.projectorRound ?? 'AUTO')}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateState((p) => ({
                ...p,
                projectorRound: val === 'AUTO' ? 'AUTO' : Number(val),
              }));
            }}
          >
            <option value="AUTO">Auto (Active Round)</option>
            {(() => {
              const roundNums = new Map<number, string>();
              for (const r of state.divisions.expert.rounds) {
                if (!roundNums.has(r.number)) {
                  roundNums.set(
                    r.number,
                    r.stage === 'PRELIM'
                      ? `Round ${r.number}`
                      : `R${r.number}: ${r.elimDay ? `Day ${r.elimDay} ` : ''}${r.name}`
                  );
                }
              }
              for (const r of state.divisions.beginner.rounds) {
                if (!roundNums.has(r.number)) {
                  roundNums.set(
                    r.number,
                    r.stage === 'PRELIM'
                      ? `Round ${r.number}`
                      : `R${r.number}: ${r.elimDay ? `Day ${r.elimDay} ` : ''}${r.name}`
                  );
                }
              }
              if (roundNums.size === 0) {
                [1, 2, 3].forEach((n) => roundNums.set(n, `Round ${n}`));
              }
              return Array.from(roundNums.entries())
                .sort((a, b) => a[0] - b[0])
                .map(([rNum, label]) => (
                  <option key={rNum} value={String(rNum)}>
                    {label}
                  </option>
                ));
            })()}
          </select>

          <select
            aria-label="Projector Time Slot"
            className="input"
            style={{ fontSize: 12, padding: '4px 8px' }}
            value={state.projectorTimeSlot ?? 'ALL'}
            onChange={(e) =>
              onUpdateState((p) => ({
                ...p,
                projectorTimeSlot: e.target.value as 'ALL' | '12:30' | '12:40',
              }))
            }
          >
            <option value="ALL">All Times</option>
            <option value="12:30">12:30 Only</option>
            <option value="12:40">12:40 Only</option>
          </select>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              aria-label="Projector Boards"
              className="input"
              style={{ fontSize: 12, padding: '4px 8px', width: 175 }}
              placeholder="Boards: All (e.g. B1-B12)"
              value={state.projectorBoardFilter ?? ''}
              onChange={(e) =>
                onUpdateState((p) => ({
                  ...p,
                  projectorBoardFilter: e.target.value,
                }))
              }
            />
            {(state.projectorBoardFilter ?? '').trim() !== '' && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onUpdateState((p) => ({ ...p, projectorBoardFilter: '' }))}
                title="Show all boards on projector"
              >
                All
              </button>
            )}
          </div>
        </div>
      </div>

      {state.isDemo && (
        <div className="admin-demo-banner">
          <span>
            Sample G6 tournament loaded for preview. You can test scoring & projector sync or start fresh.
          </span>
          <button
            className="btn btn-sm"
            onClick={() => onUpdateState(() => createEmptyTournament())}
          >
            Start Fresh Empty Tournament
          </button>
        </div>
      )}

      <nav className="admin-nav">
        <div className="admin-tabs">
          <button
            className={`admin-tab ${tab === 'players' ? 'active' : ''}`}
            onClick={() => setTab('players')}
          >
            Players & Setup
          </button>
          <button
            className={`admin-tab ${tab === 'checkin' ? 'active' : ''}`}
            onClick={() => setTab('checkin')}
          >
            Check-In
          </button>
          <button
            className={`admin-tab ${tab === 'pairings' ? 'active' : ''}`}
            onClick={() => setTab('pairings')}
          >
            Pairings & Results
          </button>
          <button
            className={`admin-tab ${tab === 'standings' ? 'active' : ''}`}
            onClick={() => setTab('standings')}
          >
            Standings & Tiebreaks
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0' }}>
          <span style={{ fontSize: 12, color: '#6b7280' }}>Ticker:</span>
          <input
            className="input"
            style={{ width: 280, fontSize: 12 }}
            value={state.tickerMessage}
            onChange={(e) => onUpdateState((p) => ({ ...p, tickerMessage: e.target.value }))}
          />
        </div>
      </nav>

      <main className="admin-main">
        {tab === 'checkin' && (
          <>
            <div className="admin-toolbar">
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                {!isLateCheckIn &&
                  getPrelimRounds(state.divisions.expert).length === 0 &&
                  getPrelimRounds(state.divisions.beginner).length === 0 && (
                    <button className="btn btn-sm btn-primary" onClick={handleFinalizeBothRound1}>
                      Finalize Both & Generate All 4 Draws
                    </button>
                  )}
                <span style={{ fontSize: 12, color: '#4b5563' }}>
                  {isLateCheckIn
                    ? 'Late Check-In is a separate tournament group. Finalizing generates all 4 random draws (2W/2B).'
                    : prelimsAllDone
                      ? 'Room 1 (McKinley): Beginner Check-In • Room 2 (Michelle): Expert Check-In'
                      : 'R1 absentees are permanently removed. Finalizing generates all 4 random draws (2W/2B) & balances Room 1 / Room 2.'}
                </span>
              </div>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 9, color: '#9ca3af' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, paddingRight: checkInSearch ? 28 : 10, width: 270 }}
                  placeholder="Search contestant, class, or room..."
                  value={checkInSearch}
                  onChange={(e) => setCheckInSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setCheckInSearch('');
                  }}
                />
                {checkInSearch && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setCheckInSearch('')}
                    style={{
                      position: 'absolute',
                      right: 6,
                      border: 'none',
                      background: 'transparent',
                      color: '#6b7280',
                      cursor: 'pointer',
                      fontSize: 14,
                      lineHeight: 1,
                      padding: '2px 4px',
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {isLateCheckIn ? (
              <div>{renderDivisionCheckIn(state.divisions.lateCheckIn)}</div>
            ) : prelimsAllDone && selectedRoom === 'Room 1' ? (
              <div>{renderDivisionCheckIn(state.divisions.beginner)}</div>
            ) : prelimsAllDone && selectedRoom === 'Room 2' ? (
              <div>{renderDivisionCheckIn(state.divisions.expert)}</div>
            ) : (
              <div className="admin-grid-2">
                {renderDivisionCheckIn(state.divisions.expert)}
                {renderDivisionCheckIn(state.divisions.beginner)}
              </div>
            )}
          </>
        )}

        {tab === 'pairings' && (
          <>
            <div className="admin-toolbar">
              {!isLateCheckIn ? (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div className="remote-pills">
                    <button
                      className={`remote-pill ${divFilter === 'both' ? 'active' : ''}`}
                      onClick={() => setDivFilter('both')}
                    >
                      Both Divisions
                    </button>
                    <button
                      className={`remote-pill ${divFilter === 'expert' ? 'active' : ''}`}
                      onClick={() => setDivFilter('expert')}
                    >
                      Expert (Zone A)
                    </button>
                    <button
                      className={`remote-pill ${divFilter === 'beginner' ? 'active' : ''}`}
                      onClick={() => setDivFilter('beginner')}
                    >
                      Beginner (Zone B)
                    </button>
                  </div>

                  <div className="remote-pills">
                    <button
                      className={`remote-pill ${roomFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setRoomFilter('all')}
                    >
                      All Rooms
                    </button>
                    {['Room 1', 'Room 2'].map((rm) => (
                      <button
                        key={rm}
                        className={`remote-pill ${roomFilter === rm ? 'active' : ''}`}
                        onClick={() => setRoomFilter(rm)}
                      >
                        {rm}
                      </button>
                    ))}
                  </div>

                  {(prelimsAllDone || anyKoRounds) && (
                    <div className="remote-pills">
                      <button
                        className={`remote-pill ${viewMode === 'PRELIMS' ? 'active' : ''}`}
                        onClick={() => setViewMode('PRELIMS')}
                      >
                        Prelims (R1–R3)
                      </button>
                      {Array.from({ length: state.currentElimDay ?? 1 }, (_, i) => i + 1).map((d) => (
                        <button
                          key={d}
                          className={`remote-pill ${viewMode === d ? 'active' : ''}`}
                          onClick={() => setViewMode(d)}
                        >
                          Day {d}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <span style={{ fontSize: 12, color: '#4b5563', fontWeight: 600 }}>
                  Late Check-In — Separate Tournament
                </span>
              )}

              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 9, color: '#9ca3af' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, width: 250 }}
                  placeholder="Filter board or player..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {isLateCheckIn ? (
              <div>{renderDivisionPairings(state.divisions.lateCheckIn)}</div>
            ) : viewMode !== 'PRELIMS' ? (
              renderEliminationDayView(viewMode)
            ) : (
              <div className={divFilter === 'both' ? 'admin-grid-2' : ''}>
                {(divFilter === 'both' || divFilter === 'expert') &&
                  renderDivisionPairings(state.divisions.expert)}
                {(divFilter === 'both' || divFilter === 'beginner') &&
                  renderDivisionPairings(state.divisions.beginner)}
              </div>
            )}
          </>
        )}

        {tab === 'standings' && (
          isLateCheckIn ? (
            <div>{renderDivisionStandings(state.divisions.lateCheckIn)}</div>
          ) : (
            <div className="admin-grid-2">
              {renderDivisionStandings(state.divisions.expert)}
              {renderDivisionStandings(state.divisions.beginner)}
            </div>
          )
        )}

        {tab === 'players' && (
          <>
            <div className="admin-toolbar">
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-sm btn-danger"
                  onClick={handleResetCheckInAndDraws}
                  title="Clear check-in, pairings, and results while keeping all players & setup"
                >
                  Reset Check-In & Draws (Keep Players)
                </button>
                {!isLateCheckIn && (
                  <button
                    className="btn btn-sm"
                    onClick={handleResetEliminationOnly}
                    title="Clear Elimination check-ins and brackets while keeping Prelim Rounds 1–3"
                  >
                    Reset Elimination (Keep Prelims)
                  </button>
                )}
                {!isLateCheckIn && (
                  <>
                    <button
                      className="btn btn-sm"
                      onClick={() => onUpdateState(() => createEmptyTournament())}
                    >
                      Empty Tournament
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => onUpdateState(() => createDemoPrelimTournament())}
                    >
                      Demo: Prelims
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => onUpdateState(() => createDemoKnockoutTournament())}
                    >
                      Demo: Knockouts
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => onUpdateState(() => createDemoPodiumTournament())}
                    >
                      Demo: Podium
                    </button>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-sm" onClick={handleExportJson}>
                  <Download size={13} /> Export JSON
                </button>
                <button className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={13} /> Import JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  style={{ display: 'none' }}
                  onChange={handleImportJson}
                />
              </div>
            </div>

            {isLateCheckIn ? (
              <div>{renderDivisionSetup(state.divisions.lateCheckIn)}</div>
            ) : (
              <div className="admin-grid-2">
                {renderDivisionSetup(state.divisions.expert)}
                {renderDivisionSetup(state.divisions.beginner)}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
