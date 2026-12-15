import type {
  DivisionId,
  DivisionState,
  Match,
  MatchResult,
  Player,
  PodiumSlots,
  Round,
  StandingRow,
} from '../types/tournament';

export function isPlayerActive(player: Player): boolean {
  return !player.withdrawn && player.checkedIn !== false;
}

export function isPresentBothDays(player: Player): boolean {
  return !player.withdrawn && player.checkedIn !== false && player.checkedInDay2 !== false;
}

/**
 * Computes the knockout break size as a power of 2 closest to ~35% of eligible players.
 * Clamped to [2, highest power of 2 <= count], or 0 if fewer than 2 players.
 */
export function computeBreakSize(eligibleCount: number): number {
  if (eligibleCount < 2) return 0;
  const target = eligibleCount * 0.35;
  let best = 2;
  let bestDiff = Math.abs(2 - target);

  for (let p = 4; p <= eligibleCount; p *= 2) {
    const diff = Math.abs(p - target);
    if (diff <= bestDiff) {
      best = p;
      bestDiff = diff;
    }
  }
  return best;
}

export function getTargetBreakSize(division: DivisionState): number {
  const count = division.players.length;
  return count >= 2 ? count : 0;
}

export function assignRoomsToMatches(matches: Match[], rooms: string[]): Match[] {
  if (rooms.length <= 1) {
    const roomName = rooms[0] ?? 'Room 1';
    return matches.map((m) => ({
      ...m,
      roomIndex: 0,
      roomName,
    }));
  }
  const splitAt = Math.ceil(matches.length / rooms.length);
  return matches.map((m, idx) => {
    const roomIndex = Math.min(rooms.length - 1, Math.floor(idx / Math.max(1, splitAt)));
    return {
      ...m,
      roomIndex,
      roomName: rooms[roomIndex] ?? `Room ${roomIndex + 1}`,
    };
  });
}

export function finalizeRoundCheckIn(
  division: DivisionState,
  roundNumber: number,
  roomName?: 'Room 1' | 'Room 2'
): DivisionState {
  const prevFinalized = division.finalizedCheckInRounds ?? [];
  const nextFinalized =
    roomName || prevFinalized.includes(roundNumber)
      ? prevFinalized
      : [...prevFinalized, roundNumber];

  const prevRoomFin = division.finalizedRoomCheckIns ?? {};
  const nextRoomFin = roomName
    ? {
        ...prevRoomFin,
        [roomName]: (prevRoomFin[roomName] ?? []).includes(roundNumber)
          ? prevRoomFin[roomName] ?? []
          : [...(prevRoomFin[roomName] ?? []), roundNumber],
      }
    : prevRoomFin;

  if (roundNumber === 1) {
    const updatedPlayers = division.players.map((p) => {
      const presentR1 = p.roundCheckIn?.[1] ?? p.checkedIn;
      if (presentR1 === false) {
        return {
          ...p,
          checkedIn: false,
          assignedRoom: undefined,
          roundCheckIn: { ...(p.roundCheckIn ?? {}), 1: false },
          withdrawn: true,
          withdrawReason: 'Absent Round 1',
        };
      }
      return {
        ...p,
        checkedIn: true,
        roundCheckIn: { ...(p.roundCheckIn ?? {}), 1: true },
        withdrawn: p.withdrawReason === 'Absent Round 1' || p.withdrawReason === 'Absent Day 1' ? false : p.withdrawn,
        withdrawReason:
          p.withdrawReason === 'Absent Round 1' || p.withdrawReason === 'Absent Day 1'
            ? undefined
            : p.withdrawReason,
      };
    });

    const activeCount = updatedPlayers.filter((p) => !p.withdrawn && p.checkedIn !== false).length;
    const breakSize = computeBreakSize(activeCount);
    const nextDiv: DivisionState = {
      ...division,
      checkInFinalized: true,
      finalizedCheckInRounds: [...(prevFinalized.includes(1) ? prevFinalized : [...prevFinalized, 1])],
      finalizedRoomCheckIns: nextRoomFin,
      breakSize,
      players: updatedPlayers,
    };

    const existingPrelims = getPrelimRounds(nextDiv);
    if (existingPrelims.length === 0 && activeCount >= 2) {
      const fourRounds = generateFourRoundRandomSchedule(nextDiv);
      return {
        ...nextDiv,
        rounds: fourRounds,
      };
    }
    return nextDiv;
  }

  // Rounds 2, 3, 4: absentees get an immediate loss in this round only, NOT withdrawn from future rounds
  const playerMap = new Map(division.players.map((p) => [p.id, p]));
  const updatedRounds = division.rounds.map((r) => {
    if (r.stage !== 'PRELIM' || r.number !== roundNumber) return r;
    const now = Date.now();
    return {
      ...r,
      matches: r.matches.map((m) => {
        if (!m.blackId || m.result === 'BYE') return m;
        if (roomName && m.roomName !== roomName) return m;
        const wPlayer = playerMap.get(m.whiteId);
        const bPlayer = playerMap.get(m.blackId);
        const wPresent = wPlayer ? (wPlayer.roundCheckIn?.[roundNumber] ?? false) : false;
        const bPresent = bPlayer ? (bPlayer.roundCheckIn?.[roundNumber] ?? false) : false;

        if (!wPresent && !bPresent) {
          return { ...m, result: 'DOUBLE_FORFEIT' as MatchResult, lastResultAt: now };
        }
        if (!wPresent && bPresent) {
          return { ...m, result: 'B_FORFEIT_WIN' as MatchResult, lastResultAt: now };
        }
        if (wPresent && !bPresent) {
          return { ...m, result: 'W_FORFEIT_WIN' as MatchResult, lastResultAt: now };
        }
        return m;
      }),
    };
  });

  return {
    ...division,
    finalizedCheckInRounds: nextFinalized,
    finalizedRoomCheckIns: nextRoomFin,
    rounds: updatedRounds,
  };
}

export function generateFourRoundRandomSchedule(
  division: DivisionState,
  playerSubset?: Player[],
  fixedRoom?: 'Room 1' | 'Room 2'
): Round[] {
  const active = playerSubset ?? division.players.filter(isPlayerActive);
  if (active.length < 2) return [];

  const roomName = fixedRoom ?? (division.rooms[0] as 'Room 1' | 'Room 2') ?? 'Room 1';
  const roomIndex = roomName === 'Room 2' ? 1 : 0;

  // Fisher-Yates shuffle for random draw
  const shuffled: Array<Player | null> = [...active];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (shuffled.length % 2 === 1) {
    shuffled.push(null); // BYE dummy vertex
  }

  const m = shuffled.length;
  const totalUniqueRounds = m - 1;
  const roundCount = 4;

  interface Edge {
    id: number;
    roundIdx: number;
    u: number;
    v: number;
    whiteIsU?: boolean;
  }

  const edges: Edge[] = [];
  const adj: Array<Array<{ edgeId: number; to: number }>> = Array.from({ length: m }, () => []);

  for (let rIdx = 0; rIdx < roundCount; rIdx++) {
    const rotSteps = rIdx % totalUniqueRounds;
    const rotated = [shuffled[0], ...shuffled.slice(1)];
    for (let step = 0; step < rotSteps; step++) {
      const last = rotated.pop()!;
      rotated.splice(1, 0, last);
    }

    // Build index map for rotated positions
    const idxOf = new Map<Player | null, number>();
    shuffled.forEach((p, idx) => idxOf.set(p, idx));

    for (let i = 0; i < m / 2; i++) {
      const p1 = rotated[i];
      const p2 = rotated[m - 1 - i];
      const u = idxOf.get(p1)!;
      const v = idxOf.get(p2)!;
      const edgeId = edges.length;
      edges.push({ id: edgeId, roundIdx: rIdx, u, v });
      adj[u].push({ edgeId, to: v });
      adj[v].push({ edgeId, to: u });
    }
  }

  // Eulerian circuit orientation on the 4-regular multigraph -> every vertex gets exact 2 White, 2 Black!
  const usedEdge = new Array<boolean>(edges.length).fill(false);
  const ptr = new Array<number>(m).fill(0);

  for (let start = 0; start < m; start++) {
    const stack: Array<{ v: number; viaEdge: number | null; from: number | null }> = [
      { v: start, viaEdge: null, from: null },
    ];
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const u = top.v;
      while (ptr[u] < adj[u].length && usedEdge[adj[u][ptr[u]].edgeId]) {
        ptr[u]++;
      }
      if (ptr[u] < adj[u].length) {
        const { edgeId, to } = adj[u][ptr[u]++];
        usedEdge[edgeId] = true;
        stack.push({ v: to, viaEdge: edgeId, from: u });
      } else {
        stack.pop();
        if (top.viaEdge !== null && top.from !== null) {
          const edge = edges[top.viaEdge];
          // Orient along circuit: top.from -> top.v (top.from plays White, top.v plays Black)
          edge.whiteIsU = edge.u === top.from;
        }
      }
    }
  }

  const rounds: Round[] = [];
  for (let rIdx = 0; rIdx < roundCount; rIdx++) {
    const roundNumber = rIdx + 1;
    const roundEdges = edges.filter((e) => e.roundIdx === rIdx);
    const matches: Match[] = [];
    let byeMatch: Match | null = null;
    let boardNum = 1;

    for (const e of roundEdges) {
      const pU = shuffled[e.u];
      const pV = shuffled[e.v];
      if (!pU || !pV) {
        const realPlayer = (pU ?? pV)!;
        byeMatch = {
          id: `${division.id}-r${roundNumber}-bye-${roomIndex}`,
          boardNumber: 0,
          boardLabel: '',
          roomIndex,
          roomName,
          whiteId: realPlayer.id,
          blackId: null,
          result: 'BYE',
          stage: 'PRELIM',
          lastResultAt: Date.now(),
        };
        continue;
      }

      const white = e.whiteIsU ? pU : pV;
      const black = e.whiteIsU ? pV : pU;
      matches.push({
        id: `${division.id}-r${roundNumber}-r${roomIndex + 1}-b${boardNum}`,
        boardNumber: boardNum,
        boardLabel: `${division.boardPrefix}${boardNum}`,
        roomIndex,
        roomName,
        whiteId: white.id,
        blackId: black.id,
        result: 'PENDING',
        stage: 'PRELIM',
      });
      boardNum++;
    }

    if (byeMatch) {
      byeMatch.boardNumber = boardNum;
      byeMatch.boardLabel = `${division.boardPrefix}${boardNum}`;
      matches.push(byeMatch);
    }

    rounds.push({
      id: `${division.id}-r${roundNumber}`,
      number: roundNumber,
      name: `Round ${roundNumber}`,
      stage: 'PRELIM',
      matches,
      createdAt: Date.now(),
    });
  }

  const targetRounds = Math.max(1, Math.min(4, division.swissRoundCount || 3));
  return rounds.slice(0, targetRounds);
}

