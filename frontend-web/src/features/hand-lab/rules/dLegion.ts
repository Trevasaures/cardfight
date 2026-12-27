import type { DeckCardEntry } from "../../../types/api.ts";
import { cardTriggerType, isTriggerCard } from "../../../utils/cards.ts";
import { shuffle, type Random } from "../engine.ts";
import { fresh, record, type TableCard, type TableSession } from "../playtest.ts";
import { cardName, type RuleContext } from "./types.ts";

type PrintedCard = {
  name: string;
  numbers: readonly string[];
};

type DLegionDefinition = {
  leader: PrintedCard;
  mates: readonly PrintedCard[];
};

// Recognition follows the selected printing. A legacy namesake may have an
// entirely different ability or printed power.
const definitions: readonly DLegionDefinition[] = [
  {
    leader: {
      name: "super dimensional robo, daikaiser",
      numbers: ["DZ-BT09/008", "DZ-BT09/FFR08", "DZ-BT09/SEC03"],
    },
    mates: [
      {
        name: "super dimensional robo, daiyusha",
        numbers: [
          "DZ-BT03/011",
          "DZ-BT03/SEC05",
          "DZ-BT03/FFR11",
          "DZ-BT03/SR20",
          "DZ-BT09/RE01",
        ],
      },
    ],
  },
];

export type DLegionState = {
  usedLeaderKeys: string[];
  pair: { leaderKey: string; mateKey: string; formedTurn: number } | null;
};

export type DLegionChoice = {
  opponentGrade: number | null;
  dropKeys: readonly string[];
  mateKey: string | null;
};

export const D_LEGION_COST = 4;
export const D_LEGION_TRIGGER_LIMIT = 2;

function matchesPrinting(entry: DeckCardEntry | undefined, target: PrintedCard) {
  if (!entry?.card || entry.zone === "token" || entry.zone === "crest" || entry.zone === "g") {
    return false;
  }
  const printing = entry.printing ?? entry.card.primary_printing;
  const number = printing?.card_number?.trim().toUpperCase().replace(/EN$/, "");
  return cardName(entry.card.name) === target.name &&
    Boolean(number && target.numbers.includes(number));
}

export function dLegionDefinition(entry: DeckCardEntry | undefined) {
  return definitions.find((definition) => matchesPrinting(entry, definition.leader));
}

export function isDLegionMate(definition: DLegionDefinition | undefined, mate: DeckCardEntry | undefined) {
  return definition?.mates.some((target) => matchesPrinting(mate, target)) ?? false;
}

export function supportsDLegion({ session, entries }: RuleContext): boolean {
  const leader = session.zones.vanguard[0];
  return Boolean(leader && !leader.faceDown && !leader.crest && !leader.gUnit &&
    !leader.ticket && dLegionDefinition(entries.get(leader.entryId)));
}

export function dLegionPair(session: TableSession): DLegionState["pair"] {
  const pair = session.dLegion?.pair;
  const [leader, mate] = session.zones.vanguard;
  return pair && session.zones.vanguard.length === 2 &&
    leader.key === pair.leaderKey && mate.key === pair.mateKey &&
    leader.key !== mate.key
    ? pair
    : null;
}

function classifyCost({ entries }: RuleContext, copy: TableCard) {
  const entry = entries.get(copy.entryId);
  const card = entry?.card;
  const type = cardName(card?.card_type);
  if (
    !card || !type || copy.crest || copy.gUnit || copy.ticket || copy.faceDown ||
    entry.zone === "token" || entry.zone === "crest" || entry.zone === "g" ||
    type.includes("crest") || type.includes("token") || type === "g unit"
  ) return null;

  if (!isTriggerCard(card)) return "other";
  const trigger = cardTriggerType(card);
  if (!trigger) return "unclassified";
  return trigger === "Heal" || trigger === "Over" ? null : "trigger";
}

