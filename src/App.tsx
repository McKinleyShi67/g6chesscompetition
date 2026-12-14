import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Lock } from 'lucide-react';
import type { RoomSelection, TournamentState } from './types/tournament';
import { computeStandings, createDefaultLateCheckInDivision } from './lib/engine';
import { createDemoPrelimTournament } from './lib/demoData';
import {
  CLIENT_ID,
  createSyncBridge,
  fetchAuthStatus,
  fetchServerState,
  loadLocalState,
  loginArbiter,
  saveLocalState,
} from './lib/sync';
import { AdminConsole } from './components/admin/AdminConsole';
import { ProjectorView } from './components/projector/ProjectorView';

function isProjectorRoute(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get('view') === 'projector' || window.location.hash === '#projector';
}

const NEW_BEGINNER_PLAYERS: Array<{ name: string; classRoom: string }> = [
  { name: 'Enzo', classRoom: '6(12)' },
  { name: 'Vincent Lin', classRoom: '6(12)' },
  { name: 'Tanzy', classRoom: '6(12)' },
  { name: 'Austin', classRoom: '6(5)' },
];

function normalizeKey(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

function normalizeClass(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^6-11$/, '6(11)')
    .replace(/^6-2$/, '6(2)');
}

function isRyan611(p: { name: string; classRoom: string }): boolean {
  return normalizeKey(p.name) === 'ryan' && normalizeClass(p.classRoom) === '6(11)';
}

function isVictoria62(p: { name: string; classRoom: string }): boolean {
  return normalizeKey(p.name) === 'victoria' && normalizeClass(p.classRoom) === '6(2)';
}