/**
 * Finalizes Round 1 Check-In for BOTH divisions together:
 * - Permanently removes Round 1 absentees.
 * - Assigns ALL checked-in Experts to Room 1.
 * - Splits checked-in Beginners into Room 1 and Room 2 so total players in each room are equal.
 * - Generates 4 random rounds (2W/2B) INSIDE each room group so nobody ever changes rooms.
 */
export function finalizeBothRound1CheckIn(
  expert: DivisionState,
  beginner: DivisionState
): { expert: DivisionState; beginner: DivisionState } {
  const prepPlayers = (div: DivisionState) =>
    div.players.map((p) => {
      const presentR1 = p.roundCheckIn?.[1] ?? p.checkedIn;
      if (presentR1 === false) {
        return {
          ...p,
          checkedIn: false,
          assignedRoom: undefined,
          roundCheckIn: { ...(p.roundCheckIn ?? {}), 1: false },
          withdrawn: true,
          withdrawReason: 'Absent Round 1',
        };
      }
      return {
        ...p,
        checkedIn: true,
        roundCheckIn: { ...(p.roundCheckIn ?? {}), 1: true },
        withdrawn: p.withdrawReason === 'Absent Round 1' || p.withdrawReason === 'Absent Day 1' ? false : p.withdrawn,
        withdrawReason:
          p.withdrawReason === 'Absent Round 1' || p.withdrawReason === 'Absent Day 1'
            ? undefined
            : p.withdrawReason,
      };
    });

  const ePlayersPrepped = prepPlayers(expert).map((p) =>
    p.withdrawn ? p : { ...p, assignedRoom: 'Room 1' as const }
  );
  const bPlayersPrepped = prepPlayers(beginner);

  const activeExperts = ePlayersPrepped.filter(isPlayerActive);
  const activeBeginners = bPlayersPrepped.filter(isPlayerActive);

  const totalPeople = activeExperts.length + activeBeginners.length;
  const targetRoom1People = Math.round(totalPeople / 2);
  const beginnersInRoom1Count = Math.max(
    0,
    Math.min(activeBeginners.length, targetRoom1People - activeExperts.length)
  );

  // Shuffle active beginners before assigning rooms
  const shuffledBegIds = activeBeginners.map((p) => p.id);
  for (let i = shuffledBegIds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledBegIds[i], shuffledBegIds[j]] = [shuffledBegIds[j], shuffledBegIds[i]];
  }
  const room1BegIds = new Set(shuffledBegIds.slice(0, beginnersInRoom1Count));

  const bPlayersAssigned = bPlayersPrepped.map((p) => {
    if (!isPlayerActive(p)) return p;
    return {
      ...p,
      assignedRoom: room1BegIds.has(p.id) ? ('Room 1' as const) : ('Room 2' as const),
    };
  });

  const eRounds = generateFourRoundRandomSchedule(expert, activeExperts, 'Room 1');

  const bRoom1Players = bPlayersAssigned.filter((p) => isPlayerActive(p) && p.assignedRoom === 'Room 1');
  const bRoom2Players = bPlayersAssigned.filter((p) => isPlayerActive(p) && p.assignedRoom === 'Room 2');

  const bR1Rounds = generateFourRoundRandomSchedule(beginner, bRoom1Players, 'Room 1');
  const bR2Rounds = generateFourRoundRandomSchedule(beginner, bRoom2Players, 'Room 2');

  const mergedBeginnerRounds: Round[] = [];
  for (let rIdx = 0; rIdx < 4; rIdx++) {
    const rNum = rIdx + 1;
    const m1 = bR1Rounds[rIdx]?.matches ?? [];
    const m2 = bR2Rounds[rIdx]?.matches ?? [];
    const combined = [...m1, ...m2].map((m, idx) => ({
      ...m,
      boardNumber: idx + 1,
      boardLabel: `${beginner.boardPrefix}${idx + 1}`,
    }));
    if (combined.length > 0) {
      mergedBeginnerRounds.push({
        id: `${beginner.id}-r${rNum}`,
        number: rNum,
        name: `Round ${rNum}`,
        stage: 'PRELIM',
        matches: combined,
        createdAt: Date.now(),
      });
    }
  }

  return {
    expert: {
      ...expert,
      checkInFinalized: true,
      finalizedCheckInRounds: [1],
      breakSize: computeBreakSize(activeExperts.length),
      players: ePlayersPrepped,
      rounds: eRounds,
    },
    beginner: {
      ...beginner,
      checkInFinalized: true,
      finalizedCheckInRounds: [1],
      breakSize: computeBreakSize(activeBeginners.length),
      players: bPlayersAssigned,
      rounds: mergedBeginnerRounds,
    },
  };
}

/**
 * Places ALL Expert matches in Room 1, and mixes enough Beginner matches into Room 1
 * so that total players in Room 1 and Room 2 are equal (remaining Beginners in Room 2).
 */
export function balanceRoomsAcrossDivisions(
  expert: DivisionState,
  beginner: DivisionState
): { expert: DivisionState; beginner: DivisionState } {
  const maxPrelims = Math.max(getPrelimRounds(expert).length, getPrelimRounds(beginner).length);
  if (maxPrelims === 0) return { expert, beginner };

  const expertRounds = expert.rounds.map((r) => ({ ...r, matches: [...r.matches] }));
  const beginnerRounds = beginner.rounds.map((r) => ({ ...r, matches: [...r.matches] }));

  for (let roundNum = 1; roundNum <= maxPrelims; roundNum++) {
    const eRound = expertRounds.find((r) => r.stage === 'PRELIM' && r.number === roundNum);
    const bRound = beginnerRounds.find((r) => r.stage === 'PRELIM' && r.number === roundNum);

    const eCount = eRound ? eRound.matches.filter((m) => m.blackId !== null).length : 0;
    const bMatches = bRound ? bRound.matches : [];
    const bPlayCount = bMatches.filter((m) => m.blackId !== null).length;

    const totalPlayBoards = eCount + bPlayCount;
    const targetPerRoom = Math.round(totalPlayBoards / 2);
    const beginnersInRoom1 = Math.max(0, Math.min(bPlayCount, targetPerRoom - eCount));

    if (eRound) {
      eRound.matches = eRound.matches.map((m) => ({
        ...m,
        roomIndex: 0,
        roomName: 'Room 1',
      }));
    }

    if (bRound) {
      let playIdx = 0;
      bRound.matches = bRound.matches.map((m) => {
        if (m.blackId === null) {
          return { ...m, roomIndex: 1, roomName: 'Room 2' };
        }
        const inRoom1 = playIdx < beginnersInRoom1;
        playIdx++;
        return {
          ...m,
          roomIndex: inRoom1 ? 0 : 1,
          roomName: inRoom1 ? 'Room 1' : 'Room 2',
        };
      });
    }
  }

  return {
    expert: { ...expert, rounds: expertRounds },
    beginner: { ...beginner, rounds: beginnerRounds },
  };
}

