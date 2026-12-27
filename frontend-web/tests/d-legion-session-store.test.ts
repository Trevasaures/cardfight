import assert from "node:assert/strict";
import test from "node:test";
import type { DeckVersion } from "../src/types/api.ts";
import { seededRandom } from "../src/features/hand-lab/engine.ts";
import {
  beginCheck,
  finishMulligan,
  listCopies,
  moveCards,
  startTable,
  type TableSession,
} from "../src/features/hand-lab/playtest.ts";
import { resolveDLegion } from "../src/features/hand-lab/rules/dLegion.ts";
import {
  createPlaytestStore,
  playtestSource,
  type PlaytestState,
} from "../src/features/hand-lab/sessionStore.ts";
import { returnStridingVanguard, stride } from "../src/features/hand-lab/stride.ts";

const version = {
  id: 2,
  deck_id: 4,
  cards: [
    { id: 1, card_id: 1, quantity: 8, zone: "main", card: { grade: 1, card_type: "Normal Unit", name: "Unit" } },
    {
      id: 2, card_id: 2, quantity: 1, zone: "main",
      card: { grade: 3, card_type: "Normal Unit", name: "Super Dimensional Robo, Daiyusha" },
      printing: { card_number: "DZ-BT03/011EN" },
    },
    {
      id: 3, card_id: 3, quantity: 1, zone: "ride",
      card: { grade: 3, card_type: "Normal Unit", name: "Super Dimensional Robo, Daikaiser" },
      printing: { card_number: "DZ-BT09/008EN" },
    },
    { id: 4, card_id: 4, quantity: 1, zone: "ride", card: { grade: 3 } },
    { id: 5, card_id: 5, quantity: 1, zone: "g", card: { grade: 4 } },
  ],
} as DeckVersion;
const source = playtestSource(version);
const copies = listCopies(version.cards);
const entries = new Map(version.cards.map((entry) => [entry.id, entry]));
const leaderKey = "3:0";
const mateKey = "2:0";
const replacementKey = "4:0";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

function snapshots() {
  const opening = finishMulligan(startTable(version.cards, true, null, seededRandom(13)), []);
  const ridden = moveCards({ ...opening, phase: "main", turn: 3 }, [leaderKey], "vanguard");
  const dropKeys = [mateKey, "1:0", "1:1", "1:2"];
  const before = moveCards(ridden, dropKeys, "drop");
  const context = { session: before, entries };
  const choice = { opponentGrade: 3, dropKeys, mateKey };
  const formed = resolveDLegion(context, choice, seededRandom(14));
  const spent = resolveDLegion(context, { ...choice, mateKey: null }, seededRandom(14));
  assert.equal(formed.dLegion?.pair?.mateKey, mateKey);
  assert.deepEqual(spent.dLegion, { usedLeaderKeys: [leaderKey], pair: null });
  return { before, formed, spent };
}

test("a refresh restores riding over D-Legion and both prior Undo steps exactly", () => {
  const storage = memoryStorage();
  const { before, formed } = snapshots();
  const ridden = moveCards(formed, [replacementKey], "vanguard");
  assert.deepEqual(ridden.zones.vanguard.map((card) => card.key), [replacementKey]);
  assert.deepEqual(ridden.zones.soul.map((card) => card.key).sort(), [mateKey, leaderKey]);
  const game: PlaytestState = {
    starterKey: null,
    history: { past: [before, formed], present: ridden },
  };
  createPlaytestStore(() => storage).save(source, game);
  const reloaded = createPlaytestStore(() => storage);
  assert.deepEqual(reloaded.restore(source, copies, version.cards).state, game);

  const undone: PlaytestState = {
    ...game,
    history: { past: game.history.past.slice(0, -1), present: game.history.past.at(-1)! },
  };
  reloaded.save(source, undone);
  const restoredUndo = createPlaytestStore(() => storage).restore(source, copies, version.cards).state!;
  assert.deepEqual(restoredUndo.history.present, formed);
  assert.equal(restoredUndo.history.past[0].dLegion, undefined);
  assert.deepEqual(restoredUndo.history.past[0].zones.deck, before.zones.deck);
});

test("an activation with no mate stays spent after refresh", () => {
  const storage = memoryStorage();
  const { before, spent } = snapshots();
  const game: PlaytestState = {
    starterKey: null,
    history: { past: [before], present: spent },
  };
  createPlaytestStore(() => storage).save(source, game);
  assert.deepEqual(createPlaytestStore(() => storage).restore(source, copies, version.cards).state, game);
  const changed = structuredClone(version.cards);
  changed.find((entry) => entry.id === 3)!.printing!.card_number = "TD12/001EN";
  assert.equal(createPlaytestStore(() => storage).restore(source, copies, changed).state, null);
});