function normalizeTournamentState(raw: TournamentState): TournamentState {
  const normDiv = (div: TournamentState['divisions']['expert'], defaultRooms: string[], isBeginner = false) => {
    let players = (div.players ?? []).map((p) => ({
      ...p,
      checkedIn: p.checkedIn ?? false,
      checkedInDay2: p.checkedInDay2 ?? false,
      roundCheckIn: p.roundCheckIn ?? { 1: p.checkedIn ?? false },
    }));

    if (isBeginner) {
      const existingKeys = new Set(
        players.map((p) => `${normalizeKey(p.classRoom)}::${normalizeKey(p.name)}`)
      );
      let maxSeed = players.reduce((max, p) => Math.max(max, p.seed ?? 0), 0);
      NEW_BEGINNER_PLAYERS.forEach((np, idx) => {
        const key = `${normalizeKey(np.classRoom)}::${normalizeKey(np.name)}`;
        if (!existingKeys.has(key)) {
          maxSeed += 1;
          players.push({
            id: `beginner-new-${idx + 1}-${np.name.toLowerCase().replace(/\s+/g, '-')}`,
            name: np.name,
            classRoom: np.classRoom,
            division: 'beginner',
            seed: maxSeed,
            checkedIn: true,
            checkedInDay2: true,
            roundCheckIn: { 1: true, 2: true, 3: true },
            withdrawn: false,
          });
        }
      });
    }

    const rawElimFinalized = div.elimCheckInFinalized ?? false;
    let rounds = (div.rounds ?? []).filter((r) => !(r.stage === 'PRELIM' && r.number > 3));
    if (!rawElimFinalized) {
      rounds = rounds.filter((r) => r.stage === 'PRELIM');
    } else {
      rounds = rounds.filter((r) => r.stage === 'PRELIM' || Boolean(r.elimDay));
    }
    const hasValidKo = rounds.some((r) => r.stage !== 'PRELIM' && Boolean(r.elimDay));
    const elimCheckInFinalized = rawElimFinalized && hasValidKo;

    return {
      ...div,
      rooms: Array.isArray(div.rooms) && div.rooms.length > 0 ? div.rooms : defaultRooms,
      swissRoundCount: 3,
      checkInFinalized: div.checkInFinalized ?? false,
      checkInDay2Finalized: div.checkInDay2Finalized ?? false,
      finalizedCheckInRounds: div.finalizedCheckInRounds ?? [],
      elimCheckInFinalized,
      breakSize: players.length,
      players,
      rounds,
    };
  };

  const expert = normDiv(raw.divisions.expert, ['Room 1']);
  const beginner = normDiv(raw.divisions.beginner, ['Room 1', 'Room 2'], true);
  const lateCheckIn = raw.divisions.lateCheckIn
    ? normDiv(raw.divisions.lateCheckIn, ['Late Check-In'])
    : createDefaultLateCheckInDivision();

  const hasPrelimMatchesForPlayer = (div: typeof beginner, playerId: string) =>
    div.rounds.some(
      (r) =>
        r.stage === 'PRELIM' &&
        r.matches.some(
          (m) =>
            (m.whiteId === playerId || m.blackId === playerId) &&
            m.result !== 'PENDING'
        )
    );

  // Transfer Ryan 6(11) from Expert to Beginner keeping 6 points
  const ryanInExpert = expert.players.find(isRyan611);
  if (ryanInExpert) {
    expert.players = expert.players.filter((p) => !isRyan611(p));
    expert.breakSize = expert.players.length;
  }
  const existingRyanBeginner = beginner.players.find(isRyan611);
  const ryanId = existingRyanBeginner?.id ?? ryanInExpert?.id ?? 'beginner-bulk-1796295754171-14';
  const ryanHasBegPrelims = hasPrelimMatchesForPlayer(beginner, ryanId);
  if (!existingRyanBeginner) {
    const maxBegSeed = beginner.players.reduce((max, p) => Math.max(max, p.seed ?? 0), 0);
    beginner.players = [
      ...beginner.players,
      {
        id: ryanId,
        name: 'Ryan',
        classRoom: '6(11)',
        division: 'beginner',
        seed: maxBegSeed + 1,
        basePoints: ryanHasBegPrelims ? 0 : 6,
        baseBuchholz: ryanHasBegPrelims ? undefined : 5,
        baseProgressive: ryanHasBegPrelims ? undefined : 12,
        baseWins: ryanHasBegPrelims ? undefined : 3,
        baseDraws: ryanHasBegPrelims ? undefined : 0,
        baseLosses: ryanHasBegPrelims ? undefined : 0,
        pinnedRank: undefined,
        checkedIn: true,
        checkedInDay2: true,
        roundCheckIn: { 1: true, 2: true, 3: true },
        withdrawn: false,
      },
    ];
  } else {
    beginner.players = beginner.players.map((p) =>
      isRyan611(p)
        ? {
            ...p,
            division: 'beginner',
            pinnedRank: undefined,
            basePoints: ryanHasBegPrelims ? 0 : p.basePoints ?? 6,
          }
        : p
    );
  }

  // Transfer Victoria 6(2) from Expert to Beginner keeping 2 pts & same W-D-L (1-0-2)
  const victoriaInExpert = expert.players.find(isVictoria62);
  let victoriaStats = { points: 2, buchholz: 11, progressive: 2, wins: 1, draws: 0, losses: 2 };
  if (victoriaInExpert) {
    if (expert.rounds.some((r) => r.stage === 'PRELIM')) {
      const row = computeStandings(expert).find((s) => s.player.id === victoriaInExpert.id);
      if (row) {
        victoriaStats = {
          points: row.points,
          buchholz: row.buchholz,
          progressive: row.progressive,
          wins: row.wins,
          draws: row.draws,
          losses: row.losses,
        };
      }
    }
    expert.players = expert.players.filter((p) => !isVictoria62(p));
    expert.breakSize = expert.players.length;
  }
  const existingVictoriaBeginner = beginner.players.find(isVictoria62);
  const victoriaId = existingVictoriaBeginner?.id ?? victoriaInExpert?.id ?? 'expert-bulk-1796295780667-8';
  const victoriaHasBegPrelims = hasPrelimMatchesForPlayer(beginner, victoriaId);
  if (!existingVictoriaBeginner) {
    const maxBegSeed = beginner.players.reduce((max, p) => Math.max(max, p.seed ?? 0), 0);
    beginner.players = [
      ...beginner.players,
      {
        id: victoriaId,
        name: 'Victoria',
        classRoom: '6(2)',
        division: 'beginner',
        seed: maxBegSeed + 1,
        basePoints: victoriaHasBegPrelims ? 0 : victoriaStats.points,
        baseBuchholz: victoriaHasBegPrelims ? undefined : victoriaStats.buchholz,
        baseProgressive: victoriaHasBegPrelims ? undefined : victoriaStats.progressive,
        baseWins: victoriaHasBegPrelims ? undefined : victoriaStats.wins,
        baseDraws: victoriaHasBegPrelims ? undefined : victoriaStats.draws,
        baseLosses: victoriaHasBegPrelims ? undefined : victoriaStats.losses,
        checkedIn: true,
        checkedInDay2: true,
        roundCheckIn: { 1: true, 2: true, 3: true },
        withdrawn: false,
      },
    ];
  } else {
    beginner.players = beginner.players.map((p) =>
      isVictoria62(p)
        ? {
            ...p,
            division: 'beginner',
            basePoints: victoriaHasBegPrelims ? 0 : p.basePoints ?? victoriaStats.points,
            baseBuchholz: victoriaHasBegPrelims ? undefined : p.baseBuchholz ?? victoriaStats.buchholz,
            baseProgressive: victoriaHasBegPrelims ? undefined : p.baseProgressive ?? victoriaStats.progressive,
            baseWins: victoriaHasBegPrelims ? undefined : p.baseWins ?? victoriaStats.wins,
            baseDraws: victoriaHasBegPrelims ? undefined : p.baseDraws ?? victoriaStats.draws,
            baseLosses: victoriaHasBegPrelims ? undefined : p.baseLosses ?? victoriaStats.losses,
          }
        : p
    );
  }
  beginner.breakSize = beginner.players.length;
  expert.breakSize = expert.players.length;

  // If Ryan 6(11) or Victoria 6(2) was just migrated and any knockout rounds have 0 completed playable matches, strip them so check-in includes the updated rosters
  if (ryanInExpert || victoriaInExpert) {
    const hasCompletedKoMatch = (div: typeof expert) =>
      div.rounds.some(
        (r) =>
          r.stage !== 'PRELIM' &&
          r.matches.some((m) => m.blackId !== null && m.result !== 'PENDING')
      );
    if (!hasCompletedKoMatch(expert) && !hasCompletedKoMatch(beginner)) {
      expert.rounds = expert.rounds.filter((r) => r.stage === 'PRELIM');
      expert.elimCheckInFinalized = false;
      beginner.rounds = beginner.rounds.filter((r) => r.stage === 'PRELIM');
      beginner.elimCheckInFinalized = false;
    }
  }

  const maxElimDay = [...expert.rounds, ...beginner.rounds].reduce(
    (max, r) => (r.stage !== 'PRELIM' && r.elimDay ? Math.max(max, r.elimDay) : max),
    0
  );

  return {
    ...raw,
    currentElimDay: raw.currentElimDay ?? (maxElimDay > 0 ? maxElimDay : 1),
    divisions: {
      expert,
      beginner,
      lateCheckIn,
    },
  };
}