export function finalizeCheckIn(division: DivisionState): DivisionState {
  const checkedInCount = division.players.filter((p) => p.checkedIn !== false).length;
  const breakSize = computeBreakSize(checkedInCount);
  const updatedPlayers = division.players.map((p) => {
    if (p.checkedIn === false) {
      return { ...p, checkedInDay2: false, withdrawn: true, withdrawReason: 'Absent Day 1' };
    }
    return {
      ...p,
      checkedIn: true,
      withdrawn: p.withdrawReason === 'Absent Day 1' || p.withdrawReason === 'Did Not Check In' ? false : p.withdrawn,
      withdrawReason:
        p.withdrawReason === 'Absent Day 1' || p.withdrawReason === 'Did Not Check In' ? undefined : p.withdrawReason,
    };
  });

  return {
    ...division,
    checkInFinalized: true,
    breakSize,
    players: updatedPlayers,
  };
}

export function finalizeDay2CheckIn(division: DivisionState): DivisionState {
  const updatedPlayers = division.players.map((p) => {
    // Only players present Day 1 and checked in Day 2 remain active
    if (p.checkedIn === false) {
      return { ...p, checkedInDay2: false, withdrawn: true, withdrawReason: p.withdrawReason ?? 'Absent Day 1' };
    }
    if (p.checkedInDay2 === false) {
      return { ...p, withdrawn: true, withdrawReason: 'Absent Day 2' };
    }
    return {
      ...p,
      checkedInDay2: true,
      withdrawn: p.withdrawReason === 'Absent Day 2' ? false : p.withdrawn,
      withdrawReason: p.withdrawReason === 'Absent Day 2' ? undefined : p.withdrawReason,
    };
  });

  const bothDaysCount = updatedPlayers.filter(isPresentBothDays).length;
  const breakSize = computeBreakSize(bothDaysCount);

  return {
    ...division,
    checkInDay2Finalized: true,
    breakSize,
    players: updatedPlayers,
  };
}

export function getMatchPoints(result: MatchResult): { white: number; black: number } {
  switch (result) {
    case 'W_WIN':
    case 'W_TB':
    case 'W_FORFEIT_WIN':
    case 'BYE':
      return { white: 2, black: 0 };
    case 'B_WIN':
    case 'B_TB':
    case 'B_FORFEIT_WIN':
      return { white: 0, black: 2 };
    case 'DRAW':
      return { white: 1, black: 1 };
    case 'DOUBLE_FORFEIT':
    case 'PENDING':
    case 'BLITZ_LIVE':
    default:
      return { white: 0, black: 0 };
  }
}

export function isMatchCompleted(match: Match): boolean {
  return match.result !== 'PENDING' && match.result !== 'BLITZ_LIVE';
}

export function isRoundCompleted(round: Round | undefined): boolean {
  if (!round || round.matches.length === 0) return false;
  return round.matches.every(isMatchCompleted);
}

export function getPrelimRounds(division: DivisionState): Round[] {
  return division.rounds.filter((r) => r.stage === 'PRELIM');
}

export function getKnockoutRounds(division: DivisionState): Round[] {
  return division.rounds.filter((r) => r.stage === 'KNOCKOUT' || r.stage === 'SEMIFINAL' || r.stage === 'FINAL');
}

export function computeStandings(division: DivisionState): StandingRow[] {
  const prelimRounds = getPrelimRounds(division);
  const playerMap = new Map<string, Player>();
  for (const p of division.players) {
    playerMap.set(p.id, p);
  }

  interface Accumulator {
    player: Player;
    points: number;
    progressive: number;
    wins: number;
    draws: number;
    losses: number;
    byes: number;
    gamesPlayed: number;
    colorBalance: number;
    lastColor: 'W' | 'B' | null;
    opponentIds: string[];
    headToHead: Map<string, number>; // opponentId -> net points diff
    roundHistory: StandingRow['roundHistory'];
  }

  const accMap = new Map<string, Accumulator>();
  const ghostPoints = new Map<string, number>();
  for (const p of division.players) {
    accMap.set(p.id, {
      player: p,
      points: p.basePoints ?? 0,
      progressive: p.baseProgressive ?? 0,
      wins: p.baseWins ?? 0,
      draws: p.baseDraws ?? 0,
      losses: p.baseLosses ?? 0,
      byes: 0,
      gamesPlayed: 0,
      colorBalance: 0,
      lastColor: null,
      opponentIds: [],
      headToHead: new Map(),
      roundHistory: [],
    });
  }

  for (const round of prelimRounds) {
    const scoredThisRound = new Set<string>();

    for (const match of round.matches) {
      const wAcc = accMap.get(match.whiteId);
      const bAcc = match.blackId ? accMap.get(match.blackId) : undefined;

      if (match.result === 'BYE' || !match.blackId) {
        if (wAcc && match.result !== 'PENDING') {
          wAcc.points += 2;
          wAcc.byes += 1;
          wAcc.roundHistory.push({
            roundNumber: round.number,
            score: 2,
            color: 'BYE',
            outcome: 'BYE',
          });
          scoredThisRound.add(wAcc.player.id);
        } else if (!wAcc && match.result !== 'PENDING') {
          ghostPoints.set(match.whiteId, (ghostPoints.get(match.whiteId) ?? 0) + 2);
        }
        continue;
      }

      if (!isMatchCompleted(match)) continue;

      const pts = getMatchPoints(match.result);

      if (!wAcc) {
        ghostPoints.set(match.whiteId, (ghostPoints.get(match.whiteId) ?? 0) + pts.white);
      }
      if (!bAcc) {
        ghostPoints.set(match.blackId, (ghostPoints.get(match.blackId) ?? 0) + pts.black);
      }

      if (wAcc) {
        wAcc.points += pts.white;
        wAcc.gamesPlayed += 1;
        wAcc.colorBalance += 1;
        wAcc.lastColor = 'W';
        wAcc.opponentIds.push(match.blackId);
        if (pts.white === 2) wAcc.wins += 1;
        else if (pts.white === 1) wAcc.draws += 1;
        else wAcc.losses += 1;

        const prevH2H = wAcc.headToHead.get(match.blackId) ?? 0;
        wAcc.headToHead.set(match.blackId, prevH2H + (pts.white - pts.black));

        const isForfeit =
          match.result === 'W_FORFEIT_WIN' ||
          match.result === 'B_FORFEIT_WIN' ||
          match.result === 'DOUBLE_FORFEIT';

        wAcc.roundHistory.push({
          roundNumber: round.number,
          score: pts.white,
          color: 'W',
          outcome: isForfeit ? 'F' : pts.white === 2 ? 'W' : pts.white === 1 ? 'D' : 'L',
        });
        scoredThisRound.add(wAcc.player.id);
      }

      if (bAcc) {
        bAcc.points += pts.black;
        bAcc.gamesPlayed += 1;
        bAcc.colorBalance -= 1;
        bAcc.lastColor = 'B';
        bAcc.opponentIds.push(match.whiteId);
        if (pts.black === 2) bAcc.wins += 1;
        else if (pts.black === 1) bAcc.draws += 1;
        else bAcc.losses += 1;

        const prevH2H = bAcc.headToHead.get(match.whiteId) ?? 0;
        bAcc.headToHead.set(match.whiteId, prevH2H + (pts.black - pts.white));

        const isForfeit =
          match.result === 'W_FORFEIT_WIN' ||
          match.result === 'B_FORFEIT_WIN' ||
          match.result === 'DOUBLE_FORFEIT';

        bAcc.roundHistory.push({
          roundNumber: round.number,
          score: pts.black,
          color: 'B',
          outcome: isForfeit ? 'F' : pts.black === 2 ? 'W' : pts.black === 1 ? 'D' : 'L',
        });
        scoredThisRound.add(bAcc.player.id);
      }
    }

    // Add cumulative running total after this round for Progressive score
    for (const acc of accMap.values()) {
      if (scoredThisRound.has(acc.player.id)) {
        acc.progressive += acc.points;
      }
    }
  }

  // Compute Buchholz (sum of actual opponents' current total points)
  const rows: StandingRow[] = [];
  for (const acc of accMap.values()) {
    let buchholz = acc.player.baseBuchholz ?? 0;
    for (const oppId of acc.opponentIds) {
      const opp = accMap.get(oppId);
      if (opp) buchholz += opp.points;
      else buchholz += ghostPoints.get(oppId) ?? 0;
    }

    rows.push({
      rank: 0,
      player: acc.player,
      points: acc.points,
      buchholz,
      progressive: acc.progressive,
      wins: acc.wins,
      draws: acc.draws,
      losses: acc.losses,
      byes: acc.byes,
      gamesPlayed: acc.gamesPlayed,
      colorBalance: acc.colorBalance,
      lastColor: acc.lastColor,
      roundHistory: acc.roundHistory,
    });
  }

  const overrideIndex = new Map<string, number>();
  division.tiebreakOverrides.forEach((id, idx) => overrideIndex.set(id, idx));

  rows.sort((a, b) => {
    // 1. Total Points
    if (b.points !== a.points) return b.points - a.points;
    // 2. Buchholz (Opponent Score)
    if (b.buchholz !== a.buchholz) return b.buchholz - a.buchholz;
    // 3. Progressive Score
    if (b.progressive !== a.progressive) return b.progressive - a.progressive;
    // 4. Head-to-Head
    const aAcc = accMap.get(a.player.id);
    const h2h = aAcc?.headToHead.get(b.player.id) ?? 0;
    if (h2h !== 0) return -h2h;
    // 5. Wins
    if (b.wins !== a.wins) return b.wins - a.wins;
    // 6. Manual Tiebreak Override if set
    const oA = overrideIndex.get(a.player.id);
    const oB = overrideIndex.get(b.player.id);
    if (oA !== undefined && oB !== undefined) return oA - oB;
    if (oA !== undefined) return -1;
    if (oB !== undefined) return 1;
    // 7. Initial Seed
    return a.player.seed - b.player.seed;
  });

  const pinned = rows
    .filter((r) => typeof r.player.pinnedRank === 'number' && r.player.pinnedRank >= 1)
    .sort((a, b) => (a.player.pinnedRank ?? 0) - (b.player.pinnedRank ?? 0));
  if (pinned.length > 0) {
    const pinnedSet = new Set(pinned.map((r) => r.player.id));
    const unpinned = rows.filter((r) => !pinnedSet.has(r.player.id));
    for (const pRow of pinned) {
      const targetIdx = Math.min(unpinned.length, (pRow.player.pinnedRank ?? 1) - 1);
      unpinned.splice(targetIdx, 0, pRow);
    }
    rows.length = 0;
    rows.push(...unpinned);
  }

  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  return rows;
}

