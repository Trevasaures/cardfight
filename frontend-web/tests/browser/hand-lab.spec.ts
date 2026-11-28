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
