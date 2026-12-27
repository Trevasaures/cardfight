import assert from "node:assert/strict";
import test from "node:test";
import type { DeckCardEntry } from "../src/types/api.ts";
import { seededRandom } from "../src/features/hand-lab/engine.ts";
import { listCopies, moveCards, startTable, type TableSession } from "../src/features/hand-lab/playtest.ts";
import {
  dLegionPair,
  dLegionStatus,
  resolveDLegion,
  supportsDLegion,
} from "../src/features/hand-lab/rules/dLegion.ts";

function entry(
  id: number,
  name: string,
  { number, quantity = 1, type = "Normal Unit", trigger = null }: {
    number?: string;
    quantity?: number;
    type?: string;
    trigger?: string | null;
  } = {},
): DeckCardEntry {
  return {
    id,
    card_id: id,
    quantity,
    zone: "main",
    card: { name, grade: 3, card_type: type, trigger_type: trigger, power: 13000 },
    printing: number ? { card_number: number } : null,
  } as DeckCardEntry;
}

const leader = "Super Dimensional Robo, Daikaiser";
const mate = "Super Dimensional Robo, Daiyusha";
const list = [
  entry(1, leader, { number: "DZ-BT09/008EN" }),
  entry(2, mate, { number: "DZ-BT03/011EN" }),
  entry(3, mate, { number: "DZ-BT09/Re01EN" }),
  entry(4, "Unit", { quantity: 3 }),
  entry(5, "Order", { type: "Set Order" }),
  entry(6, "Critical", { type: "Trigger Unit", trigger: "Critical" }),
  entry(7, "Draw", { type: "Trigger Unit", trigger: "Draw Trigger" }),
  entry(8, "Front", { type: "Trigger Unit", trigger: "Front" }),
  entry(9, "Heal", { type: "Trigger Unit", trigger: "Heal Trigger" }),
  entry(10, "Over", { type: "Trigger Unit", trigger: "Over" }),
  entry(11, "Unknown trigger", { type: "Trigger Unit" }),
  entry(12, mate, { number: "BT03/020EN" }),
];
const entries = new Map(list.map((item) => [item.id, item]));
const returnedMateCost = ["2:0", "5:0", "6:0", "7:0"];

function setup() {
  const before = startTable(list, true, null, seededRandom(11));
  const copies = listCopies(list);
  return {
    entries,
    session: {
      ...before,
      phase: "main" as const,
      turn: 2,
      zones: {
        ...before.zones,
        vanguard: copies.filter((copy) => copy.entryId === 1),
        hand: [],
        deck: copies.filter((copy) => [3, 12].includes(copy.entryId)),
        drop: copies.filter((copy) => ![1, 3, 12].includes(copy.entryId)),
      },
    },
  };
}

function setupWithDrop(...cards: DeckCardEntry[]) {
  const { session } = setup();
  session.zones.drop = listCopies(cards);
  const catalog = new Map(entries);
  for (const card of cards) catalog.set(card.id, card);
  return { session, entries: catalog };
}

test("D-Legion offers five of seven cards and recycles the name-labeled Critical", () => {
  const context = setupWithDrop(
    entry(4, "Silverstar Dragon, Seyferd"),
    entry(6, "Aurora Battle Princess, Lourus Yellow (Critical)", { type: "Trigger Unit" }),
    entry(5, "Bullet of Creation, Pansmermia"),
    entry(7, "Violate Dragon (Sentinel)"),
    entry(9, "Aurora Battle Princess, Treuse Green (Heal)", { type: "Trigger Unit" }),
    entry(10, "Excluded (Over Trigger)", { type: "Trigger Unit" }),
    entry(8, "Break Fang Evil Bond, Alrest & Volgamort"),
  );
  const status = dLegionStatus(context, 3);
  assert.equal(status.hasUnclassifiedTrigger, false);
  assert.deepEqual(status.eligible.map((card) => card.key), ["4:0", "6:0", "5:0", "7:0", "8:0"]);
  assert.deepEqual([...status.triggerKeys], ["6:0"]);
  const choice = { opponentGrade: 3, dropKeys: ["4:0", "6:0", "5:0", "7:0"], mateKey: "3:0" };
  const resolved = resolveDLegion(context, choice, seededRandom(12));
  assert.ok(resolved.zones.deck.some((card) => card.key === "6:0"));
  assert.deepEqual(resolved.zones.drop.map((card) => card.key), ["9:0", "10:0", "8:0"]);
  for (const excluded of ["9:0", "10:0"]) {
    const dropKeys = ["4:0", "5:0", "7:0", excluded];
    assert.equal(resolveDLegion(context, { ...choice, dropKeys }), context.session);
  }
});

