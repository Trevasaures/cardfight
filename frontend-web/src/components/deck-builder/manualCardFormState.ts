import type {
  Card,
  CardFormOptions,
  CardImageAnalysisResult,
  CardSetOption,
  CreateCardPayload,
  UpdateCardPayload,
} from "../../types/api";
import {
  cardGradeToApiValue,
  cardNationToApiValue,
  cardNationToFormValue,
  CREST_CARD_TYPES,
  isCrestCard,
  isTriggerCardType,
  NATIONLESS_CARD_OPTION,
  normalizeTriggerType,
} from "../../utils/cards.ts";
import {
  cardPrintingFormIsComplete,
  EMPTY_CARD_PRINTING_FORM,
  printingFormPayload,
  printingToForm,
  type CardPrintingFormState,
} from "../cards/cardPrintingFormState.ts";
import { normalizeCardText } from "../../utils/cardText.ts";

export type ManualCardFormState = CardPrintingFormState & {
  name: string;
  grade: string;
  nation: string;
  card_type: string;
  trigger_type?: string;
  skill_text: string;
};

export const EMPTY_MANUAL_CARD_FORM: ManualCardFormState = {
  name: "",
  grade: "",
  nation: "",
  card_type: "Normal Unit",
  trigger_type: "",
  skill_text: "",
  ...EMPTY_CARD_PRINTING_FORM,
};

type EditableCard = Pick<Card,
  "name" | "grade" | "nation" | "card_type" | "trigger_type" | "skill_text" | "primary_printing"
>;

export function cardToManualForm(card: EditableCard): ManualCardFormState {
  const printing = card.primary_printing;
  return {
    name: card.name,
    grade: !isCrestCard(card) && card.grade !== null ? String(card.grade) : "",
    nation: cardNationToFormValue(card.nation),
    card_type: card.card_type,
    trigger_type: card.trigger_type ? normalizeTriggerType(card.trigger_type) : "",
    skill_text: normalizeCardText(card.skill_text),
    ...(printing ? printingToForm(printing) : EMPTY_CARD_PRINTING_FORM),
  };
}

export const DEFAULT_CARD_FORM_OPTIONS: CardFormOptions = {
  grades: [0, 1, 2, 3, 4],
  nations: [
    "Dragon Empire",
    "Dark States",
    "Brandt Gate",
    "Keter Sanctuary",
    "Stoicheia",
    "Lyrical Monasterio",
    NATIONLESS_CARD_OPTION,
  ],
  card_types: [
    "Normal Unit",
    "Trigger Unit",
    "G Unit",
    "Normal Order",
    "Blitz Order",
    "Set Order",
    ...CREST_CARD_TYPES,
  ],
  sets: [],
};

export function withSavedCardSet(
  options: CardFormOptions,
  cardSet: CardSetOption,
): CardFormOptions {
  return {
    ...options,
    sets: [
      ...options.sets.filter((option) => option.code !== cardSet.code),
      cardSet,
    ].sort((left, right) => left.code.localeCompare(right.code)),
  };
}

export function sharedCardFormIsComplete(value: ManualCardFormState) {
  const { name, nation, card_type, grade, trigger_type } = value;
  if (![name, nation, card_type].every((field) => typeof field === "string" && field.trim())) {
    return false;
  }
  if (!isCrestCard(card_type) && (typeof grade !== "string" || !/^[0-4]$/.test(grade))) {
    return false;
  }
  return !isTriggerCardType(card_type) || trigger_type === undefined ||
    trigger_type === "" || Boolean(normalizeTriggerType(trigger_type));
}

export function manualCardFormIsComplete(value: ManualCardFormState) {
  return sharedCardFormIsComplete(value) && cardPrintingFormIsComplete(value);
}

export function updateManualCardType(
  value: ManualCardFormState,
  cardType: string,
) {
  return {
    ...value,
    card_type: cardType,
    trigger_type: isTriggerCardType(cardType) ? value.trigger_type : "",
    grade: isCrestCard(cardType) ? "" : value.grade,
  };
}

function sharedCardPayload(value: ManualCardFormState): CreateCardPayload {
  // Undefined preserves a pre-subtype draft or unknown legacy value on PATCH.
  // Clearing the select sends null. A type change is also enforced by the API.
  const trigger = value.trigger_type;
  return {
    name: value.name,
    grade: cardGradeToApiValue(value),
    nation: cardNationToApiValue(value.nation),
    card_type: value.card_type,
    ...(trigger !== undefined && {
      trigger_type: trigger === "" || !isTriggerCardType(value.card_type)
        ? null
        : normalizeTriggerType(trigger),
    }),
    skill_text: value.skill_text,
  };
}

export function createCardPayload(value: ManualCardFormState): CreateCardPayload {
  return { ...sharedCardPayload(value), ...printingFormPayload(value) };
}

export function updateCardPayload(
  value: ManualCardFormState,
  recoveredPrintingChanges = false,
): UpdateCardPayload {
  // Only drafts from the old combined editor can have pending printing edits.
  return {
    ...sharedCardPayload(value),
    ...(recoveredPrintingChanges && { printing: printingFormPayload(value) }),
  };
}

export function cardAnalysisToManualForm(
  result: CardImageAnalysisResult,
): ManualCardFormState {
  return {
    name: result.fields.name,
    grade: isCrestCard(result.fields.card_type) ? "" : result.fields.grade,
    nation: result.fields.nation,
    card_type: result.fields.card_type || "Normal Unit",
    trigger_type: "",
    skill_text: "",
    artwork: null,
    set_selection: result.fields.set_code,
    set_code: result.fields.set_code,
    set_name: result.fields.set_name,
    card_number: result.fields.card_number,
    rarity: result.fields.rarity,
  };
}