interface ColorHistory {
  balance: number; // #W - #B
  lastColor: 'W' | 'B' | null;
  streak: number; // consecutive same color count
  opponents: Set<string>;
  hadBye: boolean;
}

function buildColorHistory(division: DivisionState): Map<string, ColorHistory> {
  const map = new Map<string, ColorHistory>();
  for (const p of division.players) {
    map.set(p.id, {
      balance: 0,
      lastColor: null,
      streak: 0,
      opponents: new Set(),
      hadBye: false,
    });
  }

  for (const round of getPrelimRounds(division)) {
    for (const m of round.matches) {
      const w = map.get(m.whiteId);
      if (!m.blackId || m.result === 'BYE') {
        if (w) w.hadBye = true;
        continue;
      }
      const b = map.get(m.blackId);
      if (w) {
        w.opponents.add(m.blackId);
        w.balance += 1;
        w.streak = w.lastColor === 'W' ? w.streak + 1 : 1;
        w.lastColor = 'W';
      }
      if (b) {
        b.opponents.add(m.whiteId);
        b.balance -= 1;
        b.streak = b.lastColor === 'B' ? b.streak + 1 : 1;
        b.lastColor = 'B';
      }
    }
  }

  return map;
}

function assignColors(
  p1: StandingRow,
  p2: StandingRow,
  histMap: Map<string, ColorHistory>
): { white: StandingRow; black: StandingRow; colorPenalty: number } {
  const h1 = histMap.get(p1.player.id)!;
  const h2 = histMap.get(p2.player.id)!;

  // Score how bad it is if p1 is White and p2 is Black
  const penaltyFor = (wHist: ColorHistory, bHist: ColorHistory, wRank: number, bRank: number): number => {
    let pen = 0;
    const newWBal = wHist.balance + 1;
    const newBBal = bHist.balance - 1;

    // Prevent WWW or BBB streaks strongly
    if (wHist.lastColor === 'W' && wHist.streak >= 2) pen += 5000;
    if (bHist.lastColor === 'B' && bHist.streak >= 2) pen += 5000;

    // Prefer alternating from last round
    if (wHist.lastColor === 'W') pen += 120;
    if (bHist.lastColor === 'B') pen += 120;

    // Prefer keeping |balance| <= 1
    pen += Math.abs(newWBal) * 80 + Math.abs(newBBal) * 80;

    // Slight tiebreak: higher ranked player gets White on odd rounds if totally equal
    if (wRank > bRank) pen += 2;
    return pen;
  };

  const p1WhitePen = penaltyFor(h1, h2, p1.rank, p2.rank);
  const p2WhitePen = penaltyFor(h2, h1, p2.rank, p1.rank);

  if (p1WhitePen <= p2WhitePen) {
    return { white: p1, black: p2, colorPenalty: p1WhitePen };
  }
  return { white: p2, black: p1, colorPenalty: p2WhitePen };
}

function pairSwissPlayers(
  activeRows: StandingRow[],
  histMap: Map<string, ColorHistory>
): Array<{ white: StandingRow; black: StandingRow }> {
  const n = activeRows.length;
  if (n < 2) return [];

  // For Round 1 (everyone has 0 points and 0 games), use classic Dutch top-half vs bottom-half pairing
  const allZeroGames = activeRows.every((r) => r.gamesPlayed === 0 && r.byes === 0);
  if (allZeroGames) {
    const half = Math.floor(n / 2);
    const pairs: Array<{ white: StandingRow; black: StandingRow }> = [];
    for (let i = 0; i < half; i++) {
      const top = activeRows[i];
      const bot = activeRows[i + half];
      // Alternate colors down the boards: board 1 top=W, board 2 top=B, etc.
      if (i % 2 === 0) {
        pairs.push({ white: top, black: bot });
      } else {
        pairs.push({ white: bot, black: top });
      }
    }
    return pairs;
  }

  // Exact minimum-penalty backtracking for up to ~32 players with greedy-guided ordering
  const used = new Array<boolean>(n).fill(false);
  let bestCost = Number.POSITIVE_INFINITY;
  let bestPairs: Array<[number, number]> = [];
  const currentPairs: Array<[number, number]> = [];

  const pairCost = (i: number, j: number): number => {
    const a = activeRows[i];
    const b = activeRows[j];
    const hA = histMap.get(a.player.id)!;
    const repeatPenalty = hA.opponents.has(b.player.id) ? 1_000_000 : 0;
    const scoreDiff = Math.abs(a.points - b.points);
    const scorePenalty = scoreDiff * scoreDiff * 1000;
    // Within same score group, prefer pairing top-half against bottom-half (Dutch-like distance)
    const rankGapPenalty = Math.abs(j - i) * 3;
    const { colorPenalty } = assignColors(a, b, histMap);
    return repeatPenalty + scorePenalty + rankGapPenalty + colorPenalty * 0.5;
  };

  let nodesVisited = 0;
  const MAX_NODES = 80000;

  const backtrack = (firstUnused: number, accCost: number) => {
    if (accCost >= bestCost || nodesVisited > MAX_NODES) return;
    nodesVisited++;

    let i = firstUnused;
    while (i < n && used[i]) i++;
    if (i >= n) {
      bestCost = accCost;
      bestPairs = [...currentPairs];
      return;
    }

    used[i] = true;
    const candidates: Array<{ j: number; cost: number }> = [];
    for (let j = i + 1; j < n; j++) {
      if (!used[j]) {
        candidates.push({ j, cost: pairCost(i, j) });
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);

    // Branch on top candidates to keep search instant even for 32 players
    const branchLimit = n > 16 ? 4 : candidates.length;
    for (let c = 0; c < Math.min(branchLimit, candidates.length); c++) {
      const { j, cost } = candidates[c];
      if (accCost + cost >= bestCost) break;
      used[j] = true;
      currentPairs.push([i, j]);
      backtrack(i + 1, accCost + cost);
      currentPairs.pop();
      used[j] = false;
    }

    used[i] = false;
  };

  backtrack(0, 0);

  // Order boards by highest combined points, then highest top-player rank
  const resolved = bestPairs.map(([i, j]) => {
    const a = activeRows[i];
    const b = activeRows[j];
    const { white, black } = assignColors(a, b, histMap);
    const topPoints = Math.max(a.points, b.points);
    const sumPoints = a.points + b.points;
    const bestRank = Math.min(a.rank, b.rank);
    return { white, black, topPoints, sumPoints, bestRank };
  });

  resolved.sort((x, y) => {
    if (y.topPoints !== x.topPoints) return y.topPoints - x.topPoints;
    if (y.sumPoints !== x.sumPoints) return y.sumPoints - x.sumPoints;
    return x.bestRank - y.bestRank;
  });

  return resolved.map(({ white, black }) => ({ white, black }));
}

function generateRoundRobinRound(
  division: DivisionState,
  roundNumber: number
): Round | null {
  const active = division.players
    .filter(isPlayerActive)
    .sort((a, b) => a.seed - b.seed);
  if (active.length < 2) return null;

  const list: Array<Player | null> = [...active];
  if (list.length % 2 === 1) {
    list.push(null); // null represents BYE
  }

  const m = list.length;
  const totalRounds = m - 1;
  const rIdx = (roundNumber - 1) % totalRounds;

  // Berger / Circle rotation
  const rotated = [list[0], ...list.slice(1)];
  for (let step = 0; step < rIdx; step++) {
    const last = rotated.pop()!;
    rotated.splice(1, 0, last);
  }

  const matches: Match[] = [];
  let boardNum = 1;
  let byePlayer: Player | null = null;

  for (let i = 0; i < m / 2; i++) {
    const p1 = rotated[i];
    const p2 = rotated[m - 1 - i];
    if (!p1 && !p2) continue;
    if (!p1 || !p2) {
      byePlayer = p1 ?? p2;
      continue;
    }

    const swap = (rIdx + i) % 2 === 1;
    const white = swap ? p2 : p1;
    const black = swap ? p1 : p2;

    matches.push({
      id: `${division.id}-r${roundNumber}-b${boardNum}`,
      boardNumber: boardNum,
      boardLabel: `${division.boardPrefix}${boardNum}`,
      roomIndex: 0,
      roomName: division.rooms[0],
      whiteId: white.id,
      blackId: black.id,
      result: 'PENDING',
      stage: 'PRELIM',
    });
    boardNum++;
  }

  if (byePlayer) {
    matches.push({
      id: `${division.id}-r${roundNumber}-b${boardNum}`,
      boardNumber: boardNum,
      boardLabel: `${division.boardPrefix}${boardNum}`,
      roomIndex: 1,
      roomName: division.rooms[1],
      whiteId: byePlayer.id,
      blackId: null,
      result: 'BYE',
      stage: 'PRELIM',
      lastResultAt: Date.now(),
    });
  }

  return {
    id: `${division.id}-r${roundNumber}`,
    number: roundNumber,
    name: `Round ${roundNumber}`,
    stage: 'PRELIM',
    matches: assignRoomsToMatches(matches, division.rooms),
    createdAt: Date.now(),
  };
}

export function generateNextPrelimRound(division: DivisionState): Round | null {
  const prelims = getPrelimRounds(division);
  const nextNumber = prelims.length + 1;

  if (division.format === 'round-robin') {
    return generateRoundRobinRound(division, nextNumber);
  }

  const standings = computeStandings(division);
  const activeRows = standings.filter((r) => isPlayerActive(r.player));
  if (activeRows.length < 2) return null;

  const histMap = buildColorHistory(division);
  let byeRow: StandingRow | null = null;
  let pairable = [...activeRows];

  if (pairable.length % 2 === 1) {
    // Lowest-ranked active player who has not yet had a BYE
    let byeIdx = -1;
    for (let i = pairable.length - 1; i >= 0; i--) {
      const h = histMap.get(pairable[i].player.id);
      if (!h?.hadBye) {
        byeIdx = i;
        break;
      }
    }
    if (byeIdx === -1) byeIdx = pairable.length - 1;
    byeRow = pairable.splice(byeIdx, 1)[0];
  }

  const pairs = pairSwissPlayers(pairable, histMap);
  const matches: Match[] = pairs.map((pair, idx) => ({
    id: `${division.id}-r${nextNumber}-b${idx + 1}`,
    boardNumber: idx + 1,
    boardLabel: `${division.boardPrefix}${idx + 1}`,
    roomIndex: 0,
    roomName: division.rooms[0],
    whiteId: pair.white.player.id,
    blackId: pair.black.player.id,
    result: 'PENDING',
    stage: 'PRELIM',
  }));

  if (byeRow) {
    const bNum = matches.length + 1;
    matches.push({
      id: `${division.id}-r${nextNumber}-b${bNum}`,
      boardNumber: bNum,
      boardLabel: `${division.boardPrefix}${bNum}`,
      roomIndex: 1,
      roomName: division.rooms[1],
      whiteId: byeRow.player.id,
      blackId: null,
      result: 'BYE',
      stage: 'PRELIM',
      lastResultAt: Date.now(),
    });
  }

  return {
    id: `${division.id}-r${nextNumber}`,
    number: nextNumber,
    name: `Round ${nextNumber}`,
    stage: 'PRELIM',
    matches: assignRoomsToMatches(matches, division.rooms),
    createdAt: Date.now(),
  };
}

function countPriorElimByes(division: DivisionState): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of getKnockoutRounds(division)) {
    for (const m of r.matches) {
      if (m.result === 'BYE' || !m.blackId) {
        counts.set(m.whiteId, (counts.get(m.whiteId) ?? 0) + 1);
      }
    }
  }
  return counts;
}

