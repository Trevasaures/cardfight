import assert from "node:assert/strict";
import test from "node:test";
import type { DeckCardEntry } from "../src/types/api.ts";
import { seededRandom } from "../src/features/hand-lab/engine.ts";
import {
  attackCard,
  beginCheck,
  canAttack,
  canDropCards,
  changeCards,
  changePower,
  findCard,
  getDriveAttacker,
  moveCards,
  nextPhase,
  startTable,
  type TableSession,
} from "../src/features/hand-lab/playtest.ts";
import { canStride, stride } from "../src/features/hand-lab/stride.ts";

const entries = [
  { id: 1, card_id: 1, quantity: 2, zone: "main", card: { grade: 3, card_type: "Normal Unit" } },
  { id: 2, card_id: 2, quantity: 1, zone: "main", card: { grade: 3, card_type: "Normal Unit" } },
  { id: 3, card_id: 3, quantity: 8, zone: "main", card: { grade: 1 } },
  { id: 4, card_id: 4, quantity: 1, zone: "ride", card: { grade: 0 } },
  { id: 5, card_id: 5, quantity: 1, zone: "g", card: { grade: 4, card_type: "G Unit" } },
] as DeckCardEntry[];

function pairedTable(): TableSession {
  const setup = startTable(entries, true, "4:0", seededRandom(14));
  const session = moveCards({ ...setup, phase: "main", turn: 2 }, ["1:0"], "vanguard");
  const { zone, card: mate } = findCard(session, "2:0")!;
  return {
    ...session,
    zones: {
      ...session.zones,
      [zone]: session.zones[zone].filter((card) => card.key !== mate.key),
      vanguard: [...session.zones.vanguard, mate],
    },
    dLegion: {
      usedLeaderKeys: ["1:0"],
      pair: { leaderKey: "1:0", mateKey: "2:0", formedTurn: 2 },
    },
  };
}

test("only the Legion Leader can attack or drive check, and the pair rests and stands together", () => {
  const session = nextPhase(pairedTable());
  assert.equal(session.phase, "battle");
  assert.equal(canAttack(session, "2:0"), false);
  assert.equal(getDriveAttacker(session, "2:0"), undefined);
  assert.equal(beginCheck(session, "drive", "2:0"), session);
  assert.equal(attackCard(session, "2:0"), session);
  assert.equal(changeCards(session, ["2:0"], "flip"), session);

  const attacking = attackCard(session, "1:0");
  assert.equal(attacking.attackerKey, "1:0");
  assert.deepEqual(attacking.zones.vanguard.map((card) => card.rested), [true, true]);
  const stood = changeCards(attacking, ["2:0"], "rest");
  assert.deepEqual(stood.zones.vanguard.map((card) => card.rested), [false, false]);
  const check = beginCheck(stood, "drive", "1:0");
  assert.equal(check.attackerKey, "1:0");
  assert.equal(check.check?.kind, "drive");
  assert.deepEqual(check.zones.vanguard.map((card) => card.rested), [true, true]);
});

test("the pair stays on Vanguard across turn boundaries and temporary modifiers expire", () => {
  const session = nextPhase(pairedTable());
  const attacking = attackCard(changePower(session, ["2:0"], 5000), "1:0");
  const opponentTurn = nextPhase(nextPhase(attacking));
  assert.equal(opponentTurn.active, "opponent");
  assert.deepEqual(opponentTurn.dLegion, session.dLegion);
  assert.deepEqual(opponentTurn.zones.vanguard.map((card) => card.power), [0, 0]);
  const nextTurn = nextPhase(opponentTurn);
  assert.equal(nextTurn.turn, session.turn + 1);
  assert.deepEqual(nextTurn.dLegion, session.dLegion);
  assert.deepEqual(nextTurn.zones.vanguard.map((card) => card.rested), [false, false]);
});

test("riding over a Legion sends both physical cards to Soul and clears the old activation", () => {
  const session = pairedTable();
  const ridden = moveCards(session, ["1:1"], "vanguard");
  assert.deepEqual(ridden.zones.vanguard.map((card) => card.key), ["1:1"]);
  assert.deepEqual(ridden.zones.soul.map((card) => card.key), ["4:0", "1:0", "2:0"]);
  assert.deepEqual(ridden.dLegion, { usedLeaderKeys: [], pair: null });
  const keyInventory = (table: TableSession) =>
    Object.values(table.zones).flat().map((card) => card.key).sort();
  assert.deepEqual(keyInventory(ridden), keyInventory(session));
});

test("moving either half breaks the pair and preserves any surviving field activation", () => {
  const session = pairedTable();
  const stale = ["2:0", "missing"];
  assert.equal(canDropCards(session, stale, "drop"), false);
  assert.equal(moveCards(session, stale, "drop"), session);
  const mateRemoved = moveCards(session, ["2:0"], "drop");
  assert.deepEqual(mateRemoved.zones.vanguard.map((card) => card.key), ["1:0"]);
  assert.deepEqual(mateRemoved.dLegion, { usedLeaderKeys: ["1:0"], pair: null });
  assert.deepEqual(mateRemoved.zones.soul, session.zones.soul);

  const leaderMoved = moveCards(session, ["1:0"], "frontLeft");
  assert.deepEqual(leaderMoved.zones.vanguard.map((card) => card.key), ["2:0"]);
  assert.deepEqual(leaderMoved.dLegion, { usedLeaderKeys: ["1:0"], pair: null });
  const leaderRetired = moveCards(leaderMoved, ["1:1"], "frontLeft");
  assert.equal(findCard(leaderRetired, "1:0")?.zone, "drop");
  assert.deepEqual(leaderRetired.dLegion, { usedLeaderKeys: [], pair: null });
});

test("a G unit cannot replace half of a D-Legion pair through either Stride path", () => {
  const session = pairedTable();
  const context = { session, entries: new Map(entries.map((entry) => [entry.id, entry])) };
  assert.equal(canStride(context, "5:0"), false);
  assert.equal(stride(context, "5:0"), session);
  assert.equal(canDropCards(session, ["5:0"], "vanguard"), false);
  assert.equal(moveCards(session, ["5:0"], "vanguard"), session);
});

test("Stride preserves the lone leader's used ability until its heart really leaves Vanguard", () => {
  const session = moveCards(pairedTable(), ["2:0"], "drop");
  const context = { session, entries: new Map(entries.map((entry) => [entry.id, entry])) };
  for (const striding of [stride(context, "5:0"), moveCards(session, ["5:0"], "vanguard")]) {
    assert.equal(striding.stride?.heartKey, "1:0");
    assert.deepEqual(striding.dLegion, session.dLegion);

    const deckCard = striding.zones.deck[0];
    assert.ok(deckCard);
    const working = moveCards(striding, [deckCard.key], "hand");
    assert.deepEqual(working.dLegion, session.dLegion);

    const returned = nextPhase(nextPhase(working));
    assert.equal(returned.zones.vanguard[0].key, "1:0");
    assert.deepEqual(returned.dLegion, session.dLegion);

    const ridden = moveCards(working, ["1:1"], "vanguard");
    assert.equal(findCard(ridden, "1:0")?.zone, "soul");
    assert.deepEqual(ridden.dLegion, { usedLeaderKeys: [], pair: null });
  }
});