test("trigger labels count toward the limit and defer to explicit subtypes", () => {
  const context = setupWithDrop(
    entry(4, "Unit", { quantity: 2 }),
    entry(6, "One (Front)", { type: "Trigger Unit" }),
    entry(7, "Two (Draw Trigger)", { type: "Trigger Unit" }),
    entry(8, "Three (Critical)", { type: "Trigger Unit" }),
    entry(9, "Four (Front)", { type: "Trigger Unit", trigger: "Heal" }),
    entry(10, "Critical Hit (Special)", { type: "Trigger Unit" }),
  );
  const status = dLegionStatus(context, 3);
  assert.equal(status.hasUnclassifiedTrigger, true);
  assert.deepEqual(status.eligible.map((card) => card.key), ["4:0", "4:1", "6:0", "7:0", "8:0"]);
  assert.deepEqual([...status.triggerKeys], ["6:0", "7:0", "8:0"]);
  const choice = { opponentGrade: 3, dropKeys: ["4:0", "4:1", "6:0", "7:0"], mateKey: null };
  assert.notEqual(resolveDLegion(context, choice), context.session);
  const dropKeys = ["4:0", "6:0", "7:0", "8:0"];
  assert.equal(resolveDLegion(context, { ...choice, dropKeys }), context.session);
});

test("ambiguous trigger data never pays a non-trigger cost or overrides an unknown subtype", () => {
  const context = setupWithDrop(
    entry(4, "Unrelated card (Critical)", { type: "Normal Unit" }),
    entry(5, "Unknown", { type: "Special Trigger" }),
    entry(6, "Override (Critical)", { type: "Trigger Unit", trigger: "Legacy" }),
    entry(7, "Bad data (Front)", { type: "Trigger Unit", trigger: JSON.parse("[]") }),
    entry(8, "Old front", { type: "Front Trigger" }),
  );
  const status = dLegionStatus(context, 3);
  assert.equal(status.hasUnclassifiedTrigger, true);
  assert.deepEqual(status.eligible.map((card) => card.key), ["4:0", "8:0"]);
  assert.deepEqual([...status.triggerKeys], ["8:0"]);
  assert.equal(status.ready, false);
});

test("D-Legion searches after returning the cost and keeps one copy of each physical card", () => {
  const context = setup();
  const { session } = context;
  session.zones.vanguard[0].rested = true;
  const returnedMate = session.zones.drop.find((card) => card.key === "2:0")!;
  returnedMate.power = 5000;
  returnedMate.critical = 1;
  const before = structuredClone(session);
  assert.deepEqual(
    dLegionStatus(context, 3, returnedMateCost).mates.map((card) => card.key),
    ["3:0", "2:0"],
    "the selected mate in Drop joins the Standard printing already in deck",
  );

  const resolved = resolveDLegion(
    context,
    { opponentGrade: 3, dropKeys: returnedMateCost, mateKey: "2:0" },
    () => 0,
  );
  assert.deepEqual(dLegionPair(resolved), { leaderKey: "1:0", mateKey: "2:0", formedTurn: 2 });
  assert.deepEqual(resolved.dLegion?.usedLeaderKeys, ["1:0"]);
  assert.equal(resolved.zones.vanguard[0], session.zones.vanguard[0]);
  assert.deepEqual(resolved.zones.vanguard[1], { ...returnedMate, rested: true, power: 0, critical: 0 });
  assert.deepEqual(resolved.zones.deck.map((card) => card.key), ["12:0", "5:0", "6:0", "7:0", "3:0"]);
  assert.equal(resolved.zones.soul, session.zones.soul);
  assert.equal(resolved.rules, session.rules);
  const inventory = (snapshot: TableSession) =>
    Object.values(snapshot.zones).flat().map((card) => card.key).sort();
  assert.deepEqual(inventory(resolved), inventory(session));
  assert.deepEqual(session, before);
});

test("D-Legion allows searches with no mate and still consumes the leader's activation", () => {
  const context = setup();
  const choice = { opponentGrade: 4, dropKeys: ["4:0", "4:1", "4:2", "5:0"], mateKey: null };
  const resolved = resolveDLegion(context, choice, seededRandom(31));
  assert.equal(dLegionPair(resolved), null);
  assert.equal(resolved.zones.vanguard.length, 1);
  assert.deepEqual(resolved.dLegion?.usedLeaderKeys, ["1:0"]);
  assert.equal(resolved.zones.deck.length, context.session.zones.deck.length + 4);
  assert.equal(dLegionStatus({ ...context, session: resolved }, 3).ready, false);
  assert.equal(resolveDLegion({ ...context, session: resolved }, choice), resolved);
});

