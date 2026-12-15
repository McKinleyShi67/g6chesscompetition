import { describe, expect, it } from 'vitest';
import type { DivisionState, Player } from '../types/tournament';
import {
  applyMatchResultWithRules,
  balanceRoomsAcrossDivisions,
  computeBreakSize,
  computePodium,
  computeStandings,
  createDefaultLateCheckInDivision,
  createEmptyDivision,
  finalizeBothRound1CheckIn,
  finalizeCheckIn,
  finalizeDay2CheckIn,
  finalizeRoundCheckIn,
  generateEliminationRoundForSlot,
  generateFinalRound,
  generateInitialKnockoutRound,
  generateNextKnockoutRound,
  generateNextPrelimRound,
  generateSemifinalRound,
  matchesBoardFilter,
} from './engine';

function makePlayers(count: number, division: 'expert' | 'beginner' = 'expert'): Player[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${division}-p${i + 1}`,
    name: `Player ${i + 1}`,
    classRoom: `6-${(i % 6) + 1}`,
    division,
    seed: i + 1,
    checkedIn: true,
    checkedInDay2: true,
    withdrawn: false,
  }));
}

describe('G6 Chess Tournament Engine', () => {
  it('runs 4 Swiss rounds for 16 players with 2-1-0 scoring and zero repeat opponents', () => {
    let div: DivisionState = {
      ...createEmptyDivision('expert'),
      players: makePlayers(16, 'expert'),
    };

    const seenPairs = new Set<string>();

    for (let r = 1; r <= 4; r++) {
      const round = generateNextPrelimRound(div);
      expect(round).not.toBeNull();
      expect(round!.matches).toHaveLength(8);
      div = { ...div, rounds: [...div.rounds, round!] };

      for (const m of round!.matches) {
        expect(m.blackId).not.toBeNull();
        const key = [m.whiteId, m.blackId!].sort().join('::');
        expect(seenPairs.has(key)).toBe(false);
        seenPairs.add(key);

        // Alternate outcomes deterministically
        const res = m.boardNumber % 3 === 0 ? 'DRAW' : m.boardNumber % 2 === 0 ? 'B_WIN' : 'W_WIN';
        div = applyMatchResultWithRules(div, round!.id, m.id, res);
      }
    }

    const standings = computeStandings(div);
    expect(standings).toHaveLength(16);
    // Total points across 32 games * 2 pts/game = 64
    const totalPts = standings.reduce((sum, s) => sum + s.points, 0);
    expect(totalPts).toBe(64);

    // Ensure Buchholz and Progressive are computed and sorted descending
    for (let i = 0; i < standings.length - 1; i++) {
      const a = standings[i];
      const b = standings[i + 1];
      if (a.points === b.points && a.buchholz === b.buchholz) {
        expect(a.progressive).toBeGreaterThanOrEqual(b.progressive);
      } else if (a.points === b.points) {
        expect(a.buchholz).toBeGreaterThanOrEqual(b.buchholz);
      } else {
        expect(a.points).toBeGreaterThan(b.points);
      }
    }
  });

  it('awards +2 BYE to lowest-ranked player without repeat byes on odd player counts', () => {
    let div: DivisionState = {
      ...createEmptyDivision('beginner'),
      players: makePlayers(13, 'beginner'),
    };

    const byeRecipients: string[] = [];

    for (let r = 1; r <= 4; r++) {
      const round = generateNextPrelimRound(div)!;
      expect(round.matches).toHaveLength(7); // 6 boards + 1 BYE
      const byeMatch = round.matches.find((m) => m.blackId === null);
      expect(byeMatch).toBeDefined();
      expect(byeMatch!.result).toBe('BYE');
      expect(byeRecipients).not.toContain(byeMatch!.whiteId);
      byeRecipients.push(byeMatch!.whiteId);

      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        if (m.blackId) {
          div = applyMatchResultWithRules(div, round.id, m.id, 'W_WIN');
        }
      }
    }

    expect(new Set(byeRecipients).size).toBe(4);
  });

  it('auto-withdraws Round 1 forfeiting players from Round 2 pairings (Proposal §6)', () => {
    let div: DivisionState = {
      ...createEmptyDivision('expert'),
      players: makePlayers(8, 'expert'),
    };

    const r1 = generateNextPrelimRound(div)!;
    div = { ...div, rounds: [r1] };

    const forfeitedPlayerId = r1.matches[0].blackId!;
    div = applyMatchResultWithRules(div, r1.id, r1.matches[0].id, 'W_FORFEIT_WIN');
    for (let i = 1; i < r1.matches.length; i++) {
      div = applyMatchResultWithRules(div, r1.id, r1.matches[i].id, 'W_WIN');
    }

    const withdrawnPlayer = div.players.find((p) => p.id === forfeitedPlayerId)!;
    expect(withdrawnPlayer.withdrawn).toBe(true);

    const r2 = generateNextPrelimRound(div)!;
    const allIdsInR2 = r2.matches.flatMap((m) => [m.whiteId, m.blackId].filter(Boolean));
    expect(allIdsInR2).not.toContain(forfeitedPlayerId);
  });

  it('supports Single Round-Robin for small divisions (<12 players)', () => {
    let div: DivisionState = {
      ...createEmptyDivision('beginner'),
      format: 'round-robin',
      players: makePlayers(6, 'beginner'),
    };

    const paired = new Set<string>();
    for (let r = 1; r <= 5; r++) {
      const round = generateNextPrelimRound(div)!;
      expect(round.matches).toHaveLength(3);
      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        const key = [m.whiteId, m.blackId!].sort().join('::');
        expect(paired.has(key)).toBe(false);
        paired.add(key);
        div = applyMatchResultWithRules(div, round.id, m.id, 'DRAW');
      }
    }
    expect(paired.size).toBe(15); // 6 choose 2
  });

  it('advances Top 4 to Semifinals (#1v#4, #2v#3), supports 3m Blitz TB, and populates Podium', () => {
    let div: DivisionState = {
      ...createEmptyDivision('expert'),
      players: makePlayers(12, 'expert'),
    };

    for (let r = 1; r <= 4; r++) {
      const round = generateNextPrelimRound(div)!;
      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        div = applyMatchResultWithRules(div, round.id, m.id, 'W_WIN');
      }
    }

    const standings = computeStandings(div);
    const sf = generateSemifinalRound(div)!;
    expect(sf.matches).toHaveLength(2);
    expect(sf.matches[0].whiteId).toBe(standings[0].player.id);
    expect(sf.matches[0].blackId).toBe(standings[3].player.id);
    expect(sf.matches[1].whiteId).toBe(standings[1].player.id);
    expect(sf.matches[1].blackId).toBe(standings[2].player.id);

    div = { ...div, rounds: [...div.rounds, sf] };
    div = applyMatchResultWithRules(div, sf.id, sf.matches[0].id, 'W_WIN');
    div = applyMatchResultWithRules(div, sf.id, sf.matches[1].id, 'B_TB'); // #3 upsets #2 in 3m blitz

    const fin = generateFinalRound(div)!;
    expect(fin.matches).toHaveLength(2);
    // Final: #1 vs #3
    expect(fin.matches[0].whiteId).toBe(standings[0].player.id);
    expect(fin.matches[0].blackId).toBe(standings[2].player.id);
    // 3rd Place: #4 vs #2
    expect(fin.matches[1].whiteId).toBe(standings[3].player.id);
    expect(fin.matches[1].blackId).toBe(standings[1].player.id);

    div = { ...div, rounds: [...div.rounds, fin] };
    div = applyMatchResultWithRules(div, fin.id, fin.matches[0].id, 'W_TB');
    div = applyMatchResultWithRules(div, fin.id, fin.matches[1].id, 'B_WIN');

    const podium = computePodium(div);
    expect(podium.complete).toBe(true);
    expect(podium.first?.id).toBe(standings[0].player.id);
    expect(podium.second?.id).toBe(standings[2].player.id);
    expect(podium.third?.id).toBe(standings[1].player.id);
    expect(podium.fourth?.id).toBe(standings[3].player.id);
  });

  it('computes ~35% power-of-2 break size, splits matches into 2 rooms, and runs QF -> SF -> Final for 24 checked-in players', () => {
    expect(computeBreakSize(6)).toBe(2);
    expect(computeBreakSize(12)).toBe(4);
    expect(computeBreakSize(16)).toBe(4);
    expect(computeBreakSize(20)).toBe(8);
    expect(computeBreakSize(24)).toBe(8);
    expect(computeBreakSize(48)).toBe(16);

    const players = makePlayers(26, 'expert').map((p, idx) => ({
      ...p,
      checkedIn: idx < 24, // 24 checked in, 2 absent
    }));

    let div: DivisionState = finalizeCheckIn({
      ...createEmptyDivision('expert'),
      players,
    });

    expect(div.breakSize).toBe(8);
    expect(div.players.filter((p) => !p.withdrawn)).toHaveLength(24);

    for (let r = 1; r <= 4; r++) {
      const round = generateNextPrelimRound(div)!;
      expect(round.matches).toHaveLength(12);
      // Expert is in 1 room (Room 1)
      expect(round.matches.every((m) => m.roomName === 'Room 1')).toBe(true);
      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        div = applyMatchResultWithRules(div, round.id, m.id, 'W_WIN');
      }
    }

    // Beginner splits evenly into Room 1 & Room 2 when standalone
    const bDiv = finalizeCheckIn({
      ...createEmptyDivision('beginner'),
      players: makePlayers(16, 'beginner'),
    });
    const bR1 = generateNextPrelimRound(bDiv)!;
    expect(bR1.matches.filter((m) => m.roomName === 'Room 1')).toHaveLength(4);
    expect(bR1.matches.filter((m) => m.roomName === 'Room 2')).toHaveLength(4);

    const qf = generateInitialKnockoutRound(div)!;
    expect(qf.stage).toBe('KNOCKOUT');
    expect(qf.name).toBe('Round of 8');
    expect(qf.matches).toHaveLength(4);
    div = { ...div, rounds: [...div.rounds, qf] };
    for (const m of qf.matches) {
      div = applyMatchResultWithRules(div, qf.id, m.id, 'W_WIN');
    }

    const sf = generateNextKnockoutRound(div)!;
    expect(sf.stage).toBe('SEMIFINAL');
    expect(sf.matches).toHaveLength(2);
    div = { ...div, rounds: [...div.rounds, sf] };
    for (const m of sf.matches) {
      div = applyMatchResultWithRules(div, sf.id, m.id, 'W_WIN');
    }

    const fin = generateNextKnockoutRound(div)!;
    expect(fin.stage).toBe('FINAL');
    expect(fin.matches).toHaveLength(2);
  });

  it('requires Day 2 check-in before Round 3 and only breaks players present both days', () => {
    const players = makePlayers(16, 'beginner');
    let div: DivisionState = finalizeCheckIn({
      ...createEmptyDivision('beginner'),
      players,
    });

    // Day 1: Rounds 1 & 2
    for (let r = 1; r <= 2; r++) {
      const round = generateNextPrelimRound(div)!;
      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        div = applyMatchResultWithRules(div, round.id, m.id, 'W_WIN');
      }
    }

    // Day 2 check-in: 4 players absent on Day 2 (including top seed p1)
    div = {
      ...div,
      players: div.players.map((p) =>
        ['beginner-p1', 'beginner-p2', 'beginner-p3', 'beginner-p4'].includes(p.id)
          ? { ...p, checkedInDay2: false }
          : { ...p, checkedInDay2: true }
      ),
    };
    div = finalizeDay2CheckIn(div);

    expect(div.checkInDay2Finalized).toBe(true);
    // 12 players present both days -> ~35% power of 2 is 4
    expect(div.breakSize).toBe(4);
    expect(div.players.filter((p) => !p.withdrawn)).toHaveLength(12);

    // Day 2: Rounds 3 & 4 only pair the 12 players present both days (6 boards)
    for (let r = 3; r <= 4; r++) {
      const round = generateNextPrelimRound(div)!;
      expect(round.matches).toHaveLength(6);
      div = { ...div, rounds: [...div.rounds, round] };
      for (const m of round.matches) {
        div = applyMatchResultWithRules(div, round.id, m.id, 'W_WIN');
      }
    }

    const ko = generateInitialKnockoutRound(div)!;
    const koPlayerIds = ko.matches.flatMap((m) => [m.whiteId, m.blackId]);
    expect(koPlayerIds).not.toContain('beginner-p1');
    expect(koPlayerIds).not.toContain('beginner-p2');
    expect(koPlayerIds).not.toContain('beginner-p3');
    expect(koPlayerIds).not.toContain('beginner-p4');
  });

  it('generates all 4 random rounds with exact 2W/2B per player, balances 2 rooms (Experts in Room 1 + Beginners mixed), and handles per-round check-in forfeits', () => {
    const ePlayers = makePlayers(8, 'expert').map((p, idx) => ({
      ...p,
      checkedIn: idx < 6, // 6 checked in (3 boards), 2 absent in R1
      roundCheckIn: { 1: idx < 6, 2: idx < 5, 3: idx < 6, 4: idx < 6 }, // p6 misses R2 but returns R3 & R4
    }));
    const bPlayers = makePlayers(14, 'beginner').map((p) => ({
      ...p,
      checkedIn: true, // 14 checked in (7 boards)
      roundCheckIn: { 1: true, 2: true, 3: true, 4: true },
    }));

    let expert = finalizeRoundCheckIn(
      { ...createEmptyDivision('expert'), swissRoundCount: 4, players: ePlayers },
      1
    );
    let beginner = finalizeRoundCheckIn(
      { ...createEmptyDivision('beginner'), swissRoundCount: 4, players: bPlayers },
      1
    );

    expect(expert.rounds).toHaveLength(4);
    expect(beginner.rounds).toHaveLength(4);

    // R1 absentees (p7, p8) are permanently withdrawn
    expect(expert.players.find((p) => p.id === 'expert-p7')?.withdrawn).toBe(true);
    expect(expert.players.find((p) => p.id === 'expert-p8')?.withdrawn).toBe(true);

    // Every active player gets exact 2 White and 2 Black across the 4 rounds
    const colorCounts = new Map<string, { w: number; b: number }>();
    for (const r of expert.rounds) {
      for (const m of r.matches) {
        if (!m.blackId) continue;
        const w = colorCounts.get(m.whiteId) ?? { w: 0, b: 0 };
        w.w += 1;
        colorCounts.set(m.whiteId, w);
        const b = colorCounts.get(m.blackId) ?? { w: 0, b: 0 };
        b.b += 1;
        colorCounts.set(m.blackId, b);
      }
    }
    for (let i = 1; i <= 6; i++) {
      const c = colorCounts.get(`expert-p${i}`)!;
      expect(c.w).toBe(2);
      expect(c.b).toBe(2);
    }

    // Balance rooms: Expert has 3 boards, Beginner has 7 boards (10 total -> 5 in Room 1, 5 in Room 2)
    const balanced = balanceRoomsAcrossDivisions(expert, beginner);
    expert = balanced.expert;
    beginner = balanced.beginner;

    for (let i = 0; i < 4; i++) {
      expect(expert.rounds[i].matches.every((m) => m.roomName === 'Room 1')).toBe(true);
      expect(beginner.rounds[i].matches.filter((m) => m.roomName === 'Room 1')).toHaveLength(2);
      expect(beginner.rounds[i].matches.filter((m) => m.roomName === 'Room 2')).toHaveLength(5);
    }

    // Round 2 check-in: expert-p6 did not check in for R2 -> immediate forfeit loss in R2 only, still active for R3/R4
    expert = finalizeRoundCheckIn(expert, 2);
    const r2Match = expert.rounds[1].matches.find(
      (m) => m.whiteId === 'expert-p6' || m.blackId === 'expert-p6'
    )!;
    expect(
      r2Match.whiteId === 'expert-p6' ? r2Match.result === 'B_FORFEIT_WIN' : r2Match.result === 'W_FORFEIT_WIN'
    ).toBe(true);
    expect(expert.players.find((p) => p.id === 'expert-p6')?.withdrawn).toBe(false);
  });

  it('keeps every player in the same assigned room across all 4 rounds with equal total people per room', () => {
    const ePlayers = makePlayers(6, 'expert').map((p) => ({
      ...p,
      checkedIn: true,
      roundCheckIn: { 1: true },
    }));
    const bPlayers = makePlayers(14, 'beginner').map((p) => ({
      ...p,
      checkedIn: true,
      roundCheckIn: { 1: true },
    }));

    const { expert, beginner } = finalizeBothRound1CheckIn(
      { ...createEmptyDivision('expert'), players: ePlayers },
      { ...createEmptyDivision('beginner'), players: bPlayers }
    );

    const room1Total =
      expert.players.filter((p) => p.assignedRoom === 'Room 1').length +
      beginner.players.filter((p) => p.assignedRoom === 'Room 1').length;
    const room2Total =
      expert.players.filter((p) => p.assignedRoom === 'Room 2').length +
      beginner.players.filter((p) => p.assignedRoom === 'Room 2').length;

    expect(room1Total).toBe(10);
    expect(room2Total).toBe(10);
    expect(expert.players.every((p) => p.assignedRoom === 'Room 1')).toBe(true);

    // Verify no Beginner ever plays in a different room than their assignedRoom across all 4 rounds
    const bMap = new Map(beginner.players.map((p) => [p.id, p]));
    for (const r of beginner.rounds) {
      for (const m of r.matches) {
        expect(bMap.get(m.whiteId)?.assignedRoom).toBe(m.roomName);
        if (m.blackId) {
          expect(bMap.get(m.blackId)?.assignedRoom).toBe(m.roomName);
        }
      }
    }
  });

  it('creates separate Late Check-In division with all 11 contestants unchecked-in', () => {
    const late = createDefaultLateCheckInDivision();
    expect(late.id).toBe('lateCheckIn');
    expect(late.name).toBe('Late Check-In');
    expect(late.players).toHaveLength(11);
    expect(late.players[0]).toMatchObject({ name: '褚弘扬', classRoom: '6-6', checkedIn: false });
    expect(late.players[10]).toMatchObject({ name: 'Tanzy', classRoom: '6-12', checkedIn: false });
    expect(late.players.every((p) => !p.checkedIn && p.assignedRoom === 'Late Check-In')).toBe(true);
  });

  it('runs multi-day elimination across Room 1 (McKinley) and Room 2 (Michelle) with 12:30/12:40 slots and Room 2 offloading', () => {
    // 1) Day 1 Expert (15 checked in) -> Round of 16 in Room 2 @ 12:30 (7 playable + 1 BYE)
    let expert: DivisionState = {
      ...createEmptyDivision('expert'),
      elimCheckInFinalized: true,
      players: makePlayers(15, 'expert').map((p) => ({ ...p, elimCheckedIn: true })),
    };
    const expD1 = generateInitialKnockoutRound(expert)!;
    expect(expD1.name).toBe('Round of 16');
    expect(expD1.elimDay).toBe(1);
    expect(expD1.elimTimeSlot).toBe('12:30');
    expect(expD1.matches).toHaveLength(8);
    expect(expD1.matches.filter((m) => m.blackId !== null)).toHaveLength(7);
    expect(expD1.matches.filter((m) => m.blackId === null)).toHaveLength(1);
    expect(expD1.matches.every((m) => m.roomName === 'Room 2' && m.timeSlot === '12:30')).toBe(true);
    expert = { ...expert, rounds: [expD1] };
    for (const m of expD1.matches) {
      if (m.blackId) expert = applyMatchResultWithRules(expert, expD1.id, m.id, 'W_WIN');
    }

    // 2) Day 1 Beginner group splits: <=24, 25..48, >48 (77 checked in)
    const beg20 = generateInitialKnockoutRound({
      ...createEmptyDivision('beginner'),
      elimCheckInFinalized: true,
      players: makePlayers(20, 'beginner').map((p) => ({ ...p, elimCheckedIn: true })),
    })!;
    expect(beg20.matches).toHaveLength(10);
    expect(beg20.matches.every((m) => m.roomName === 'Room 1' && m.timeSlot === '12:30')).toBe(true);

    const beg36 = generateInitialKnockoutRound({
      ...createEmptyDivision('beginner'),
      elimCheckInFinalized: true,
      players: makePlayers(36, 'beginner').map((p) => ({ ...p, elimCheckedIn: true })),
    })!;
    expect(beg36.matches).toHaveLength(18);
    expect(beg36.matches.filter((m) => m.roomName === 'Room 1' && m.timeSlot === '12:30')).toHaveLength(9);
    expect(beg36.matches.filter((m) => m.roomName === 'Room 1' && m.timeSlot === '12:40')).toHaveLength(9);

    let beginner: DivisionState = {
      ...createEmptyDivision('beginner'),
      elimCheckInFinalized: true,
      players: makePlayers(77, 'beginner').map((p) => ({ ...p, elimCheckedIn: true })),
    };
    const begD1 = generateInitialKnockoutRound(beginner)!;
    expect(begD1.elimDay).toBe(1);
    expect(begD1.matches.filter((m) => m.blackId !== null)).toHaveLength(38);
    expect(begD1.matches.filter((m) => m.blackId === null)).toHaveLength(1); // 39 winners total
    expect(begD1.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 1' && m.timeSlot === '12:30')).toHaveLength(13);
    expect(begD1.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 1' && m.timeSlot === '12:40')).toHaveLength(13);
    expect(begD1.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 2' && m.timeSlot === '12:40')).toHaveLength(12);
    beginner = { ...beginner, rounds: [begD1] };
    for (const m of begD1.matches) {
      if (m.blackId) beginner = applyMatchResultWithRules(beginner, begD1.id, m.id, 'W_WIN');
    }

    // 3) Day 2 @ 12:30: Beginner 39 winners -> 19 playable (12 in Room 1 + 7 offloaded to Room 2) + 1 BYE; Expert Round of 8 (4 boards in Room 2)
    const begD2_1230 = generateEliminationRoundForSlot(beginner, 2, '12:30')!;
    expect(begD2_1230.elimDay).toBe(2);
    expect(begD2_1230.elimTimeSlot).toBe('12:30');
    expect(begD2_1230.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 1' && m.timeSlot === '12:30')).toHaveLength(12);
    expect(begD2_1230.matches.filter((m) => m.blackId !== null && m.roomName === 'Room 2' && m.timeSlot === '12:30')).toHaveLength(7);
    expect(begD2_1230.matches.filter((m) => m.blackId === null)).toHaveLength(1); // 20 winners total
    beginner = { ...beginner, rounds: [...beginner.rounds, begD2_1230] };
    for (const m of begD2_1230.matches) {
      if (m.blackId) beginner = applyMatchResultWithRules(beginner, begD2_1230.id, m.id, 'W_WIN');
    }

    const expD2_1230 = generateEliminationRoundForSlot(expert, 2, '12:30')!;
    expect(expD2_1230.name).toBe('Round of 8');
    expect(expD2_1230.matches).toHaveLength(4);
    expect(expD2_1230.matches.every((m) => m.roomName === 'Room 2' && m.timeSlot === '12:30')).toBe(true);
    expert = { ...expert, rounds: [...expert.rounds, expD2_1230] };
    for (const m of expD2_1230.matches) {
      expert = applyMatchResultWithRules(expert, expD2_1230.id, m.id, 'W_WIN');
    }

    // 4) Day 2 @ 12:40: Beginner 20 -> 10 boards in Room 1; Expert Semifinals -> 2 boards in Room 2
    const begD2_1240 = generateEliminationRoundForSlot(beginner, 2, '12:40')!;
    expect(begD2_1240.matches).toHaveLength(10);
    expect(begD2_1240.matches.every((m) => m.roomName === 'Room 1' && m.timeSlot === '12:40')).toBe(true);
    beginner = { ...beginner, rounds: [...beginner.rounds, begD2_1240] };
    for (const m of begD2_1240.matches) {
      beginner = applyMatchResultWithRules(beginner, begD2_1240.id, m.id, 'W_WIN');
    }

    const expD2_1240 = generateEliminationRoundForSlot(expert, 2, '12:40')!;
    expect(expD2_1240.stage).toBe('SEMIFINAL');
    expect(expD2_1240.matches).toHaveLength(2);
    expect(expD2_1240.matches.every((m) => m.roomName === 'Room 2' && m.timeSlot === '12:40')).toBe(true);
    expert = { ...expert, rounds: [...expert.rounds, expD2_1240] };
    for (const m of expD2_1240.matches) {
      expert = applyMatchResultWithRules(expert, expD2_1240.id, m.id, 'W_WIN');
    }

    // 5) Day 3+: Expert Final & Podium, Beginner 10 -> 5 -> 3 (SF) -> Final & Podium
    const expD3_1230 = generateEliminationRoundForSlot(expert, 3, '12:30')!;
    expect(expD3_1230.stage).toBe('FINAL');
    expert = { ...expert, rounds: [...expert.rounds, expD3_1230] };
    for (const m of expD3_1230.matches) {
      expert = applyMatchResultWithRules(expert, expD3_1230.id, m.id, 'W_WIN');
    }
    expect(computePodium(expert).complete).toBe(true);

    const begD3_1230 = generateEliminationRoundForSlot(beginner, 3, '12:30')!; // 10 -> 5 boards
    expect(begD3_1230.matches).toHaveLength(5);
    beginner = { ...beginner, rounds: [...beginner.rounds, begD3_1230] };
    for (const m of begD3_1230.matches) {
      beginner = applyMatchResultWithRules(beginner, begD3_1230.id, m.id, 'W_WIN');
    }

    const begD3_1240 = generateEliminationRoundForSlot(beginner, 3, '12:40')!; // 5 -> 2 playable + 1 BYE (3 advance)
    expect(begD3_1240.matches.filter((m) => m.blackId !== null)).toHaveLength(2);
    expect(begD3_1240.matches.filter((m) => m.blackId === null)).toHaveLength(1);
    beginner = { ...beginner, rounds: [...beginner.rounds, begD3_1240] };
    for (const m of begD3_1240.matches) {
      if (m.blackId) beginner = applyMatchResultWithRules(beginner, begD3_1240.id, m.id, 'W_WIN');
    }

    const begD4_1230 = generateEliminationRoundForSlot(beginner, 4, '12:30')!; // 3 -> SF (1 playable + 1 BYE)
    expect(begD4_1230.stage).toBe('SEMIFINAL');
    beginner = { ...beginner, rounds: [...beginner.rounds, begD4_1230] };
    for (const m of begD4_1230.matches) {
      if (m.blackId) beginner = applyMatchResultWithRules(beginner, begD4_1230.id, m.id, 'W_WIN');
    }

    const begD4_1240 = generateEliminationRoundForSlot(beginner, 4, '12:40')!; // Final
    expect(begD4_1240.stage).toBe('FINAL');
    beginner = { ...beginner, rounds: [...beginner.rounds, begD4_1240] };
    for (const m of begD4_1240.matches) {
      beginner = applyMatchResultWithRules(beginner, begD4_1240.id, m.id, 'W_WIN');
    }
    expect(computePodium(beginner).complete).toBe(true);
  });

  it('transfers Ryan 6(11) from Beginner to Expert at Seed 5 with 4 basePoints while preserving Beginner opponents Buchholz', () => {
    const begPlayers = makePlayers(6, 'beginner');
    const ryan = { ...begPlayers[0], id: 'ryan-611', name: 'Ryan', classRoom: '6(11)' };
    begPlayers[0] = ryan;

    let beginner: DivisionState = { ...createEmptyDivision('beginner'), players: begPlayers };
    const r1 = generateNextPrelimRound(beginner)!;
    beginner = { ...beginner, rounds: [r1] };
    let ryanOppId = '';
    for (const m of r1.matches) {
      if (m.whiteId === ryan.id) {
        ryanOppId = m.blackId!;
        beginner = applyMatchResultWithRules(beginner, r1.id, m.id, 'W_WIN');
      } else if (m.blackId === ryan.id) {
        ryanOppId = m.whiteId;
        beginner = applyMatchResultWithRules(beginner, r1.id, m.id, 'B_WIN');
      } else {
        beginner = applyMatchResultWithRules(beginner, r1.id, m.id, 'DRAW');
      }
    }

    // Move Ryan 6(11) out of Beginner
    beginner = {
      ...beginner,
      players: beginner.players.filter((p) => p.id !== ryan.id),
    };
    const begStandings = computeStandings(beginner);
    expect(begStandings).toHaveLength(5);
    expect(begStandings.find((s) => s.player.id === ryanOppId)?.buchholz).toBe(2);

    // Add Ryan 6(11) to 15-player Expert division (16 total) with basePoints=4 and pinnedRank=5
    let expert: DivisionState = {
      ...createEmptyDivision('expert'),
      elimCheckInFinalized: true,
      players: [
        ...makePlayers(15, 'expert').map((p, idx) => ({
          ...p,
          elimCheckedIn: true,
          basePoints: idx < 4 ? 6 - (idx > 0 ? 1 : 0) : idx === 4 ? 4 : 2,
        })),
        {
          ...ryan,
          division: 'expert',
          seed: 5,
          basePoints: 4,
          pinnedRank: 5,
          elimCheckedIn: true,
        },
      ],
    };

    const expStandings = computeStandings(expert);
    expect(expStandings).toHaveLength(16);
    expect(expStandings[4].player.id).toBe(ryan.id);
    expect(expStandings[4].rank).toBe(5);
    expect(expStandings[4].points).toBe(4);

    const r16 = generateInitialKnockoutRound(expert)!;
    expect(r16.name).toBe('Round of 16');
    const ryanMatch = r16.matches.find((m) => m.whiteId === ryan.id || m.blackId === ryan.id)!;
    expect(ryanMatch.whiteId).toBe(ryan.id);
    expect(ryanMatch.whiteSeed).toBe(5);
    expect(ryanMatch.blackSeed).toBe(12);
  });

  it('transfers Victoria 6(2) from Expert to Beginner keeping 2 pts and 1-0-2 W-D-L record', () => {
    const expPlayers = makePlayers(4, 'expert');
    const victoria = { ...expPlayers[0], id: 'victoria-62', name: 'Victoria', classRoom: '6(2)' };
    expPlayers[0] = victoria;

    let expert: DivisionState = { ...createEmptyDivision('expert'), players: expPlayers };
    const r1 = generateNextPrelimRound(expert)!;
    expert = { ...expert, rounds: [r1] };
    let vicOppId = '';
    for (const m of r1.matches) {
      if (m.whiteId === victoria.id) {
        vicOppId = m.blackId!;
        expert = applyMatchResultWithRules(expert, r1.id, m.id, 'W_WIN');
      } else if (m.blackId === victoria.id) {
        vicOppId = m.whiteId;
        expert = applyMatchResultWithRules(expert, r1.id, m.id, 'B_WIN');
      } else {
        expert = applyMatchResultWithRules(expert, r1.id, m.id, 'DRAW');
      }
    }

    expert = {
      ...expert,
      players: expert.players.filter((p) => p.id !== victoria.id),
    };
    const expStandings = computeStandings(expert);
    expect(expStandings).toHaveLength(3);
    expect(expStandings.find((s) => s.player.id === vicOppId)?.buchholz).toBe(2);

    const beginner: DivisionState = {
      ...createEmptyDivision('beginner'),
      players: [
        ...makePlayers(4, 'beginner'),
        {
          ...victoria,
          division: 'beginner',
          basePoints: 2,
          baseBuchholz: 11,
          baseProgressive: 2,
          baseWins: 1,
          baseDraws: 0,
          baseLosses: 2,
        },
      ],
    };

    const begStandings = computeStandings(beginner);
    const vicRow = begStandings.find((s) => s.player.id === victoria.id)!;
    expect(vicRow.points).toBe(2);
    expect(vicRow.wins).toBe(1);
    expect(vicRow.draws).toBe(0);
    expect(vicRow.losses).toBe(2);
    expect(vicRow.buchholz).toBe(11);
    expect(vicRow.progressive).toBe(2);
  });

  it('filters projector boards by label, range, or board number via matchesBoardFilter', () => {
    expect(matchesBoardFilter('B1', 1, '')).toBe(true);
    expect(matchesBoardFilter('B5', 5, 'B1-B12')).toBe(true);
    expect(matchesBoardFilter('B13', 13, 'B1-B12')).toBe(false);
    expect(matchesBoardFilter('A3', 3, 'B1-B12')).toBe(false);
    expect(matchesBoardFilter('A3', 3, 'A1-A8, B1-B12')).toBe(true);
    expect(matchesBoardFilter('B7', 7, '5, 7, 9-12')).toBe(true);
    expect(matchesBoardFilter('B8', 8, '5, 7, 9-12')).toBe(false);
  });
});