function assignDay1BeginnerRoomsAndTimes(matches: Match[], checkedInCount: number): Match[] {
  const realIndices: number[] = [];
  matches.forEach((m, idx) => {
    if (m.blackId) realIndices.push(idx);
  });
  const totalReal = realIndices.length;

  const slotForRealIdx = new Map<
    number,
    { roomIndex: number; roomName: string; timeSlot: string; groupLabel?: string }
  >();

  if (checkedInCount <= 24) {
    realIndices.forEach((mIdx) => {
      slotForRealIdx.set(mIdx, {
        roomIndex: 0,
        roomName: 'Room 1',
        timeSlot: '12:30',
        groupLabel: 'Group 1',
      });
    });
  } else if (checkedInCount <= 48) {
    const g1Count = Math.min(12, Math.ceil(totalReal / 2));
    realIndices.forEach((mIdx, pos) => {
      if (pos < g1Count) {
        slotForRealIdx.set(mIdx, {
          roomIndex: 0,
          roomName: 'Room 1',
          timeSlot: '12:30',
          groupLabel: 'Group 1',
        });
      } else {
        slotForRealIdx.set(mIdx, {
          roomIndex: 0,
          roomName: 'Room 1',
          timeSlot: '12:40',
          groupLabel: 'Group 2',
        });
      }
    });
  } else {
    const g1Count = Math.ceil(totalReal / 3);
    const g2Count = Math.ceil((totalReal - g1Count) / 2);
    realIndices.forEach((mIdx, pos) => {
      if (pos < g1Count) {
        slotForRealIdx.set(mIdx, {
          roomIndex: 0,
          roomName: 'Room 1',
          timeSlot: '12:30',
          groupLabel: 'Group 1',
        });
      } else if (pos < g1Count + g2Count) {
        slotForRealIdx.set(mIdx, {
          roomIndex: 0,
          roomName: 'Room 1',
          timeSlot: '12:40',
          groupLabel: 'Group 2',
        });
      } else {
        slotForRealIdx.set(mIdx, {
          roomIndex: 1,
          roomName: 'Room 2',
          timeSlot: '12:40',
          groupLabel: 'Group 3',
        });
      }
    });
  }

  return matches.map((m, idx) => {
    const slot = slotForRealIdx.get(idx);
    if (!slot) {
      return {
        ...m,
        roomIndex: 0,
        roomName: 'Room 1',
        timeSlot: '12:30',
        groupLabel: undefined,
      };
    }
    return {
      ...m,
      roomIndex: slot.roomIndex,
      roomName: slot.roomName,
      timeSlot: slot.timeSlot,
      groupLabel: slot.groupLabel,
    };
  });
}

function assignDay2PlusRoomsAndTime(
  matches: Match[],
  divisionId: DivisionId,
  timeSlot: '12:30' | '12:40'
): Match[] {
  if (divisionId === 'expert') {
    return matches.map((m) => ({
      ...m,
      roomIndex: 1,
      roomName: 'Room 2',
      timeSlot,
      groupLabel: undefined,
    }));
  }

  if (divisionId !== 'beginner') {
    return assignRoomsToMatches(matches, ['Room 1']).map((m) => ({ ...m, timeSlot }));
  }

  const realIndices: number[] = [];
  matches.forEach((m, idx) => {
    if (m.blackId) realIndices.push(idx);
  });
  const totalPlayable = realIndices.length;
  const posByMatchIdx = new Map<number, number>();
  realIndices.forEach((mIdx, pos) => posByMatchIdx.set(mIdx, pos));

  return matches.map((m, idx) => {
    const pos = posByMatchIdx.get(idx);
    if (pos === undefined) {
      return {
        ...m,
        roomIndex: 0,
        roomName: 'Room 1',
        timeSlot,
        groupLabel: undefined,
      };
    }
    if (pos < 12) {
      return {
        ...m,
        roomIndex: 0,
        roomName: 'Room 1',
        timeSlot,
        groupLabel: totalPlayable > 12 ? 'Room 1 (1–12)' : undefined,
      };
    }
    return {
      ...m,
      roomIndex: 1,
      roomName: 'Room 2',
      timeSlot,
      groupLabel: 'Offloaded to Room 2',
    };
  });
}

function buildSeedBracketOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const nextSize = order.length * 2;
    const expanded: number[] = [];
    for (const seed of order) {
      expanded.push(seed, nextSize + 1 - seed);
    }
    order = expanded;
  }
  return order;
}

function getKnockoutRoundMeta(bracketSize: number): { name: string; stage: Round['stage']; slotPrefix: string } {
  if (bracketSize <= 2) return { name: 'Championship Final', stage: 'FINAL', slotPrefix: 'FINAL' };
  if (bracketSize === 4) return { name: 'Semifinals', stage: 'SEMIFINAL', slotPrefix: 'SF' };
  if (bracketSize === 8) return { name: 'Round of 8', stage: 'KNOCKOUT', slotPrefix: 'QF' };
  return { name: `Round of ${bracketSize}`, stage: 'KNOCKOUT', slotPrefix: `R${bracketSize}-` };
}

