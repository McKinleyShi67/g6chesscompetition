import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type {
  DivisionState,
  Match,
  MatchResult,
  Player,
  ProjectorMode,
  RoomSelection,
  TournamentState,
} from '../../types/tournament';
import {
  computePodium,
  computeStandings,
  getTargetBreakSize,
  isMatchCompleted,
  isPresentBothDays,
  matchesBoardFilter,
  resolveMatchWinnerLoser,
} from '../../lib/engine';

interface ProjectorViewProps {
  state: TournamentState;
  onUpdateState: (updater: (prev: TournamentState) => TournamentState) => void;
}

const FILES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

function formatMatchScoreBadge(result: MatchResult, isKnockout: boolean): string {
  switch (result) {
    case 'W_WIN':
      return '2 — 0';
    case 'B_WIN':
      return '0 — 2';
    case 'DRAW':
      return '1 — 1';
    case 'W_TB':
      return 'TB 1–0';
    case 'B_TB':
      return 'TB 0–1';
    case 'BLITZ_LIVE':
      return '⚡ 3M BLITZ';
    case 'W_FORFEIT_WIN':
      return 'WFF 2–0';
    case 'B_FORFEIT_WIN':
      return 'BFF 0–2';
    case 'DOUBLE_FORFEIT':
      return '0 — 0';
    case 'BYE':
      return 'BYE +2';
    case 'PENDING':
    default:
      return isKnockout ? 'LIVE' : 'VS';
  }
}

type ProjectorRoom = RoomSelection;

function getInitialProjectorRoom(): ProjectorRoom {
  const param = new URLSearchParams(window.location.search).get('room');
  if (param === 'Room 1' || param === 'Room 2' || param === 'Late Check-In') return param;
  return 'All Rooms';
}