test("a fresh Daikaiser ridden from the deck can D-Legion again in the same Main phase", () => {
  const before = setup();
  const spare = entry(13, leader, { number: "DZ-BT09/008EN" });
  const spareCopy = listCopies([spare])[0];
  const withSpare = {
    entries: new Map([...before.entries, [spare.id, spare]]),
    session: {
      ...before.session,
      zones: { ...before.session.zones, deck: [...before.session.zones.deck, spareCopy] },
    },
  };
  const choice = { opponentGrade: 3, dropKeys: returnedMateCost, mateKey: "2:0" };
  const first = resolveDLegion(withSpare, choice, () => 0);
  assert.equal(dLegionStatus({ ...withSpare, session: first }, 3).ready, false);

  const ridden = moveCards(first, [spareCopy.key], "vanguard");
  assert.deepEqual(ridden.zones.soul.map((card) => card.key), ["1:0", "2:0"]);
  // Simulate subsequent card effects putting the same four copies in Drop.
  const refilled = moveCards(ridden, returnedMateCost, "drop");
  const second = resolveDLegion({ ...withSpare, session: refilled }, choice, () => 0);

  assert.deepEqual(dLegionPair(second), { leaderKey: spareCopy.key, mateKey: "2:0", formedTurn: first.turn });
  assert.equal(second.phase, "main");
  assert.deepEqual(second.dLegion?.usedLeaderKeys, [spareCopy.key]);
  assert.deepEqual(second.zones.soul.map((card) => card.key), ["1:0"]);
  assert.equal(second.zones.deck.length, ridden.zones.deck.length);
});

test("D-Legion rejects ineligible timing, costs, and mates without advancing state or shuffle", () => {
  const context = setup();
  const candidate = { opponentGrade: 3, dropKeys: returnedMateCost, mateKey: "2:0" };
  const { session } = context;
  const noShuffle = () => {
    throw new Error("invalid activation shuffled");
  };
  for (const choice of [
    { ...candidate, opponentGrade: null },
    { ...candidate, opponentGrade: 2 },
    { ...candidate, opponentGrade: 3.5 },
    { ...candidate, opponentGrade: Number.MAX_SAFE_INTEGER + 1 },
    { ...candidate, dropKeys: JSON.parse("null") },
    { ...candidate, dropKeys: JSON.parse('{"length":4}') },
    { ...candidate, dropKeys: [...returnedMateCost, "missing"] },
    { ...candidate, dropKeys: ["2:0", "5:0", "6:0"] },
    { ...candidate, dropKeys: ["2:0", "5:0", "6:0", "6:0"] },
    { ...candidate, dropKeys: ["2:0", "6:0", "7:0", "8:0"] },
    { ...candidate, dropKeys: ["2:0", "4:0", "5:0", "9:0"] },
    { ...candidate, dropKeys: ["2:0", "4:0", "5:0", "10:0"] },
    { ...candidate, dropKeys: ["2:0", "4:0", "5:0", "11:0"] },
    { ...candidate, dropKeys: ["3:0", "4:0", "5:0", "6:0"] },
    { ...candidate, mateKey: "12:0" },
    { ...candidate, mateKey: "missing" },
  ]) {
    assert.equal(resolveDLegion(context, choice, noShuffle), session);
  }
  for (const blocked of [
    { ...session, active: "opponent" as const },
    { ...session, phase: "ride" as const },
    { ...session, check: { key: "12:0", kind: "drive" as const } },
  ]) {
    assert.equal(resolveDLegion({ ...context, session: blocked }, candidate, noShuffle), blocked);
  }
  assert.deepEqual(
    dLegionStatus(context, 3).eligible.map((card) => card.key),
    ["2:0", "4:0", "4:1", "4:2", "5:0", "6:0", "7:0", "8:0"],
  );
});

test("D-Legion recognizes known leader variants and never enables a legacy namesake", () => {
  const context = setup();
  for (const [number, supported] of [
    ["DZ-BT09/FFR08EN", true],
    ["dz-bt09/sec03", true],
    ["TD12/001EN", false],
    ["DZ-BT09/999EN", false],
  ] as const) {
    const printings = new Map(entries);
    printings.set(1, entry(1, leader, { number }));
    assert.equal(supportsDLegion({ ...context, entries: printings }), supported);
  }
  const printings = new Map(entries);
  const original = printings.get(1)!;
  printings.set(1, {
    ...original,
    printing: null,
    card: { ...original.card!, primary_printing: original.printing },
  });
  assert.equal(supportsDLegion({ ...context, entries: printings }), true);
});