export function generateInitialKnockoutRound(division: DivisionState): Round | null {
  const allStandings = computeStandings(division);
  const hasElimCheckIn =
    division.elimCheckInFinalized || division.players.some((p) => p.elimCheckedIn !== undefined);

  let standings = hasElimCheckIn
    ? allStandings.filter((r) => r.player.elimCheckedIn === true)
    : allStandings.filter((r) =>
        division.checkInDay2Finalized ? isPresentBothDays(r.player) : isPlayerActive(r.player)
      );

  if (!hasElimCheckIn && division.breakSize >= 2 && division.breakSize < standings.length) {
    standings = standings.slice(0, division.breakSize);
  }

  if (standings.length < 2) return null;

  const roundNum = division.rounds.length + 1;

  // Beginner live Elimination Check-In pairs ALL checked-in players top-vs-bottom on Day 1
  if (division.id === 'beginner' && hasElimCheckIn) {
    const C = standings.length;
    const matches: Match[] = [];

    if (C === 2) {
      matches.push({
        id: `${division.id}-ko-final`,
        boardNumber: 1,
        boardLabel: `${division.boardPrefix}1`,
        roomIndex: 0,
        roomName: 'Room 1',
        whiteId: standings[0].player.id,
        blackId: standings[1].player.id,
        whiteSeed: standings[0].rank,
        blackSeed: standings[1].rank,
        result: 'PENDING',
        stage: 'FINAL',
        knockoutRoundSize: 2,
        knockoutSlot: 'FINAL',
      });
    } else if (C === 4) {
      matches.push(
        {
          id: `${division.id}-ko-sf1`,
          boardNumber: 1,
          boardLabel: `${division.boardPrefix}1`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: standings[0].player.id,
          blackId: standings[3].player.id,
          whiteSeed: standings[0].rank,
          blackSeed: standings[3].rank,
          result: 'PENDING',
          stage: 'SEMIFINAL',
          knockoutRoundSize: 4,
          knockoutSlot: 'SF1',
        },
        {
          id: `${division.id}-ko-sf2`,
          boardNumber: 2,
          boardLabel: `${division.boardPrefix}2`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: standings[1].player.id,
          blackId: standings[2].player.id,
          whiteSeed: standings[1].rank,
          blackSeed: standings[2].rank,
          result: 'PENDING',
          stage: 'SEMIFINAL',
          knockoutRoundSize: 4,
          knockoutSlot: 'SF2',
        }
      );
    } else if (C === 3) {
      matches.push(
        {
          id: `${division.id}-ko-sf1`,
          boardNumber: 1,
          boardLabel: `${division.boardPrefix}1`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: standings[1].player.id,
          blackId: standings[2].player.id,
          whiteSeed: standings[1].rank,
          blackSeed: standings[2].rank,
          result: 'PENDING',
          stage: 'SEMIFINAL',
          knockoutRoundSize: 4,
          knockoutSlot: 'SF1',
        },
        {
          id: `${division.id}-ko-sf2`,
          boardNumber: 2,
          boardLabel: `${division.boardPrefix}2`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: standings[0].player.id,
          blackId: null,
          whiteSeed: standings[0].rank,
          result: 'BYE',
          stage: 'SEMIFINAL',
          knockoutRoundSize: 4,
          knockoutSlot: 'SF2',
          lastResultAt: Date.now(),
        }
      );
    } else {
      const hasBye = C % 2 === 1;
      const pool = hasBye ? standings.slice(1) : standings;
      const half = pool.length / 2;

      for (let i = 0; i < half; i++) {
        const wEntry = pool[i];
        const bEntry = pool[pool.length - 1 - i];
        const wSeed = wEntry.rank;
        const bSeed = bEntry.rank;
        const boardNum = matches.length + 1;
        const slot = `R1-${boardNum}`;
        matches.push({
          id: `${division.id}-ko-d1-${slot.toLowerCase()}`,
          boardNumber: boardNum,
          boardLabel: `${division.boardPrefix}${boardNum}`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: wEntry.player.id,
          blackId: bEntry.player.id,
          whiteSeed: wSeed,
          blackSeed: bSeed,
          result: 'PENDING',
          stage: 'KNOCKOUT',
          knockoutRoundSize: C,
          knockoutSlot: slot,
        });
      }

      if (hasBye) {
        const boardNum = matches.length + 1;
        const slot = `R1-${boardNum}`;
        matches.push({
          id: `${division.id}-ko-d1-${slot.toLowerCase()}`,
          boardNumber: boardNum,
          boardLabel: `${division.boardPrefix}${boardNum}`,
          roomIndex: 0,
          roomName: 'Room 1',
          whiteId: standings[0].player.id,
          blackId: null,
          whiteSeed: standings[0].rank,
          result: 'BYE',
          stage: 'KNOCKOUT',
          knockoutRoundSize: C,
          knockoutSlot: slot,
          lastResultAt: Date.now(),
        });
      }
    }

    const roundStage: Round['stage'] = C === 2 ? 'FINAL' : C <= 4 ? 'SEMIFINAL' : 'KNOCKOUT';
    const roundName =
      C === 2
        ? 'Championship Final'
        : C <= 4
          ? 'Semifinals'
          : C === 8 || C === 16 || C === 32 || C === 64
            ? `Round of ${C}`
            : `Elimination Round 1 (${C} Players)`;

    return {
      id: `${division.id}-ko-d1`,
      number: roundNum,
      name: roundName,
      stage: roundStage,
      elimDay: 1,
      elimTimeSlot: C <= 24 ? '12:30' : 'SPLIT',
      matches: assignDay1BeginnerRoomsAndTimes(matches, C),
      createdAt: Date.now(),
    };
  }

  let bracketSize = 2;
  while (bracketSize < standings.length) {
    bracketSize *= 2;
  }

  const { name, stage, slotPrefix } = getKnockoutRoundMeta(bracketSize);
  const seedOrder = buildSeedBracketOrder(bracketSize);
  const matches: Match[] = [];

  for (let i = 0; i < seedOrder.length; i += 2) {
    const seedA = seedOrder[i];
    const seedB = seedOrder[i + 1];
    const playerA = standings[seedA - 1];
    const playerB = standings[seedB - 1];
    if (!playerA && !playerB) continue;

    const boardNum = matches.length + 1;
    const slot = bracketSize <= 2 ? 'FINAL' : `${slotPrefix}${boardNum}`;
    if (playerA && playerB) {
      matches.push({
        id: `${division.id}-ko-${slot.toLowerCase()}`,
        boardNumber: boardNum,
        boardLabel: `${division.boardPrefix}${boardNum}`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: playerA.player.id,
        blackId: playerB.player.id,
        whiteSeed: playerA.rank,
        blackSeed: playerB.rank,
        result: 'PENDING',
        stage,
        knockoutRoundSize: bracketSize,
        knockoutSlot: slot,
      });
    } else {
      const byeEntry = playerA ?? playerB!;
      const byeSeed = byeEntry.rank;
      matches.push({
        id: `${division.id}-ko-${slot.toLowerCase()}`,
        boardNumber: boardNum,
        boardLabel: `${division.boardPrefix}${boardNum}`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: byeEntry.player.id,
        blackId: null,
        whiteSeed: byeSeed,
        result: 'BYE',
        stage,
        knockoutRoundSize: bracketSize,
        knockoutSlot: slot,
        lastResultAt: Date.now(),
      });
    }
  }

  const assignedMatches =
    division.id === 'expert'
      ? assignDay2PlusRoomsAndTime(matches, 'expert', '12:30')
      : division.id === 'beginner'
        ? assignDay1BeginnerRoomsAndTimes(matches, standings.length)
        : assignRoomsToMatches(matches, ['Room 1']);

  return {
    id: `${division.id}-ko-${bracketSize}`,
    number: roundNum,
    name,
    stage,
    elimDay: 1,
    elimTimeSlot: '12:30',
    matches: assignedMatches,
    createdAt: Date.now(),
  };
}

export function generateSemifinalRound(division: DivisionState): Round | null {
  return generateInitialKnockoutRound({
    ...division,
    breakSize: Math.min(4, division.players.filter(isPlayerActive).length >= 4 ? 4 : 2),
  });
}

export function resolveMatchWinnerLoser(
  match: Match
): { winnerId: string | null; winnerSeed?: number; loserId: string | null; loserSeed?: number } {
  if (match.result === 'BYE' || !match.blackId) {
    return {
      winnerId: match.whiteId,
      winnerSeed: match.whiteSeed,
      loserId: null,
    };
  }
  if (match.result === 'W_WIN' || match.result === 'W_TB' || match.result === 'W_FORFEIT_WIN') {
    return {
      winnerId: match.whiteId,
      winnerSeed: match.whiteSeed,
      loserId: match.blackId,
      loserSeed: match.blackSeed,
    };
  }
  if (match.result === 'B_WIN' || match.result === 'B_TB' || match.result === 'B_FORFEIT_WIN') {
    return {
      winnerId: match.blackId,
      winnerSeed: match.blackSeed,
      loserId: match.whiteId,
      loserSeed: match.whiteSeed,
    };
  }
  return { winnerId: null, loserId: null };
}