test("a used leader stays spent through Stride, refresh, and return from its heart state", () => {
  const storage = memoryStorage();
  const { spent } = snapshots();
  const striding = stride({ session: spent, entries }, "5:0");
  assert.equal(striding.stride?.heartKey, leaderKey);
  createPlaytestStore(() => storage).save(source, {
    starterKey: null,
    history: { past: [spent], present: striding },
  });
  const restored = createPlaytestStore(() => storage).restore(source, copies, version.cards).state!;
  assert.deepEqual(restored.history.present, striding);
  const returned = returnStridingVanguard(restored.history.present!);
  assert.equal(returned.zones.vanguard[0].key, leaderKey);
  assert.deepEqual(returned.dLegion?.usedLeaderKeys, [leaderKey]);
});

test("recovery checks leader and mate printings in the current table and every Undo frame", () => {
  const { formed } = snapshots();
  const ridden = moveCards(formed, [replacementKey], "vanguard");
  for (const [id, number, supported] of [
    [3, "TD12/001EN", false],
    [2, "BT03/020EN", false],
    [3, "DZ-BT09/FFR08EN", true],
    [2, "DZ-BT09/Re01EN", true],
  ] as const) {
    const changed = structuredClone(version);
    changed.cards.find((entry) => entry.id === id)!.printing!.card_number = number;
    for (const history of [{ past: [], present: formed }, { past: [formed], present: ridden }]) {
      const storage = memoryStorage();
      const game = { starterKey: null, history };
      createPlaytestStore(() => storage).save(source, game);
      const restored = createPlaytestStore(() => storage).restore(
        playtestSource(changed), listCopies(changed.cards), changed.cards,
      );
      assert.deepEqual(restored.state, supported ? game : null, number);
    }
  }
});

test("recovery rejects damaged D-Legion associations in active and historical snapshots", () => {
  const { before, formed } = snapshots();
  const mutations: [string, (frame: TableSession) => void][] = [
    ["missing pair", (frame) => { delete frame.dLegion; }],
    ["same card twice", (frame) => { frame.zones.vanguard[1] = frame.zones.vanguard[0]; }],
    ["wrong physical identity", (frame) => { frame.zones.vanguard[1].cardId += 1; }],
    ["G unit as mate", (frame) => {
      const [gUnit] = frame.zones.g;
      frame.zones.deck.push(frame.zones.vanguard[1]);
      frame.zones.g = [];
      frame.zones.vanguard[1] = { ...gUnit, faceDown: false };
      frame.dLegion!.pair!.mateKey = gUnit.key;
    }],
    ["reversed pair", (frame) => { frame.zones.vanguard.reverse(); }],
    ["missing spent leader", (frame) => { frame.dLegion!.usedLeaderKeys = []; }],
    ["duplicate spent leader", (frame) => { frame.dLegion!.usedLeaderKeys.push(leaderKey); }],
    ["mate marked as a spent leader", (frame) => { frame.dLegion!.usedLeaderKeys.push(mateKey); }],
    ["spent leader in pile", (frame) => { frame.dLegion!.usedLeaderKeys.push(replacementKey); }],
    ["leader is face down", (frame) => { frame.zones.vanguard[0].faceDown = true; }],
    ["mismatched rest state", (frame) => { frame.zones.vanguard[1].rested = true; }],
    ["future formation", (frame) => { frame.dLegion!.pair!.formedTurn = frame.turn + 1; }],
    ["spent during mulligan", (frame) => { frame.phase = "mulligan"; }],
    ["mate attacking alone", (frame) => { frame.attackerKey = mateKey; }],
    ["combined with Stride", (frame) => { frame.stride = { gUnitKey: mateKey, heartKey: leaderKey }; }],
    ["phase array", (frame) => { Object.assign(frame, { phase: ["main"] }); }],
    ["active player array", (frame) => { Object.assign(frame, { active: ["you"] }); }],
    ["check kind array", (frame) => {
      Object.assign(frame, beginCheck(frame, "damage"));
      Object.assign(frame.check!, { kind: ["damage"] });
    }],
  ];

  for (const [name, mutate] of mutations) {
    const invalid = structuredClone(formed);
    mutate(invalid);
    for (const history of [{ past: [before], present: invalid }, { past: [invalid], present: formed }]) {
      const storage = memoryStorage();
      createPlaytestStore(() => storage).save(source, { starterKey: null, history });
      const restored = createPlaytestStore(() => storage).restore(source, copies, version.cards);
      assert.equal(restored.state, null, name);
    }
  }
});
