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
  Round,
  TournamentState,
} from '../../types/tournament';
import {
  applyMatchResultWithRules,
  computeBreakSize,
  computeStandings,
  finalizeCheckIn,
  finalizeDay2CheckIn,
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

export function AdminConsole({ state, onUpdateState }: AdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>(() =>
    state.divisions.expert.rounds.length === 0 && state.divisions.beginner.rounds.length === 0
      ? 'checkin'
      : 'pairings'
  );
  const [divFilter, setDivFilter] = useState<'both' | DivisionId>('both');
  const [roomFilter, setRoomFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [checkInSearch, setCheckInSearch] = useState('');
  const [checkInDay, setCheckInDay] = useState<1 | 2>(1);
  const [selectedRoundIdx, setSelectedRoundIdx] = useState<Record<DivisionId, number | null>>({
    expert: null,
    beginner: null,
  });

  // Player add state
  const [newPlayerName, setNewPlayerName] = useState<Record<DivisionId, string>>({
    expert: '',
    beginner: '',
  });
  const [newPlayerClass, setNewPlayerClass] = useState<Record<DivisionId, string>>({
    expert: '6-1',
    beginner: '6-1',
  });
  const [bulkText, setBulkText] = useState<Record<DivisionId, string>>({
    expert: '',
    beginner: '',
  });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const expertStandings = useMemo(() => computeStandings(state.divisions.expert), [state.divisions.expert]);
  const beginnerStandings = useMemo(
    () => computeStandings(state.divisions.beginner),
    [state.divisions.beginner]
  );

  const standingsMap = useMemo(() => {
    const map = new Map<string, number>();
    expertStandings.forEach((s) => map.set(s.player.id, s.points));
    beginnerStandings.forEach((s) => map.set(s.player.id, s.points));
    return map;
  }, [expertStandings, beginnerStandings]);

  const openProjector = () => {
    window.open('/?view=projector', 'g6_chess_projector', 'noopener');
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
        if (m.result === 'PENDING' && m.blackId) {
          next = applyMatchResultWithRules(next, roundId, m.id, 'DRAW');
        }
      }
      return next;
    });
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

  const handleToggleCheckIn = (divId: DivisionId, playerId: string, day: 1 | 2) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) => {
        if (p.id !== playerId) return p;
        if (day === 1) {
          return { ...p, checkedIn: !(p.checkedIn !== false) };
        }
        return { ...p, checkedInDay2: !(p.checkedInDay2 !== false) };
      }),
    }));
  };

  const handleSetAllCheckIn = (divId: DivisionId, checkedIn: boolean, day: 1 | 2) => {
    updateDivision(divId, (div) => ({
      ...div,
      players: div.players.map((p) => {
        if (day === 1) return { ...p, checkedIn };
        // Only players present on Day 1 can check in on Day 2
        if (p.checkedIn === false) return p;
        return { ...p, checkedInDay2: checkedIn };
      }),
    }));
  };

  const handleFinalizeCheckInAndDraw = (divId: DivisionId, day: 1 | 2) => {
    updateDivision(divId, (div) => {
      if (day === 1) {
        const finalized = finalizeCheckIn(div);
        if (finalized.rounds.length === 0) {
          const r1 = generateNextPrelimRound(finalized);
          if (r1) return { ...finalized, rounds: [r1] };
        }
        return finalized;
      }
      const finalizedDay2 = finalizeDay2CheckIn(div);
      if (getPrelimRounds(finalizedDay2).length === 2) {
        const r3 = generateNextPrelimRound(finalizedDay2);
        if (r3) return { ...finalizedDay2, rounds: [...finalizedDay2.rounds, r3] };
      }
      return finalizedDay2;
    });
    setSelectedRoundIdx((prev) => ({ ...prev, [divId]: null }));
    setTab('pairings');
  };

  const handleDeleteLatestRound = (divId: DivisionId) => {
    updateDivision(divId, (div) => {
      if (div.rounds.length === 0) return div;
      return {
        ...div,
        rounds: div.rounds.slice(0, -1),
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

  const renderDivisionPairings = (div: DivisionState) => {
    const playerMap = new Map(div.players.map((p) => [p.id, p]));
    const rounds = div.rounds;
    const activeIdx =
      selectedRoundIdx[div.id] !== null && selectedRoundIdx[div.id]! < rounds.length
        ? selectedRoundIdx[div.id]!
        : rounds.length - 1;
    const currentRound = activeIdx >= 0 ? rounds[activeIdx] : undefined;

    const prelims = getPrelimRounds(div);
    const koRounds = getKnockoutRounds(div);
    const hasFinal = rounds.some((r) => r.stage === 'FINAL');
    const latestRound = rounds[rounds.length - 1];
    const latestDone = rounds.length === 0 || isRoundCompleted(latestRound);
    const breakSize = getTargetBreakSize(div);

    const needsDay2CheckIn = prelims.length === 2 && !div.checkInDay2Finalized;

    let nextButtonLabel = 'Pair Round 1';
    if (rounds.length > 0) {
      if (needsDay2CheckIn) {
        nextButtonLabel = 'Day 2 Check-In (Before R3) →';
      } else if (prelims.length < div.swissRoundCount && koRounds.length === 0) {
        nextButtonLabel = `Generate Round ${prelims.length + 1}`;
      } else if (koRounds.length === 0) {
        const stageLabel =
          breakSize <= 2 ? 'Final' : breakSize === 4 ? 'Semifinals' : breakSize === 8 ? 'Quarterfinals' : `Top ${breakSize}`;
        nextButtonLabel = `Advance Top ${breakSize} to ${stageLabel}`;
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
      if (roomFilter !== 'all' && m.roomName !== roomFilter) return false;
      if (!q) return true;
      const wName = playerMap.get(m.whiteId)?.name.toLowerCase() ?? '';
      const bName = m.blackId ? playerMap.get(m.blackId)?.name.toLowerCase() ?? '' : 'bye';
      const rName = (m.roomName ?? '').toLowerCase();
      return m.boardLabel.toLowerCase().includes(q) || wName.includes(q) || bName.includes(q) || rName.includes(q);
    });

    const completedCount = currentRound
      ? currentRound.matches.filter(isMatchCompleted).length
      : 0;

    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>{div.name}</span>
            <span className="admin-badge">{div.zoneLabel}</span>
            {currentRound && (
              <span className="admin-badge mono">
                {completedCount}/{currentRound.matches.length} done
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {currentRound && currentRound.stage === 'PRELIM' && completedCount < currentRound.matches.length && (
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
                disabled={div.players.filter(isPlayerActive).length < 2 || (rounds.length > 0 && !latestDone)}
                onClick={() => {
                  if (needsDay2CheckIn) {
                    setCheckInDay(2);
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
              gap: 6,
              flexWrap: 'wrap',
              background: '#f9fafb',
            }}
          >
            {rounds.map((r, idx) => (
              <button
                key={r.id}
                className={`remote-pill ${idx === activeIdx ? 'active' : ''}`}
                style={{
                  border: idx === activeIdx ? '1px solid #d1d5db' : '1px solid transparent',
                }}
                onClick={() => setSelectedRoundIdx((prev) => ({ ...prev, [div.id]: idx }))}
              >
                {r.name}
              </button>
            ))}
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
                      </div>
                      {m.knockoutSlot && (
                        <div style={{ fontSize: 10, color: '#4f46e5' }}>{m.knockoutSlot}</div>
                      )}
                    </td>
                    <td>
                      <div className="player-cell-name">
                        {white?.name ?? 'TBD'}
                        {m.whiteSeed ? ` (#${m.whiteSeed})` : ''}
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
                            {black.name}
                            {m.blackSeed ? ` (#${m.blackSeed})` : ''}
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

  const renderDivisionStandings = (div: DivisionState) => {
    const rows = div.id === 'expert' ? expertStandings : beginnerStandings;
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
              <th style={{ width: 44 }}>#</th>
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
    const prelimCount = getPrelimRounds(div).length;
    const isDay2 = checkInDay === 2;
    const day1Count = div.players.filter((p) => p.checkedIn !== false).length;
    const bothDaysCount = div.players.filter(
      (p) => p.checkedIn !== false && p.checkedInDay2 !== false && !p.withdrawn
    ).length;
    const activeCheckInCount = isDay2 ? bothDaysCount : day1Count;
    const totalCount = div.players.length;
    const breakSize = computeBreakSize(activeCheckInCount);
    const pct = activeCheckInCount > 0 ? Math.round((breakSize / activeCheckInCount) * 100) : 0;
    const totalBoards = Math.ceil(activeCheckInCount / 2);
    const rooms = div.rooms?.length ? div.rooms : div.id === 'expert' ? ['Room 1'] : ['Room 2', 'Room 3'];
    const room1Boards = rooms.length === 1 ? totalBoards : Math.ceil(totalBoards / 2);
    const room2Boards = totalBoards - room1Boards;
    const locked = isDay2 ? prelimCount >= 3 || prelimCount < 2 : prelimCount > 0;

    const q = checkInSearch.trim().toLowerCase();
    const filteredPlayers = div.players.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.classRoom.toLowerCase().includes(q)
    );

    return (
      <div className="panel" key={div.id}>
        <div className="panel-header">
          <div className="panel-title">
            <span className={`zone-dot ${div.id}`} />
            <span>
              {div.name} — {isDay2 ? 'Day 2 Check-In (Before R3)' : 'Day 1 Check-In (Before R1)'}
            </span>
            <span className="admin-badge mono">
              {isDay2 ? `${bothDaysCount}/${day1Count} both days` : `${day1Count}/${totalCount} checked in`}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              disabled={locked || totalCount === 0}
              onClick={() => handleSetAllCheckIn(div.id, true, checkInDay)}
            >
              Check In All
            </button>
            <button
              className="btn btn-sm"
              disabled={locked || totalCount === 0}
              onClick={() => handleSetAllCheckIn(div.id, false, checkInDay)}
            >
              Clear All
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={locked || activeCheckInCount < 2}
              onClick={() => handleFinalizeCheckInAndDraw(div.id, checkInDay)}
            >
              {isDay2
                ? prelimCount < 2
                  ? 'Finish R1–R2 First'
                  : prelimCount >= 3
                    ? 'R3 Draw Generated'
                    : 'Finalize Day 2 & Generate R3'
                : prelimCount > 0
                  ? 'R1 Draw Generated'
                  : 'Finalize & Generate R1 Draw'}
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
            <strong>
              {isDay2 ? 'Break (Both Days, ~35% power of 2):' : 'Break (~35%, power of 2):'}
            </strong>{' '}
            <span className="mono" style={{ fontWeight: 700, color: '#111827' }}>
              {breakSize > 0
                ? `Top ${breakSize} (${pct}% of ${activeCheckInCount})`
                : 'Need 2+ checked in'}
            </span>
          </div>
          <div style={{ color: '#4b5563' }}>
            <strong>{rooms.length === 1 ? 'Room:' : '2-Room Split:'}</strong>{' '}
            <span className="mono">
              {rooms.length === 1
                ? `${rooms[0]} (${totalBoards} bds)`
                : `${rooms[0]} (${room1Boards} bds) • ${rooms[1]} (${room2Boards} bds)`}
            </span>
          </div>
        </div>

        <div
          style={{
            padding: '8px 16px',
            borderBottom: '1px solid #e5e7eb',
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            background: '#ffffff',
          }}
        >
          <span style={{ fontSize: 12, color: '#6b7280', fontWeight: 600 }}>
            {rooms.length === 1 ? 'Room:' : 'Rooms:'}
          </span>
          {rooms.map((rName, rIdx) => (
            <input
              key={rIdx}
              className="input"
              style={{ flex: 1, fontSize: 12 }}
              value={rName}
              disabled={locked}
              onChange={(e) =>
                updateDivision(div.id, (d) => {
                  const nextRooms = [...(d.rooms?.length ? d.rooms : rooms)];
                  nextRooms[rIdx] = e.target.value;
                  return { ...d, rooms: nextRooms };
                })
              }
              placeholder={`Room ${rIdx + 1} Name`}
            />
          ))}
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
                  <th style={{ width: 150, textAlign: 'right' }}>
                    {isDay2 ? 'Day 2 Check-In' : 'Day 1 Check-In'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredPlayers.map((p, idx) => {
                  const absentDay1 = isDay2 && p.checkedIn === false;
                  const isIn = isDay2 ? !absentDay1 && p.checkedInDay2 !== false : p.checkedIn !== false;
                  return (
                    <tr
                      key={p.id}
                      style={{
                        background: isIn ? '#f0fdf4' : undefined,
                        opacity: absentDay1 ? 0.45 : 1,
                      }}
                    >
                      <td className="mono">{idx + 1}</td>
                      <td className="player-cell-name">
                        {p.name}
                        {absentDay1 && (
                          <span style={{ fontSize: 11, color: '#b91c1c', marginLeft: 6 }}>
                            (Absent Day 1)
                          </span>
                        )}
                      </td>
                      <td className="mono">{p.classRoom}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className={`btn btn-sm ${isIn ? 'btn-primary' : ''}`}
                          disabled={locked || absentDay1}
                          onClick={() => handleToggleCheckIn(div.id, p.id, checkInDay)}
                          style={
                            isIn
                              ? { background: '#15803d', borderColor: '#15803d', color: '#ffffff' }
                              : undefined
                          }
                        >
                          {absentDay1 ? 'Ineligible' : isIn ? '✓ Present' : 'Check In'}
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
        </div>

        <div className="admin-header-actions">
          <button className="btn btn-primary" onClick={openProjector}>
            Open Projector View <ExternalLink size={14} />
          </button>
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
                <div className="remote-pills">
                  <button
                    className={`remote-pill ${checkInDay === 1 ? 'active' : ''}`}
                    onClick={() => setCheckInDay(1)}
                  >
                    Day 1 Check-In (Before R1)
                  </button>
                  <button
                    className={`remote-pill ${checkInDay === 2 ? 'active' : ''}`}
                    onClick={() => setCheckInDay(2)}
                  >
                    Day 2 Check-In (Before R3)
                  </button>
                </div>
                <span style={{ fontSize: 12, color: '#4b5563' }}>
                  {checkInDay === 1
                    ? 'Day 1 check-in generates Round 1 & 2 across 2 rooms.'
                    : 'Only players present on BOTH Day 1 & Day 2 can break (~35% power of 2).'}
                </span>
              </div>
              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 9, color: '#9ca3af' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, width: 240 }}
                  placeholder="Filter contestant or class..."
                  value={checkInSearch}
                  onChange={(e) => setCheckInSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="admin-grid-2">
              {renderDivisionCheckIn(state.divisions.expert)}
              {renderDivisionCheckIn(state.divisions.beginner)}
            </div>
          </>
        )}

        {tab === 'pairings' && (
          <>
            <div className="admin-toolbar">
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
                  {[
                    ...(state.divisions.expert.rooms ?? ['Room 1']),
                    ...(state.divisions.beginner.rooms ?? ['Room 2', 'Room 3']),
                  ].map((rm) => (
                    <button
                      key={rm}
                      className={`remote-pill ${roomFilter === rm ? 'active' : ''}`}
                      onClick={() => setRoomFilter(rm)}
                    >
                      {rm}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  style={{ position: 'absolute', left: 10, top: 9, color: '#9ca3af' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, width: 250 }}
                  placeholder="Filter board (A1) or player..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            <div className={divFilter === 'both' ? 'admin-grid-2' : ''}>
              {(divFilter === 'both' || divFilter === 'expert') &&
                renderDivisionPairings(state.divisions.expert)}
              {(divFilter === 'both' || divFilter === 'beginner') &&
                renderDivisionPairings(state.divisions.beginner)}
            </div>
          </>
        )}

        {tab === 'standings' && (
          <div className="admin-grid-2">
            {renderDivisionStandings(state.divisions.expert)}
            {renderDivisionStandings(state.divisions.beginner)}
          </div>
        )}

        {tab === 'players' && (
          <>
            <div className="admin-toolbar">
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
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

            <div className="admin-grid-2">
              {renderDivisionSetup(state.divisions.expert)}
              {renderDivisionSetup(state.divisions.beginner)}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