export function generateEliminationRoundForSlot(
  division: DivisionState,
  elimDay: number,
  timeSlot: '12:30' | '12:40'
): Round | null {
  const koRounds = getKnockoutRounds(division);
  if (koRounds.length === 0) return null;

  const latest = koRounds[koRounds.length - 1];
  if (!isRoundCompleted(latest) || latest.stage === 'FINAL') return null;

  if (latest.stage === 'SEMIFINAL') {
    const sf1 = latest.matches.find((m) => m.knockoutSlot === 'SF1') ?? latest.matches[0];
    const sf2 = latest.matches.find((m) => m.knockoutSlot === 'SF2') ?? latest.matches[1];
    if (!sf1 || !sf2) return null;

    const r1 = resolveMatchWinnerLoser(sf1);
    const r2 = resolveMatchWinnerLoser(sf2);
    if (!r1.winnerId || !r2.winnerId) return null;

    const roundNum = division.rounds.length + 1;
    const matches: Match[] = [
      {
        id: `${division.id}-ko-final`,
        boardNumber: 1,
        boardLabel: `${division.boardPrefix}1`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: r1.winnerId,
        blackId: r2.winnerId,
        whiteSeed: r1.winnerSeed,
        blackSeed: r2.winnerSeed,
        result: 'PENDING',
        stage: 'FINAL',
        knockoutRoundSize: 2,
        knockoutSlot: 'FINAL',
      },
    ];

    if (r1.loserId && r2.loserId) {
      matches.push({
        id: `${division.id}-ko-third`,
        boardNumber: 2,
        boardLabel: `${division.boardPrefix}2`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: r1.loserId,
        blackId: r2.loserId,
        whiteSeed: r1.loserSeed,
        blackSeed: r2.loserSeed,
        result: 'PENDING',
        stage: 'FINAL',
        knockoutRoundSize: 2,
        knockoutSlot: 'THIRD_PLACE',
      });
    }

    return {
      id: `${division.id}-final`,
      number: roundNum,
      name: 'Championship & 3rd Place',
      stage: 'FINAL',
      elimDay,
      elimTimeSlot: timeSlot,
      matches: assignDay2PlusRoomsAndTime(matches, division.id, timeSlot),
      createdAt: Date.now(),
    };
  }

  // Advance winners of KNOCKOUT sorted by standing rank (best vs worst, 2nd best vs 2nd worst, etc.)
  const rawWinners = latest.matches.map(resolveMatchWinnerLoser);
  if (rawWinners.some((w) => !w.winnerId)) return null;

  const standings = computeStandings(division);
  const rankMap = new Map(standings.map((s) => [s.player.id, s.rank]));

  const advancing = rawWinners
    .map((w) => ({
      playerId: w.winnerId!,
      seed: rankMap.get(w.winnerId!) ?? w.winnerSeed ?? 9999,
    }))
    .sort((a, b) => a.seed - b.seed);

  const K = advancing.length;
  const roundNum = division.rounds.length + 1;
  const matches: Match[] = [];

  if (K === 2) {
    matches.push({
      id: `${division.id}-ko-final`,
      boardNumber: 1,
      boardLabel: `${division.boardPrefix}1`,
      roomIndex: division.id === 'expert' ? 1 : 0,
      roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
      whiteId: advancing[0].playerId,
      blackId: advancing[1].playerId,
      whiteSeed: advancing[0].seed,
      blackSeed: advancing[1].seed,
      result: 'PENDING',
      stage: 'FINAL',
      knockoutRoundSize: 2,
      knockoutSlot: 'FINAL',
    });

    return {
      id: `${division.id}-final`,
      number: roundNum,
      name: 'Championship Final',
      stage: 'FINAL',
      elimDay,
      elimTimeSlot: timeSlot,
      matches: assignDay2PlusRoomsAndTime(matches, division.id, timeSlot),
      createdAt: Date.now(),
    };
  }

  const priorByes = countPriorElimByes(division);
  const pickByeIndex = (list: typeof advancing): number => {
    let bestIdx = 0;
    for (let i = 1; i < list.length; i++) {
      const bCur = priorByes.get(list[i].playerId) ?? 0;
      const bBest = priorByes.get(list[bestIdx].playerId) ?? 0;
      if (bCur < bBest || (bCur === bBest && list[i].seed < list[bestIdx].seed)) {
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  if (K === 4) {
    matches.push(
      {
        id: `${division.id}-ko-sf1`,
        boardNumber: 1,
        boardLabel: `${division.boardPrefix}1`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: advancing[0].playerId,
        blackId: advancing[3].playerId,
        whiteSeed: advancing[0].seed,
        blackSeed: advancing[3].seed,
        result: 'PENDING',
        stage: 'SEMIFINAL',
        knockoutRoundSize: 4,
        knockoutSlot: 'SF1',
      },
      {
        id: `${division.id}-ko-sf2`,
        boardNumber: 2,
        boardLabel: `${division.boardPrefix}2`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: advancing[1].playerId,
        blackId: advancing[2].playerId,
        whiteSeed: advancing[1].seed,
        blackSeed: advancing[2].seed,
        result: 'PENDING',
        stage: 'SEMIFINAL',
        knockoutRoundSize: 4,
        knockoutSlot: 'SF2',
      }
    );

    return {
      id: `${division.id}-ko-4`,
      number: roundNum,
      name: 'Semifinals',
      stage: 'SEMIFINAL',
      elimDay,
      elimTimeSlot: timeSlot,
      matches: assignDay2PlusRoomsAndTime(matches, division.id, timeSlot),
      createdAt: Date.now(),
    };
  }

  if (K === 3) {
    const byeIdx = pickByeIndex(advancing);
    const byePlayer = advancing[byeIdx];
    const pair = advancing.filter((_, idx) => idx !== byeIdx);
    matches.push(
      {
        id: `${division.id}-ko-sf1`,
        boardNumber: 1,
        boardLabel: `${division.boardPrefix}1`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: pair[0].playerId,
        blackId: pair[1].playerId,
        whiteSeed: pair[0].seed,
        blackSeed: pair[1].seed,
        result: 'PENDING',
        stage: 'SEMIFINAL',
        knockoutRoundSize: 4,
        knockoutSlot: 'SF1',
      },
      {
        id: `${division.id}-ko-sf2`,
        boardNumber: 2,
        boardLabel: `${division.boardPrefix}2`,
        roomIndex: division.id === 'expert' ? 1 : 0,
        roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
        whiteId: byePlayer.playerId,
        blackId: null,
        whiteSeed: byePlayer.seed,
        result: 'BYE',
        stage: 'SEMIFINAL',
        knockoutRoundSize: 4,
        knockoutSlot: 'SF2',
        lastResultAt: Date.now(),
      }
    );

    return {
      id: `${division.id}-ko-4`,
      number: roundNum,
      name: 'Semifinals',
      stage: 'SEMIFINAL',
      elimDay,
      elimTimeSlot: timeSlot,
      matches: assignDay2PlusRoomsAndTime(matches, division.id, timeSlot),
      createdAt: Date.now(),
    };
  }

  // K > 4: pair top-vs-bottom, with at most 1 BYE if K is odd
  let byeEntry: (typeof advancing)[number] | null = null;
  let pool = advancing;
  if (K % 2 === 1) {
    const byeIdx = pickByeIndex(advancing);
    byeEntry = advancing[byeIdx];
    pool = advancing.filter((_, idx) => idx !== byeIdx);
  }

  const slotPrefix = K === 8 ? 'QF' : `R${K}-`;
  const half = pool.length / 2;
  for (let i = 0; i < half; i++) {
    const w = pool[i];
    const b = pool[pool.length - 1 - i];
    const boardNum = matches.length + 1;
    const slot = `${slotPrefix}${boardNum}`;
    matches.push({
      id: `${division.id}-ko-d${elimDay}-${timeSlot.replace(':', '')}-${slot.toLowerCase()}`,
      boardNumber: boardNum,
      boardLabel: `${division.boardPrefix}${boardNum}`,
      roomIndex: division.id === 'expert' ? 1 : 0,
      roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
      whiteId: w.playerId,
      blackId: b.playerId,
      whiteSeed: w.seed,
      blackSeed: b.seed,
      result: 'PENDING',
      stage: 'KNOCKOUT',
      knockoutRoundSize: K,
      knockoutSlot: slot,
    });
  }

  if (byeEntry) {
    const boardNum = matches.length + 1;
    const slot = `${slotPrefix}${boardNum}`;
    matches.push({
      id: `${division.id}-ko-d${elimDay}-${timeSlot.replace(':', '')}-${slot.toLowerCase()}`,
      boardNumber: boardNum,
      boardLabel: `${division.boardPrefix}${boardNum}`,
      roomIndex: division.id === 'expert' ? 1 : 0,
      roomName: division.id === 'expert' ? 'Room 2' : 'Room 1',
      whiteId: byeEntry.playerId,
      blackId: null,
      whiteSeed: byeEntry.seed,
      result: 'BYE',
      stage: 'KNOCKOUT',
      knockoutRoundSize: K,
      knockoutSlot: slot,
      lastResultAt: Date.now(),
    });
  }

  const roundName =
    K === 8
      ? 'Round of 8'
      : K === 16
        ? 'Round of 16'
        : K === 32
          ? 'Round of 32'
          : `Elimination Round ${koRounds.length + 1} (${K} Players)`;

  return {
    id: `${division.id}-ko-d${elimDay}-${timeSlot.replace(':', '')}-${koRounds.length + 1}`,
    number: roundNum,
    name: roundName,
    stage: 'KNOCKOUT',
    elimDay,
    elimTimeSlot: timeSlot,
    matches: assignDay2PlusRoomsAndTime(matches, division.id, timeSlot),
    createdAt: Date.now(),
  };
}

export function generateNextKnockoutRound(division: DivisionState): Round | null {
  const koRounds = getKnockoutRounds(division);
  if (koRounds.length === 0) {
    return generateInitialKnockoutRound(division);
  }
  const latest = koRounds[koRounds.length - 1];
  return generateEliminationRoundForSlot(division, (latest.elimDay ?? 1) + 1, '12:30');
}

export function generateFinalRound(division: DivisionState): Round | null {
  const sfRound = division.rounds.find((r) => r.stage === 'SEMIFINAL');
  if (!sfRound || !isRoundCompleted(sfRound)) return null;
  return generateEliminationRoundForSlot(division, (sfRound.elimDay ?? 1) + 1, '12:30');
}

export function computePodium(division: DivisionState): PodiumSlots {
  const playerMap = new Map(division.players.map((p) => [p.id, p]));
  const finalRound = division.rounds.find((r) => r.stage === 'FINAL');
  if (!finalRound) {
    return { first: null, second: null, third: null, fourth: null, complete: false };
  }

  const finalMatch = finalRound.matches.find((m) => m.knockoutSlot === 'FINAL');
  const thirdMatch = finalRound.matches.find((m) => m.knockoutSlot === 'THIRD_PLACE');

  const fRes = finalMatch ? resolveMatchWinnerLoser(finalMatch) : { winnerId: null, loserId: null };
  const tRes = thirdMatch ? resolveMatchWinnerLoser(thirdMatch) : { winnerId: null, loserId: null };

  const first = fRes.winnerId ? playerMap.get(fRes.winnerId) ?? null : null;
  const second = fRes.loserId ? playerMap.get(fRes.loserId) ?? null : null;
  let third = tRes.winnerId ? playerMap.get(tRes.winnerId) ?? null : null;
  const fourth = tRes.loserId ? playerMap.get(tRes.loserId) ?? null : null;

  if (!thirdMatch && !third) {
    const sfRound = division.rounds.find((r) => r.stage === 'SEMIFINAL');
    if (sfRound) {
      for (const m of sfRound.matches) {
        const res = resolveMatchWinnerLoser(m);
        if (res.loserId) {
          third = playerMap.get(res.loserId) ?? null;
          break;
        }
      }
    }
  }

  return {
    first,
    second,
    third,
    fourth,
    complete: Boolean(first && second && (!thirdMatch || third)),
  };
}

export function applyMatchResultWithRules(
  division: DivisionState,
  roundId: string,
  matchId: string,
  result: MatchResult
): DivisionState {
  const targetRound = division.rounds.find((r) => r.id === roundId);
  if (!targetRound) return division;

  const targetMatch = targetRound.matches.find((m) => m.id === matchId);
  if (!targetMatch) return division;

  const now = Date.now();
  const updatedRounds = division.rounds.map((r) => {
    if (r.id !== roundId) return r;
    return {
      ...r,
      matches: r.matches.map((m) =>
        m.id === matchId
          ? {
              ...m,
              result,
              lastResultAt: result === 'PENDING' ? undefined : now,
            }
          : m
      ),
    };
  });

  let updatedPlayers = division.players;

  // Proposal §6: Round 1 late forfeit automatically removes forfeiting player from subsequent pairings
  if (targetRound.stage === 'PRELIM' && targetRound.number === 1) {
    const forfeitedIds = new Set<string>();
    if (result === 'W_FORFEIT_WIN' && targetMatch.blackId) {
      forfeitedIds.add(targetMatch.blackId);
    } else if (result === 'B_FORFEIT_WIN') {
      forfeitedIds.add(targetMatch.whiteId);
    } else if (result === 'DOUBLE_FORFEIT') {
      forfeitedIds.add(targetMatch.whiteId);
      if (targetMatch.blackId) forfeitedIds.add(targetMatch.blackId);
    }

    if (forfeitedIds.size > 0) {
      updatedPlayers = division.players.map((p) =>
        forfeitedIds.has(p.id)
          ? { ...p, withdrawn: true, withdrawReason: 'R1 Late Forfeit' }
          : p
      );
    }
  }

  return {
    ...division,
    players: updatedPlayers,
    rounds: updatedRounds,
  };
}

export function createEmptyDivision(id: DivisionId): DivisionState {
  if (id === 'expert') {
    return {
      id: 'expert',
      name: 'Expert Division',
      zoneLabel: 'Zone A',
      boardPrefix: 'A',
      rooms: ['Room 1'],
      format: 'swiss',
      swissRoundCount: 3,
      checkInFinalized: false,
      checkInDay2Finalized: false,
      finalizedCheckInRounds: [],
      breakSize: 0,
      players: [],
      rounds: [],
      tiebreakOverrides: [],
    };
  }
  if (id === 'lateCheckIn') {
    return {
      id: 'lateCheckIn',
      name: 'Late Check-In',
      zoneLabel: 'Late Entry',
      boardPrefix: 'L',
      rooms: ['Late Check-In'],
      format: 'swiss',
      swissRoundCount: 3,
      checkInFinalized: false,
      checkInDay2Finalized: false,
      finalizedCheckInRounds: [],
      breakSize: 0,
      players: [],
      rounds: [],
      tiebreakOverrides: [],
    };
  }
  return {
    id: 'beginner',
    name: 'Beginner Division',
    zoneLabel: 'Zone B',
    boardPrefix: 'B',
    rooms: ['Room 1', 'Room 2'],
    format: 'swiss',
    swissRoundCount: 3,
    checkInFinalized: false,
    checkInDay2Finalized: false,
    finalizedCheckInRounds: [],
    breakSize: 0,
    players: [],
    rounds: [],
    tiebreakOverrides: [],
  };
}

const LATE_CHECK_IN_ROSTER: Array<[string, string]> = [
  ['褚弘扬', '6-6'],
  ['Yan', '6-7'],
  ['Ian', '6-7'],
  ['George', '6-7'],
  ['Elaine', '6-7'],
  ['Dora', '6-2'],
  ['On Lee', '6-2'],
  ['Max', '6-2'],
  ['Lucas', '6-13'],
  ['Shawn', '6-8'],
  ['Tanzy', '6-12'],
];

export function createDefaultLateCheckInDivision(): DivisionState {
  const base = createEmptyDivision('lateCheckIn');
  return {
    ...base,
    players: LATE_CHECK_IN_ROSTER.map(([name, classRoom], idx) => ({
      id: `lateCheckIn-p${idx + 1}`,
      name,
      classRoom,
      division: 'lateCheckIn',
      seed: idx + 1,
      checkedIn: false,
      checkedInDay2: false,
      roundCheckIn: { 1: false, 2: false, 3: false, 4: false },
      assignedRoom: 'Late Check-In',
      withdrawn: false,
    })),
  };
}

export function matchesBoardFilter(
  boardLabel: string,
  boardNumber: number,
  filterText: string | undefined
): boolean {
  const raw = (filterText ?? '').trim();
  if (!raw) return true;

  const labelUpper = boardLabel.trim().toUpperCase();
  const tokens = raw
    .split(/[\s,]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;

  for (const tok of tokens) {
    // Range with prefix, e.g. B1-B12 or B1-12
    const prefixRange = tok.match(/^([A-Z]+)(\d+)[-–](?:[A-Z]+)?(\d+)$/);
    if (prefixRange) {
      const [, prefix, startStr, endStr] = prefixRange;
      const start = Math.min(Number(startStr), Number(endStr));
      const end = Math.max(Number(startStr), Number(endStr));
      if (labelUpper.startsWith(prefix) && boardNumber >= start && boardNumber <= end) {
        return true;
      }
      continue;
    }

    // Numeric range, e.g. 1-12
    const numRange = tok.match(/^(\d+)[-–](\d+)$/);
    if (numRange) {
      const start = Math.min(Number(numRange[1]), Number(numRange[2]));
      const end = Math.max(Number(numRange[1]), Number(numRange[2]));
      if (boardNumber >= start && boardNumber <= end) {
        return true;
      }
      continue;
    }

    // Exact numeric board, e.g. 5
    if (/^\d+$/.test(tok)) {
      if (boardNumber === Number(tok)) return true;
      continue;
    }

    // Exact label, e.g. B5 or A1
    if (labelUpper === tok) return true;
  }

  return false;
}
