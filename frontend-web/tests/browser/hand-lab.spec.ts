import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

async function createRecord(
  request: APIRequestContext,
  path: string,
  data: Record<string, unknown>,
): Promise<{ id: number }> {
  const response = await request.post(path, { data });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

test("Hand Lab recovers the mulligan, hand order, and Undo after navigation and refresh", async ({ page, request }, testInfo) => {
  const suffix = `${randomUUID().slice(0, 8)}-${testInfo.project.name}`;
  const deckName = `Browser Hand Lab ${suffix}`;
  const deck = await createRecord(request, "/api/decks", {
    name: deckName,
    type: "Standard",
  });
  const version = await createRecord(request, `/api/decks/${deck.id}/versions`, {
    version_name: `Recovery build ${suffix}`,
  });

  // Unique one-copy units make a replaced card distinguishable from every draw.
  // Hand Lab supports incomplete practice lists with at least five main cards.
  for (let index = 0; index < 9; index++) {
    const starter = index === 0;
    const card = await createRecord(request, "/api/cards", {
      name: `${starter ? "Browser starter" : `Browser unit ${index}`} ${suffix}`,
      card_type: "Normal Unit",
      grade: starter ? 0 : 1,
      power: starter ? 6000 : 8000,
    });
    await createRecord(request, `/api/deck-versions/${version.id}/cards`, {
      card_id: card.id,
      quantity: 1,
      zone: starter ? "ride" : "main",
      sort_order: index,
    });
  }

  await page.goto("/hand-lab");
  await expect(page.getByRole("heading", { name: "Hand Lab", exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Practice deck" }).selectOption({ label: deckName });
  await expect(page.getByRole("combobox", { name: "Practice version" })).toHaveValue(String(version.id));

  const table = page.getByRole("region", { name: "Solo playtest table" });
  const hand = table.getByRole("group", { name: "Cards in hand" });
  const handCards = hand.getByRole("button");
  await table.getByRole("button", { name: "Go first", exact: true }).click();
  await table.getByRole("button", { name: "Deal five", exact: true }).click();
  await expect(handCards).toHaveCount(5);
  const openingHand = await handCards.allTextContents();

  await handCards.first().click();
  await expect(handCards.first()).toHaveAttribute("aria-pressed", "true");
  await table.getByRole("button", { name: "Redraw 1", exact: true }).click();
  const draw = table.getByRole("button", { name: "Draw 1", exact: true });
  await expect(draw).toBeEnabled();
  await expect(handCards).toHaveCount(5);
  const keptHand = await handCards.allTextContents();
  expect(keptHand.slice(0, 4)).toEqual(openingHand.slice(1));
  expect(keptHand).not.toContain(openingHand[0]);

  await draw.click();
  await expect(handCards).toHaveCount(6);
  const drawnHand = await handCards.allTextContents();
  expect(drawnHand.slice(0, 5)).toEqual(keptHand);
  await expect(table.getByRole("button", { name: "Inspect Hand, 6 cards", exact: true })).toBeVisible();
  await expect(table.getByText("Manual effects & costs · Saved in this tab", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Builder", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Deck Builder", exact: true })).toBeVisible();
  await page.goBack();
  await expect(handCards).toHaveCount(6);
  await expect.poll(() => handCards.allTextContents()).toEqual(drawnHand);

  await page.reload();
  await expect(handCards).toHaveCount(6);
  await expect.poll(() => handCards.allTextContents()).toEqual(drawnHand);
  await expect(table.getByText("Manual effects & costs · Saved in this tab", { exact: true })).toBeVisible();
  await table.getByRole("button", { name: "Undo last action" }).click();
  await expect(handCards).toHaveCount(5);
  await expect.poll(() => handCards.allTextContents()).toEqual(keptHand);
  await expect(table.getByRole("button", { name: "Inspect Hand, 5 cards", exact: true })).toBeVisible();

  await page.reload();
  await expect(handCards).toHaveCount(5);
  await expect.poll(() => handCards.allTextContents()).toEqual(keptHand);
});

async function legionCard(request: APIRequestContext, name: string, cardNumber: string) {
  const response = await request.get("/api/cards", { params: { q: cardNumber } });
  expect(response.ok()).toBe(true);
  const cards: { id: number; name: string }[] = await response.json();
  return cards.find((card) => card.name === name) ?? createRecord(request, "/api/cards", {
    name,
    card_type: "Normal Unit",
    nation: "Brandt Gate",
    grade: 3,
    power: 13000,
    set_code: cardNumber.split("/")[0],
    card_number: cardNumber,
  });
}

test("Hand Lab forms D-Legion, restores it, and forms it again after reriding", async ({ page, request }, testInfo) => {
  const suffix = `${randomUUID().slice(0, 8)}-${testInfo.project.name}`;
  const deckName = `D-Legion ${suffix}`;
  const leaderName = "Super Dimensional Robo, Daikaiser";
  const mateName = "Super Dimensional Robo, Daiyusha";
  const deck = await createRecord(request, "/api/decks", { name: deckName, type: "Standard" });
  const version = await createRecord(request, `/api/decks/${deck.id}/versions`, {
    version_name: `D-Legion test ${suffix}`,
  });
  const entries = [
    await legionCard(request, leaderName, "DZ-BT09/008EN"),
    await legionCard(request, mateName, "DZ-BT03/011EN"),
  ];
  const frontName = `Front Trigger ${suffix}`;
  const criticalName = `Lourus Yellow ${suffix} (Critical)`;
  const returnUnit = `Return unit ${suffix}`;
  const normals = [mateName, returnUnit, `Reserve ${suffix}`, `Guardian ${suffix} (Sentinel)`];
  const excluded = [`Treuse Green ${suffix} (Heal)`, `Over unit ${suffix} (OverTrigger)`];
  const triggers = [criticalName, frontName, ...excluded];
  const returnedNames = [mateName, returnUnit, criticalName, frontName];
  for (const name of [...normals.slice(1), ...triggers]) {
    const trigger = triggers.includes(name);
    entries.push(await createRecord(request, "/api/cards", {
      name, card_type: trigger ? "Trigger Unit" : "Normal Unit", grade: trigger ? 0 : 1,
    }));
  }
  entries.push(await createRecord(request, "/api/cards", {
    name: `Starter ${suffix}`, card_type: "Normal Unit", grade: 0, power: 6000,
  }));
  for (const [index, card] of entries.entries()) {
    await createRecord(request, `/api/deck-versions/${version.id}/cards`, {
      card_id: card.id, quantity: index === 0 ? 2 : 1,
      zone: index === entries.length - 1 ? "ride" : "main",
      sort_order: index,
    });
  }

  await page.goto("/hand-lab");
  await page.getByRole("combobox", { name: "Practice deck" }).selectOption({ label: deckName });
  await expect(page.getByRole("combobox", { name: "Practice version" })).toHaveValue(String(version.id));
  const table = page.getByRole("region", { name: "Solo playtest table" });
  const hand = table.getByRole("group", { name: "Cards in hand" });
  const act = (name: string) => table.getByRole("button", { name, exact: true });
  const cardInHand = (name: string) => hand.getByRole("button", { name: `Select ${name}, card`, exact: false });
  const rideDaikaiser = async () => {
    await cardInHand(leaderName).first().click();
    await table.getByRole("combobox", { name: "Move destination" }).selectOption("vanguard");
    await act("Move").click();
  };
  const discard = async (names: string[]) => {
    for (const name of names) await cardInHand(name).click();
    await act("Discard").click();
  };

  for (const name of ["Go first", "Deal five", "Keep hand", "Draw phase · +1", "ride phase"]) {
    await act(name).click();
  }
  // Draw the rest of the fixture before riding so any shuffle works.
  for (let extra = 0; extra < 4; extra++) await act("Draw 1").click();
  await rideDaikaiser();
  await act("main phase").click();
  await discard([...normals, criticalName, ...excluded]);

  const form = table.locator("details").filter({ has: page.locator("summary").filter({ hasText: /^D-Legion$/ }) });
  const pair = table.getByRole("group", { name: "D-Legion Vanguard" });
  const grade = form.getByRole("combobox", { name: "Opponent’s Vanguard grade" });
  await form.locator("summary").click();
  await grade.selectOption("3");
  await expect(form.getByRole("checkbox")).toHaveCount(5);
  await expect(form.getByText(/unclassified triggers/)).toHaveCount(0);
  await expect(form.getByText(/0\/2 triggers selected · 1 eligible trigger in Drop/)).toBeVisible();
  const costCard = (name: string) => form.getByRole("checkbox", { name: `${name} · copy 1` });
  for (const name of excluded) await expect(costCard(name)).toHaveCount(0);
  for (const name of normals) await costCard(name).check();
  await expect(costCard(criticalName)).toBeDisabled();
  await costCard(normals[3]).uncheck();
  await costCard(criticalName).check();
  await expect(form.getByText(/4\/4 cards · 1\/2 triggers selected/)).toBeVisible();

  await discard([frontName]);
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Confirm D-Legion" })).toBeDisabled();
  await expect(form.getByText("Set the Trigger type in Card Library for unclassified triggers in Drop.")).toBeVisible();
  await expect(form.getByRole("checkbox", { name: new RegExp(frontName) })).toHaveCount(0);

  await page.goto("/cards");
  await page.getByPlaceholder("Search name, set, number, rarity, skill...").fill(frontName);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const frontCard = page.getByRole("article").filter({ has: page.getByRole("button", { name: frontName, exact: true }) });
  await frontCard.getByRole("button", { name: "Edit card", exact: true }).click();
  await page.getByRole("combobox", { name: "Trigger type", exact: true }).selectOption("Front");
  const [savedFront] = await Promise.all([
    page.waitForResponse((response) => /^\/api\/cards\/\d+$/.test(new URL(response.url()).pathname) && response.request().method() === "PATCH"),
    page.getByRole("button", { name: "Save card changes", exact: true }).click(),
  ]);
  expect(savedFront.ok(), await savedFront.text()).toBe(true);
  expect(await savedFront.json()).toMatchObject({ name: frontName, trigger_type: "Front" });
  await page.goto("/hand-lab");

  const formPair = async (rememberedGrade = false) => {
    await form.locator("summary").click();
    if (rememberedGrade) {
      await expect(grade).toHaveValue("3");
    } else {
      await grade.selectOption("2");
      await expect(form.getByRole("checkbox")).toHaveCount(0);
      await grade.selectOption("3");
    }
    for (const name of returnedNames) await costCard(name).check();
    await expect(form.getByText(/4\/4 cards · 2\/2 triggers selected/)).toBeVisible();
    await form.getByRole("combobox", { name: "Legion Mate" }).selectOption({ label: `${mateName} · copy 1` });
    await form.getByRole("button", { name: "Confirm D-Legion" }).click();
    await expect(pair.getByRole("button", { name: `Select ${mateName} as Legion Mate` })).toBeVisible();
    await expect(pair.getByLabel("D-Legion attack power")).toHaveText("Attack power 26,000");
    await expect(table.getByText("D-Legion active. Ride another eligible Leader to use it again.")).toBeVisible();
  };

  // A returned card must not remain actionable through the inspector after shuffling.
  await table.getByRole("combobox", { name: "Inspect zone", exact: true }).selectOption("drop");
  await table.getByRole("group", { name: "Drop cards", exact: true })
    .getByRole("button", { name: `Select ${criticalName}, card` }).click();
  await expect(act("Clear card selection")).toBeVisible();
  await formPair();
  await expect(act("Clear card selection")).toHaveCount(0);

  const mate = pair.getByRole("button", { name: `Select ${mateName} as Legion Mate` });
  const leader = pair.getByRole("button", { name: `Select ${leaderName} in Vanguard` });
  await expect(mate).toHaveAttribute("data-drop-zone", "vanguard");
  await expect(leader).toHaveAttribute("data-drop-zone", "vanguard");
  await mate.click();
  await expect(pair.getByRole("button", { name: `Deselect ${mateName} as Legion Mate` }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(leader).toHaveAttribute("aria-pressed", "false");
  await expect(leader).not.toHaveClass(/is-selected/);
  await act("Clear card selection").click();
  await page.reload();
  await expect(pair).toBeVisible();
  await act("Undo last action").click();
  await expect(pair).toHaveCount(0);
  await formPair();

  for (const name of ["End phase", "End turn", "Start my turn", "Draw phase · +1", "ride phase"]) {
    await act(name).click();
  }
  await rideDaikaiser();
  await expect(pair).toHaveCount(0);
  await expect(act("Inspect Soul, 3 cards")).toBeVisible();
  await act("Undo last action").click();
  await expect(pair).toBeVisible();

  await rideDaikaiser();
  await act("Draw 1").click();
  await act("Draw 1").click();
  await act("main phase").click();
  // Return the same four physical cards to Drop and recycle them again.
  await table.getByRole("button", { name: /^Soul blast soul card .*Daiyusha/ }).click();
  await discard(returnedNames.slice(1));
  await formPair(true);
  await expect(act("Inspect Soul, 2 cards")).toBeVisible();
});
