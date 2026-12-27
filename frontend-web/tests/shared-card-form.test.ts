import assert from "node:assert/strict";
import test from "node:test";
import {
  cardToManualForm,
  createCardPayload,
  EMPTY_MANUAL_CARD_FORM,
  manualCardFormIsComplete,
  sharedCardFormIsComplete,
  updateCardPayload,
  updateManualCardType,
} from "../src/components/deck-builder/manualCardFormState.ts";

const sharedDetails = {
  ...EMPTY_MANUAL_CARD_FORM,
  name: "Catalog unit",
  nation: "Lyrical Monasterio",
  card_type: "Normal Unit",
  grade: "0",
};

const triggerDetails = {
  ...sharedDetails, card_type: "Trigger Unit", trigger_type: " frONT Trigger ",
};

test("creation and shared edits normalize the same trigger without leaking printing fields", () => {
  const draft = { ...triggerDetails, card_number: "DZ-TEST/001" };
  const shared = updateCardPayload(draft);
  const created = createCardPayload(draft);
  assert.ok(sharedCardFormIsComplete(draft));
  assert.equal(shared.trigger_type, "Front");
  assert.equal(created.trigger_type, shared.trigger_type);
  assert.equal(created.card_number, draft.card_number);
  assert.equal("card_number" in shared, false);
  assert.equal("printing" in shared, false);
  assert.equal(updateCardPayload(draft, true).printing?.card_number, draft.card_number);
  assert.equal(updateCardPayload(updateManualCardType(draft, "Normal Unit")).trigger_type, null);
  assert.equal(updateCardPayload({ ...draft, trigger_type: "" }).trigger_type, null);
});

test("old drafts and unknown stored subtypes survive unrelated catalog edits", () => {
  const legacy = cardToManualForm({
    ...triggerDetails, grade: 0, trigger_type: "Legacy", primary_printing: null,
  });
  for (const draft of [legacy, { ...triggerDetails, trigger_type: undefined }]) {
    assert.ok(sharedCardFormIsComplete(draft));
    assert.equal("trigger_type" in updateCardPayload(draft), false);
  }
});

test("malformed draft fields cannot enable a card save", () => {
  for (const trigger_type of ["unknown", " ", false, 1, null, ["Front"], {}]) {
    const draft = JSON.parse(JSON.stringify({ ...triggerDetails, trigger_type }));
    assert.equal(sharedCardFormIsComplete(draft), false);
  }
  for (const grade of ["-1", "0.5", "5", "0x0", "  "]) {
    assert.equal(sharedCardFormIsComplete({ ...triggerDetails, grade }), false);
  }
  for (const field of ["name", "nation", "card_type", "grade", "card_number"]) {
    const draft = JSON.parse(JSON.stringify({
      ...triggerDetails, set_code: "TEST", set_name: "Test", card_number: "001",
      rarity: "C", [field]: {},
    }));
    assert.equal(manualCardFormIsComplete(draft), false);
  }
});

test("shared card editing does not require printing metadata or artwork", () => {
  assert.equal(sharedCardFormIsComplete(sharedDetails), true);
  assert.equal(manualCardFormIsComplete(sharedDetails), false);
  for (const field of ["name", "nation", "card_type", "grade"] as const) {
    assert.equal(
      sharedCardFormIsComplete({ ...sharedDetails, [field]: "  " }),
      false,
      `${field} is still required for a shared unit edit`,
    );
  }
});

test("grade-less crests can be edited without inventing a grade or printing", () => {
  for (const card_type of ["Crest", "Ride Deck Crest"]) {
    const crest = { ...sharedDetails, card_type, grade: "" };
    assert.equal(sharedCardFormIsComplete(crest), true);
    assert.equal(manualCardFormIsComplete(crest), false);
  }
});

test("new card creation still requires its initial printing metadata", () => {
  const complete = {
    ...sharedDetails,
    set_code: "DZ-BT01",
    set_name: "Fated Clash",
    card_number: "DZ-BT01/001",
    rarity: "RRR",
  };
  assert.equal(manualCardFormIsComplete(complete), true);
  for (const field of ["set_code", "set_name", "card_number", "rarity"] as const) {
    const missingPrintingField = { ...complete, [field]: "  " };
    assert.equal(manualCardFormIsComplete(missingPrintingField), false);
    assert.equal(sharedCardFormIsComplete(missingPrintingField), true);
  }
});