function AutoScrollBox({
  className,
  style,
  children,
}: {
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pauseUntilRef = useRef<number>(Date.now() + 2500);

  useEffect(() => {
    let raf = 0;
    let lastTs = performance.now();
    let accum = 0;

    const tick = (ts: number) => {
      const dt = Math.min(100, ts - lastTs);
      lastTs = ts;

      const el = ref.current;
      if (el && el.scrollHeight > el.clientHeight + 2 && Date.now() >= pauseUntilRef.current) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (el.scrollTop >= maxScroll - 1) {
          pauseUntilRef.current = Date.now() + 2500;
          el.scrollTop = 0;
          accum = 0;
        } else {
          accum += (dt / 1000) * 42;
          if (accum >= 1) {
            const step = Math.floor(accum);
            accum -= step;
            el.scrollTop = Math.min(maxScroll, el.scrollTop + step);
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const pauseForManual = () => {
    pauseUntilRef.current = Date.now() + 4000;
  };

  return (
    <div
      ref={ref}
      className={className}
      style={style}
      onWheel={pauseForManual}
      onTouchStart={pauseForManual}
      onMouseEnter={pauseForManual}
    >
      {children}
    </div>
  );
}

export function ProjectorView({ state, onUpdateState }: ProjectorViewProps) {
  const [projectorRoom, setProjectorRoom] = useState<ProjectorRoom>(() => getInitialProjectorRoom());
  const [cycleStage, setCycleStage] = useState<'PRIMARY' | 'STANDINGS'>('PRIMARY');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const seedMap = useMemo(() => {
    const map = new Map<string, number>();
    computeStandings(state.divisions.expert).forEach((s) => map.set(s.player.id, s.rank));
    computeStandings(state.divisions.beginner).forEach((s) => map.set(s.player.id, s.rank));
    computeStandings(state.divisions.lateCheckIn).forEach((s) => map.set(s.player.id, s.rank));
    return map;
  }, [state.divisions]);

  const renderProjSeed = (seed: number | undefined) =>
    seed ? (
      <span
        className="mono"
        style={{
          display: 'inline-block',
          fontSize: 11,
          fontWeight: 700,
          color: '#fde047',
          background: 'rgba(253, 224, 71, 0.14)',
          border: '1px solid rgba(253, 224, 71, 0.35)',
          padding: '0px 5px',
          borderRadius: 4,
          marginRight: 6,
          verticalAlign: 'middle',
        }}
      >
        #{seed}
      </span>
    ) : null;

  // Refresh clock for recent-result shimmer expiration
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-cycle mode rotation every 12 seconds
  useEffect(() => {
    if (state.projectorMode !== 'AUTO_CYCLE') return;
    const id = window.setInterval(
      () => setCycleStage((s) => (s === 'PRIMARY' ? 'STANDINGS' : 'PRIMARY')),
      12000
    );
    return () => window.clearInterval(id);
  }, [state.projectorMode]);

  // Keyboard shortcut F for Fullscreen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'f') {
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen();
        } else {
          void document.exitFullscreen();
        }
      }
    };
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  const effectiveMode: ProjectorMode = useMemo(() => {
    if (state.projectorMode !== 'AUTO_CYCLE') return state.projectorMode;
    if (cycleStage === 'STANDINGS') return 'STANDINGS';
    const hasKo =
      state.divisions.expert.rounds.some((r) => r.stage !== 'PRELIM') ||
      state.divisions.beginner.rounds.some((r) => r.stage !== 'PRELIM');
    return hasKo ? 'BRACKET' : 'LIVE_SPLIT';
  }, [state.projectorMode, cycleStage, state.divisions]);

  // Subtle geometric gold stardust on Podium view
  useEffect(() => {
    if (effectiveMode !== 'PODIUM') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);

    const particles = Array.from({ length: 48 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      size: 1.5 + Math.random() * 3,
      speedY: 0.25 + Math.random() * 0.55,
      alpha: 0.2 + Math.random() * 0.6,
    }));

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        p.y -= p.speedY;
        if (p.y < -10) {
          p.y = canvas.height + 10;
          p.x = Math.random() * canvas.width;
        }
        ctx.fillStyle = `rgba(234, 179, 8, ${p.alpha})`;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [effectiveMode]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen();
    } else {
      void document.exitFullscreen();
    }
  };

  const getActiveRoundMatches = (div: DivisionState) => {
    const selectedRound = state.projectorRound ?? 'AUTO';
    const timeSlotFilter = state.projectorTimeSlot ?? 'ALL';
    const boardFilter = state.projectorBoardFilter ?? '';

    const roomMatches = (r: (typeof div.rounds)[number]) =>
      (projectorRoom === 'All Rooms'
        ? r.matches
        : r.matches.filter((m) => (m.roomName || 'Room 1') === projectorRoom)
      ).filter(
        (m) =>
          m.blackId !== null &&
          (timeSlotFilter === 'ALL' || m.timeSlot === timeSlotFilter) &&
          matchesBoardFilter(m.boardLabel, m.boardNumber, boardFilter)
      );

    const activeRound =
      selectedRound === 'AUTO'
        ? div.rounds.find((r) => {
            const rm = roomMatches(r);
            return rm.length > 0 && !rm.every(isMatchCompleted);
          }) ??
          [...div.rounds].reverse().find((r) => roomMatches(r).length > 0) ??
          div.rounds[div.rounds.length - 1]
        : div.rounds.find((r) => r.number === selectedRound) ?? div.rounds[div.rounds.length - 1];
    const matches = activeRound ? roomMatches(activeRound) : [];
    return { activeRound, matches };
  };

  const renderZonePairings = (div: DivisionState) => {
    const playerMap = new Map(
      [...state.divisions.expert.players, ...state.divisions.beginner.players, ...div.players].map(
        (p) => [p.id, p]
      )
    );
    const { activeRound, matches } = getActiveRoundMatches(div);
    const doneCount = matches.filter(isMatchCompleted).length;

    return (
      <section className={`proj-zone-panel ${div.id}`} key={div.id}>
        <div className="proj-zone-header">
          <div>
            <div className={`proj-zone-title ${div.id}`}>
              {div.name} • {div.zoneLabel}
            </div>
          </div>
          <div className="proj-zone-meta mono">
            {activeRound ? `${activeRound.name} • ${doneCount}/${matches.length}` : 'Awaiting Pairings'}
          </div>
        </div>

        <AutoScrollBox className="proj-board-list">
          {matches.length === 0 ? (
            <div style={{ margin: 'auto', color: '#64748b', fontSize: 16, letterSpacing: '0.06em' }}>
              PAIRINGS WILL APPEAR HERE SHORTLY
            </div>
          ) : (
            matches.map((m: Match) => {
              const white = playerMap.get(m.whiteId);
              const black = m.blackId ? playerMap.get(m.blackId) : null;
              const isRecent = Boolean(m.lastResultAt && nowMs - m.lastResultAt < 6500);
              const isBlitz = m.result === 'BLITZ_LIVE';
              const isDone = isMatchCompleted(m);

              return (
                <div
                  key={m.id}
                  className={`proj-match-card ${isRecent ? 'recent' : ''} ${isBlitz ? 'blitz' : ''}`}
                >
                  <div className="proj-board-num mono">
                    <div>{m.boardLabel}</div>
                    <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 500, marginTop: 1 }}>
                      {m.roomName || div.rooms?.[m.roomIndex ?? 0] || `Rm ${(m.roomIndex ?? 0) + 1}`}
                      {m.timeSlot ? ` • ${m.timeSlot}` : ''}
                      {m.groupLabel ? ` • ${m.groupLabel}` : ''}
                    </div>
                  </div>

                  <div className="proj-player-side">
                    <span className="piece-square white" />
                    <div style={{ minWidth: 0 }}>
                      <div className="proj-player-name">
                        {renderProjSeed(m.whiteSeed ?? (white ? seedMap.get(white.id) ?? white.seed : undefined))}
                        {white?.name ?? 'TBD'}
                      </div>
                      <div className="proj-player-class">{white?.classRoom}</div>
                    </div>
                  </div>

                  <div className={`proj-score-pill mono ${isBlitz ? 'blitz' : isDone ? 'done' : ''}`}>
                    {formatMatchScoreBadge(m.result, m.stage !== 'PRELIM')}
                  </div>

                  <div className="proj-player-side black">
                    {black ? (
                      <>
                        <div style={{ minWidth: 0 }}>
                          <div className="proj-player-name">
                            {renderProjSeed(m.blackSeed ?? seedMap.get(black.id) ?? black.seed)}
                            {black.name}
                          </div>
                          <div className="proj-player-class">{black.classRoom}</div>
                        </div>
                        <span className="piece-square black" />
                      </>
                    ) : (
                      <div className="proj-player-class" style={{ fontStyle: 'italic' }}>
                        BYE (+2 PTS)
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </AutoScrollBox>
      </section>
    );
  };

  const renderZoneStandings = (div: DivisionState) => {
    const breakSize = getTargetBreakSize(div) || 4;
    const rows = computeStandings(div)
      .filter((r) => (div.checkInDay2Finalized ? isPresentBothDays(r.player) : !r.player.withdrawn))
      .slice(0, Math.max(12, breakSize + 4));
    return (
      <section className={`proj-zone-panel ${div.id}`} key={div.id}>
        <div className="proj-zone-header">
          <div className={`proj-zone-title ${div.id}`}>
            {div.name} • Standings
          </div>
          <div className="proj-zone-meta mono">
            All {div.players.length} Advance to Knockouts
          </div>
        </div>
        <AutoScrollBox className="proj-scroll-body" style={{ padding: '6px 12px' }}>
          <table className="proj-standings-table">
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
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => (
                <Fragment key={r.player.id}>
                  <tr
                    className={`proj-standings-row ${r.rank <= breakSize ? 'top4' : ''}`}
                  >
                    <td className="mono" style={{ fontWeight: 700, color: r.rank <= breakSize ? '#fde047' : '#94a3b8' }}>
                      {r.rank}
                    </td>
                    <td>
                      {renderProjSeed(r.rank)}
                      <span style={{ fontWeight: 700, color: '#f8fafc' }}>{r.player.name}</span>{' '}
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>{r.player.classRoom}</span>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: '#fde047' }}>
                      {r.points}
                    </td>
                    <td className="mono" style={{ textAlign: 'right', color: '#cbd5e1' }}>
                      {r.buchholz}
                    </td>
                    <td className="mono" style={{ textAlign: 'right', color: '#94a3b8' }}>
                      {r.progressive}
                    </td>
                  </tr>
                  {idx === breakSize - 1 && rows.length > breakSize && (
                    <tr className="proj-cutoff-row">
                      <td colSpan={5}>▲ Top {breakSize} Advance to Knockouts ▲</td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </AutoScrollBox>
      </section>
    );
  };

  const renderBracketCard = (
    label: string,
    match: Match | undefined,
    playerMap: Map<string, Player>,
    isFinalCard = false
  ) => {
    const white = match ? playerMap.get(match.whiteId) : undefined;
    const black = match?.blackId ? playerMap.get(match.blackId) : undefined;
    const { winnerId } = match ? resolveMatchWinnerLoser(match) : { winnerId: null };
    const wSeed = match?.whiteSeed ?? (white ? seedMap.get(white.id) ?? white.seed : undefined);
    const bSeed = match?.blackSeed ?? (black ? seedMap.get(black.id) ?? black.seed : undefined);

    return (
      <div className={`bracket-card ${isFinalCard ? 'final' : ''}`}>
        <div className="bracket-slot-label">
          <span>{label}</span>
          <span className="mono">{match ? formatMatchScoreBadge(match.result, true) : 'TBD'}</span>
        </div>
        <div className={`bracket-player-row ${winnerId && white && winnerId === white.id ? 'winner' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="piece-square white" />
            <span style={{ fontWeight: 700 }}>
              {white ? renderProjSeed(wSeed) : null}
              {white?.name ?? 'Awaiting Qualifier'}
            </span>
          </div>
          <span className="mono" style={{ fontSize: 11, color: '#94a3b8' }}>
            {white?.classRoom ?? ''}
          </span>
        </div>
        <div className={`bracket-player-row ${winnerId && black && winnerId === black.id ? 'winner' : ''}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="piece-square black" />
            <span style={{ fontWeight: 700 }}>
              {black ? renderProjSeed(bSeed) : null}
              {black?.name ?? (match && !match.blackId ? 'BYE' : 'Awaiting Qualifier')}
            </span>
          </div>
          <span className="mono" style={{ fontSize: 11, color: '#94a3b8' }}>
            {black?.classRoom ?? ''}
          </span>
        </div>
      </div>
    );
  };

  const renderZoneBracket = (div: DivisionState) => {
    const playerMap = new Map(div.players.map((p) => [p.id, p]));
    const breakSize = getTargetBreakSize(div) || 4;
    const koRounds = div.rounds.filter((r) => r.stage === 'KNOCKOUT');
    const qfRound = koRounds.find((r) => r.matches.length === 4);
    const sfRound = div.rounds.find((r) => r.stage === 'SEMIFINAL');
    const finRound = div.rounds.find((r) => r.stage === 'FINAL');
    const sf1 = sfRound?.matches.find((m) => m.knockoutSlot === 'SF1');
    const sf2 = sfRound?.matches.find((m) => m.knockoutSlot === 'SF2');
    const fin = finRound?.matches.find((m) => m.knockoutSlot === 'FINAL');
    const third = finRound?.matches.find((m) => m.knockoutSlot === 'THIRD_PLACE');

    return (
      <section className={`proj-zone-panel ${div.id}`} key={div.id}>
        <div className="proj-zone-header">
          <div className={`proj-zone-title ${div.id}`}>{div.name} • Top-{breakSize} Knockouts</div>
          <div className="proj-zone-meta mono">7m Semis • 6m Finals • 3m Blitz TB</div>
        </div>
        <div
          className="bracket-grid"
          style={qfRound ? { gridTemplateColumns: '1fr 1fr 1fr' } : undefined}
        >
          {qfRound && (
            <div className="bracket-col">
              {qfRound.matches.map((m, idx) =>
                renderBracketCard(`Quarterfinal ${idx + 1}`, m, playerMap)
              )}
            </div>
          )}
          <div className="bracket-col">
            {renderBracketCard('Semifinal 1', sf1, playerMap)}
            {renderBracketCard('Semifinal 2', sf2, playerMap)}
          </div>
          <div className="bracket-col">
            {renderBracketCard('Championship Final', fin, playerMap, true)}
            {renderBracketCard('3rd-Place Match', third, playerMap)}
          </div>
        </div>
      </section>
    );
  };

  const renderZonePodium = (div: DivisionState) => {
    const podium = computePodium(div);
    return (
      <section className={`proj-zone-panel ${div.id}`} key={div.id}>
        <div className="proj-zone-header">
          <div className={`proj-zone-title ${div.id}`}>{div.name} • Champions Podium</div>
          <div className="proj-zone-meta mono">{div.zoneLabel}</div>
        </div>
        <div className="podium-stage">
          <div className="podium-pillar second">
            <div className="podium-rank-num" style={{ color: '#e2e8f0' }}>
              2ND
            </div>
            <div className="podium-winner-name">
              {podium.second ? renderProjSeed(seedMap.get(podium.second.id) ?? podium.second.seed) : null}
              {podium.second?.name ?? 'TBD'}
            </div>
            <div className="proj-player-class">{podium.second?.classRoom ?? ''}</div>
          </div>
          <div className="podium-pillar first">
            <div className="podium-rank-num" style={{ color: '#fde047' }}>
              1ST
            </div>
            <div className="podium-winner-name" style={{ fontSize: 22 }}>
              {podium.first ? renderProjSeed(seedMap.get(podium.first.id) ?? podium.first.seed) : null}
              {podium.first?.name ?? 'TBD'}
            </div>
            <div className="proj-player-class">{podium.first?.classRoom ?? ''}</div>
          </div>
          <div className="podium-pillar third">
            <div className="podium-rank-num" style={{ color: '#f59e0b' }}>
              3RD
            </div>
            <div className="podium-winner-name">
              {podium.third ? renderProjSeed(seedMap.get(podium.third.id) ?? podium.third.seed) : null}
              {podium.third?.name ?? 'TBD'}
            </div>
            <div className="proj-player-class">{podium.third?.classRoom ?? ''}</div>
          </div>
        </div>
      </section>
    );
  };

  return (
    <div className="projector-shell">
      <div className="projector-grid-bg" />

      {effectiveMode === 'PODIUM' && (
        <canvas
          ref={canvasRef}
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 1 }}
        />
      )}

      <div className="coord-rail-top">
        {FILES.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
      <div className="coord-rail-bottom">
        {FILES.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
      <div className="coord-rail-left">
        {RANKS.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </div>
      <div className="coord-rail-right">
        {RANKS.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </div>

      <div className="projector-content">
        <header className="projector-header">
          <div>
            <h1 className="proj-brand-title">{state.title}</h1>
            <div className="proj-brand-sub">{state.subtitle}</div>
          </div>

          <div className="proj-header-right">
            <div className="proj-live-pill">
              <span className="proj-live-dot" />
              {projectorRoom === 'All Rooms' ? 'Live Arena' : projectorRoom}
            </div>
            <select
              aria-label="Projector Room"
              className="proj-icon-btn"
              value={projectorRoom}
              onChange={(e) => setProjectorRoom(e.target.value as ProjectorRoom)}
            >
              <option value="All Rooms">All Rooms</option>
              <option value="Room 1">Room 1</option>
              <option value="Room 2">Room 2</option>
            </select>
            <select
              aria-label="Projector Round"
              className="proj-icon-btn"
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
              className="proj-icon-btn"
              value={state.projectorTimeSlot ?? 'ALL'}
              onChange={(e) =>
                onUpdateState((p) => ({
                  ...p,
                  projectorTimeSlot: e.target.value as 'ALL' | '12:30' | '12:40',
                }))
              }
            >
              <option value="ALL">All Times</option>
              <option value="12:30">12:30</option>
              <option value="12:40">12:40</option>
            </select>
            <input
              aria-label="Projector Boards"
              className="proj-icon-btn"
              style={{ width: 135, textAlign: 'left', padding: '0 10px' }}
              placeholder="Boards: B1-B12"
              value={state.projectorBoardFilter ?? ''}
              onChange={(e) =>
                onUpdateState((p) => ({
                  ...p,
                  projectorBoardFilter: e.target.value,
                }))
              }
            />
            <select
              aria-label="Projector Mode"
              className="proj-icon-btn"
              value={state.projectorMode}
              onChange={(e) =>
                onUpdateState((p) => ({ ...p, projectorMode: e.target.value as ProjectorMode }))
              }
            >
              <option value="LIVE_SPLIT">Live Split</option>
              <option value="EXPERT_ONLY">Expert Only</option>
              <option value="BEGINNER_ONLY">Beginner Only</option>
              <option value="STANDINGS">Standings</option>
              <option value="BRACKET">Knockout Bracket</option>
              <option value="PODIUM">Champions Podium</option>
              <option value="AUTO_CYCLE">Auto-Cycle</option>
            </select>
            <button className="proj-icon-btn" onClick={toggleFullscreen} title="Toggle Fullscreen (F)">
              {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          </div>
        </header>

        {projectorRoom === 'Late Check-In' ? (
          <>
            {(effectiveMode === 'LIVE_SPLIT' ||
              effectiveMode === 'EXPERT_ONLY' ||
              effectiveMode === 'BEGINNER_ONLY') && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZonePairings(state.divisions.lateCheckIn)}
              </div>
            )}
            {effectiveMode === 'STANDINGS' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZoneStandings(state.divisions.lateCheckIn)}
              </div>
            )}
            {effectiveMode === 'BRACKET' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZoneBracket(state.divisions.lateCheckIn)}
              </div>
            )}
            {effectiveMode === 'PODIUM' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZonePodium(state.divisions.lateCheckIn)}
              </div>
            )}
          </>
        ) : (
          <>
            {effectiveMode === 'LIVE_SPLIT' && (
              projectorRoom !== 'All Rooms' && getActiveRoundMatches(state.divisions.expert).matches.length === 0 ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  {renderZonePairings(state.divisions.beginner)}
                </div>
              ) : projectorRoom !== 'All Rooms' && getActiveRoundMatches(state.divisions.beginner).matches.length === 0 ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  {renderZonePairings(state.divisions.expert)}
                </div>
              ) : (
                <div className="proj-split-grid">
                  {renderZonePairings(state.divisions.expert)}
                  {renderZonePairings(state.divisions.beginner)}
                </div>
              )
            )}

            {effectiveMode === 'EXPERT_ONLY' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZonePairings(state.divisions.expert)}
              </div>
            )}

            {effectiveMode === 'BEGINNER_ONLY' && (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                {renderZonePairings(state.divisions.beginner)}
              </div>
            )}

            {effectiveMode === 'STANDINGS' && (
              <div className="proj-split-grid">
                {renderZoneStandings(state.divisions.expert)}
                {renderZoneStandings(state.divisions.beginner)}
              </div>
            )}

            {effectiveMode === 'BRACKET' && (
              <div className="proj-split-grid">
                {renderZoneBracket(state.divisions.expert)}
                {renderZoneBracket(state.divisions.beginner)}
              </div>
            )}

            {effectiveMode === 'PODIUM' && (
              <div className="podium-grid">
                {renderZonePodium(state.divisions.expert)}
                {renderZonePodium(state.divisions.beginner)}
              </div>
            )}
          </>
        )}
      </div>

      <footer className="proj-ticker-bar">
        <div className="proj-ticker-tag">Arena Feed</div>
        <div className="proj-ticker-track">
          <div className="proj-ticker-text">{state.tickerMessage}</div>
        </div>
      </footer>
    </div>
  );
}