function blockedReason(context: RuleContext, opponentGrade: number | null) {
  const { session } = context;
  if (!supportsDLegion(context)) return "D-Legion requires a supported leader on Vanguard.";
  if (session.active !== "you" || session.phase !== "main") {
    return "D-Legion is available during your Main phase.";
  }
  if (session.check || session.rules.pending.length) return "Finish the current action before D-Legion.";
  if (session.zones.vanguard.length !== 1) return "The Vanguard already has a Legion Mate.";
  if (session.dLegion?.usedLeaderKeys.includes(session.zones.vanguard[0].key)) {
    return "This Leader already used D-Legion. Ride another eligible Leader to use it again.";
  }
  if (opponentGrade === null || !Number.isSafeInteger(opponentGrade) || opponentGrade < 3) {
    return "Set the opponent's Vanguard to grade 3 or higher.";
  }
  return null;
}

/** The picker and the final action use the same physical copies and trigger limits. */
export function dLegionStatus(
  context: RuleContext,
  opponentGrade: number | null,
  dropKeys: readonly string[] = [],
) {
  const { session, entries } = context;
  const eligible: TableCard[] = [];
  const triggerKeys = new Set<string>();
  let hasUnclassifiedTrigger = false;
  for (const card of session.zones.drop) {
    const type = classifyCost(context, card);
    if (type === "unclassified") hasUnclassifiedTrigger = true;
    if (type === "trigger") triggerKeys.add(card.key);
    if (type === "other" || type === "trigger") eligible.push(card);
  }

  const nonTriggers = eligible.length - triggerKeys.size;
  const available = nonTriggers + Math.min(triggerKeys.size, D_LEGION_TRIGGER_LIMIT);
  const reason = blockedReason(context, opponentGrade) ?? (available < D_LEGION_COST
    ? "Drop needs four eligible cards, including at least two non-triggers."
    : null);
  const costKeys = new Set(Array.isArray(dropKeys) && dropKeys.length <= D_LEGION_COST ? dropKeys : []);
  const selected = eligible.filter((card) => costKeys.has(card.key));
  const selectedTriggers = selected.filter((card) => triggerKeys.has(card.key)).length;
  // Count the distinct eligible copies as well as the supplied keys. A stale,
  // duplicate, or extra key invalidates the whole cost before any search.
  const validCost = reason === null && costKeys.size === D_LEGION_COST &&
    selected.length === D_LEGION_COST && selectedTriggers <= D_LEGION_TRIGGER_LIMIT;
  let mates: TableCard[] = [];
  if (validCost) {
    const definition = dLegionDefinition(entries.get(session.zones.vanguard[0].entryId));
    mates = [...session.zones.deck, ...selected].filter((card) =>
      !card.crest && !card.gUnit && !card.ticket && isDLegionMate(definition, entries.get(card.entryId)),
    );
  }
  return {
    ready: reason === null, reason, eligible, triggerKeys, hasUnclassifiedTrigger,
    selected, selectedTriggers, validCost, mates,
  };
}

/** Pay the selected cost, search for up to one mate, and shuffle in one action. */
export function resolveDLegion(
  context: RuleContext,
  choice: DLegionChoice,
  random: Random = Math.random,
): TableSession {
  const { session, entries } = context;
  if (!choice) return session;
  const { opponentGrade, dropKeys, mateKey } = choice;
  const { validCost, selected, mates } = dLegionStatus(context, opponentGrade, dropKeys);
  if (!validCost) return session;
  const mate = mates.find((card) => card.key === mateKey);
  if (mateKey !== null && !mate) return session;

  const leader = session.zones.vanguard[0];
  const deck = [...session.zones.deck, ...selected.map(fresh)].filter((card) => card.key !== mateKey);
  const vanguard = mate ? [leader, { ...fresh(mate), rested: leader.rested }] : session.zones.vanguard;
  return record(
    {
      ...session,
      zones: {
        ...session.zones,
        vanguard,
        deck: shuffle(deck, random),
        drop: session.zones.drop.filter((card) => !selected.includes(card)),
      },
      dLegion: {
        usedLeaderKeys: [...(session.dLegion?.usedLeaderKeys ?? []), leader.key],
        pair: mate ? { leaderKey: leader.key, mateKey: mate.key, formedTurn: session.turn } : null,
      },
    },
    mate
      ? `D-Legion · paired with ${entries.get(mate.entryId)!.card!.name}.`
      : "D-Legion · returned four cards and shuffled without placing a mate.",
  );
}