export default function App() {
  const projectorMode = useMemo(() => isProjectorRoute(), []);
  const [state, setState] = useState<TournamentState>(() => {
    const local = loadLocalState();
    return local ? normalizeTournamentState(local) : createDemoPrelimTournament();
  });
  const [authChecked, setAuthChecked] = useState(projectorMode);
  const [authProtected, setAuthProtected] = useState(false);
  const [authorized, setAuthorized] = useState(projectorMode);
  const [selectedRoom, setSelectedRoom] = useState<RoomSelection | null>(null);
  const [pendingRoom, setPendingRoom] = useState<RoomSelection>('Room 1');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState('');

  const syncRef = useRef<ReturnType<typeof createSyncBridge> | null>(null);

  useEffect(() => {
    document.title = projectorMode
      ? 'Projector — G6 Chess Championship'
      : 'G6 Chess Championship — Arbiter Console';
  }, [projectorMode]);

  useEffect(() => {
    if (projectorMode) return;
    void fetchAuthStatus().then((status) => {
      setAuthProtected(status.protected);
      setAuthorized(status.authorized);
      setAuthChecked(true);
    });
  }, [projectorMode]);

  useEffect(() => {
    let active = true;

    const bridge = createSyncBridge(
      (incoming) => {
        if (!active) return;
        const normalized = normalizeTournamentState(incoming);
        setState((prev) => {
          if (normalized.revision > prev.revision || normalized.updatedAt > prev.updatedAt) {
            saveLocalState(normalized);
            return normalized;
          }
          return prev;
        });
      },
      () => {
        if (active && !projectorMode) {
          setAuthorized(false);
        }
      }
    );
    syncRef.current = bridge;

    void fetchServerState().then((serverState) => {
      if (!active || !serverState) return;
      const normalized = normalizeTournamentState(serverState);
      setState((prev) => {
        if (normalized.revision > prev.revision || normalized.updatedAt > prev.updatedAt) {
          saveLocalState(normalized);
          return normalized;
        }
        return prev;
      });
    });

    return () => {
      active = false;
      bridge.cleanup();
    };
  }, [projectorMode]);

  const updateState = (updater: (prev: TournamentState) => TournamentState) => {
    setState((prev) => {
      const nextRaw = updater(prev);
      const next: TournamentState = {
        ...nextRaw,
        revision: prev.revision + 1,
        updatedAt: Date.now(),
        lastClientId: CLIENT_ID,
      };
      syncRef.current?.publish(next);
      return next;
    });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (authProtected && !authorized) {
      const ok = await loginArbiter(passcodeInput);
      if (!ok) {
        setAuthError('Incorrect arbiter passcode.');
        return;
      }
      setAuthorized(true);
      setPasscodeInput('');
    }
    setSelectedRoom(pendingRoom);
  };

  if (projectorMode) {
    return <ProjectorView state={state} onUpdateState={updateState} />;
  }

  if (!authChecked) {
    return (
      <div className="admin-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ fontSize: 13, color: '#6b7280' }}>Checking arbiter session…</div>
      </div>
    );
  }

  if ((authProtected && !authorized) || !selectedRoom) {
    return (
      <div
        className="admin-shell"
        style={{ alignItems: 'center', justifyContent: 'center', padding: 24 }}
      >
        <div className="panel" style={{ width: '100%', maxWidth: 420, padding: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <Lock size={18} />
            <h2 style={{ margin: 0, fontSize: 18 }}>Arbiter Room Login</h2>
          </div>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: '#4b5563' }}>
            Select which room this console manages. After Round 1 Check-In, check-ins and pairings are scoped to your selected room.
          </p>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              {(['Room 1', 'Room 2', 'All Rooms'] as const).map((rm) => (
                <button
                  key={rm}
                  type="button"
                  className={`btn ${pendingRoom === rm ? 'btn-primary' : ''}`}
                  onClick={() => setPendingRoom(rm)}
                  style={{ padding: '10px 8px', flexDirection: 'column', gap: 2 }}
                >
                  <span>{rm}</span>
                  <span style={{ fontSize: 10, opacity: 0.8, fontWeight: 500 }}>
                    {rm === 'Room 1'
                      ? 'McKinley'
                      : rm === 'Room 2'
                        ? 'Michelle'
                        : 'Full View'}
                  </span>
                </button>
              ))}
            </div>

            {authProtected && !authorized && (
              <input
                type="password"
                className="input"
                placeholder="Arbiter Passcode"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                autoFocus
              />
            )}
            {authError && (
              <div style={{ fontSize: 12, color: '#b91c1c', fontWeight: 600 }}>{authError}</div>
            )}
            <button type="submit" className="btn btn-primary">
              Enter {pendingRoom} Console
            </button>
          </form>
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid #e5e7eb' }}>
            <a
              href="/?view=projector"
              className="btn"
              style={{ width: '100%', textDecoration: 'none' }}
            >
              Open Public Projector View <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <AdminConsole
      state={state}
      onUpdateState={updateState}
      selectedRoom={selectedRoom}
      onSwitchRoom={() => setSelectedRoom(null)}
    />
  );
}
