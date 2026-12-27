import type { Card } from "../types/api.ts";

export const NATIONLESS_CARD_OPTION = "Nationless";

export const CREST_CARD_TYPES = ["Crest", "Ride Deck Crest"] as const;
export const TRIGGER_TYPES = ["Critical", "Draw", "Front", "Heal", "Over", "Stand"] as const;

export function normalizeTriggerType(value: unknown) {
  if (typeof value !== "string") return undefined;
  const type = value.trim().toLowerCase().replace(/\s*trigger$/, "");
  return TRIGGER_TYPES.find((trigger) => trigger.toLowerCase() === type);
}

export function isTriggerCardType(value: unknown) {
  if (typeof value !== "string") return false;
  const type = value.trim().toLowerCase();
  return /^trigger(?:\s+unit)?$/.test(type) ||
    (type.endsWith("trigger") && Boolean(normalizeTriggerType(type)));
}

// Legacy entries can identify a trigger without a usable subtype. Keep them
// out of non-trigger costs even when the editor cannot classify their label.
export function isTriggerCard(card: Pick<Card, "card_type" | "trigger_type">) {
  return isTriggerCardType(card.card_type) || /(?:^|\s)trigger(?:\s|$)/i.test(card.card_type) ||
    (card.trigger_type != null &&
      (typeof card.trigger_type !== "string" || card.trigger_type.trim() !== ""));
}

export function cardTriggerType(card: Pick<Card, "card_type" | "trigger_type" | "name">) {
  if (card.trigger_type != null && typeof card.trigger_type !== "string") return undefined;
  if (card.trigger_type?.trim()) return normalizeTriggerType(card.trigger_type);
  if (!isTriggerCardType(card.card_type)) return undefined;

  // Older Trigger Units store the subtype as a final name label, e.g. "(Critical)".
  const label = card.name.match(/\(([^()]+)\)\s*$/)?.[1];
  return normalizeTriggerType(card.card_type) ?? normalizeTriggerType(label);
}

/** Crests are setup cards with no printed grade, including Energy Generator. */
export function isCrestCard(
  cardOrType: { card_type?: string | null } | string | null | undefined,
) {
  const cardType =
    typeof cardOrType === "string" ? cardOrType : cardOrType?.card_type;
  return typeof cardType === "string" && CREST_CARD_TYPES.some(
    (type) => type.toLowerCase() === cardType.trim().toLowerCase(),
  );
}

type CardGrade = { card_type: string; grade: number | null };

export function cardGradeBadge(card: CardGrade) {
  return isCrestCard(card)
    ? "Crest"
    : card.grade === null
      ? "G?"
      : `G${card.grade}`;
}

export function cardGradeLabel(card: CardGrade) {
  return isCrestCard(card)
    ? "Crest"
    : card.grade === null
      ? "Unknown grade"
      : `Grade ${card.grade}`;
}

export function cardGradeToApiValue(form: {
  card_type: string;
  grade: string;
}) {
  return isCrestCard(form) ? null : form.grade;
}

function isNationlessValue(nation: string | null | undefined) {
  const normalized = nation?.trim().toLowerCase();
  return !normalized || normalized === "none" || normalized === "nationless";
}

export function cardNationToFormValue(nation: string | null | undefined) {
  return isNationlessValue(nation) ? NATIONLESS_CARD_OPTION : nation!.trim();
}

export function cardNationToApiValue(nation: string) {
  return isNationlessValue(nation) ? null : nation.trim();
}

export function formatCardNation(nation: string | null | undefined) {
  return isNationlessValue(nation) ? NATIONLESS_CARD_OPTION : nation!.trim();
}
