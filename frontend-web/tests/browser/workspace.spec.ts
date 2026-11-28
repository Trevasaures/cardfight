import { expect, test, type Page } from "@playwright/test";

async function navigate(page: Page, destination: string) {
  const mobileMenu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  const mobile = await mobileMenu.isVisible();
  if (mobile) await mobileMenu.click();

  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: destination, exact: true })
    .click();

  if (mobile) {
    await expect(mobileMenu).toHaveAttribute("aria-expanded", "false");
  }
  await expect(
    page.getByRole("heading", { name: destination, exact: true, level: 1 }),
  ).toBeVisible();
}

async function createDeck(page: Page, name: string) {
  await page.getByRole("button", { name: "Add deck", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New deck", exact: true });
  await editor.getByRole("textbox", { name: "Deck name", exact: true }).fill(name);
  await editor.getByRole("combobox", { name: "Format", exact: true }).selectOption("Standard");
  await editor
    .getByRole("combobox", { name: "Nation logo", exact: true })
    .selectOption("Dragon Empire");
  await editor.getByRole("button", { name: "Save deck", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test("cards, deck builds, and edited match history survive navigation and reload", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  // Each viewport/retry owns its records even when workers share one scratch DB.
  const project = testInfo.project.name.replace(/[^a-zA-Z0-9-]/g, "-");
  const suffix = `${project}-${Date.now()}`;
  const cardName = `Smoke Vanguard ${suffix}`;
  const setCode = `SMOKE-${suffix}`.toUpperCase();
  const firstDeck = `Smoke First ${suffix}`;
  const secondDeck = `Smoke Second ${suffix}`;
  const versionName = `Original build ${suffix}`;
  const copiedVersionName = `Copied build ${suffix}`;
  const matchNotes = `Smoke match ${suffix}`;
  const editedNotes = `${matchNotes} edited through the browser`;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await test.step("Create a shared catalog card through the real form", async () => {
    // Only prerequisite metadata is seeded. The card and workspace mutations
    // below must pass through the built React UI and the same-origin API.
    const set = await request.post("/api/cards/sets", {
      data: { code: setCode, name: `Browser smoke set ${suffix}` },
    });
    await expect(set).toBeOK();

    await page.goto("/cards");
    await expect(page.getByRole("heading", { name: "Card Library", level: 1 })).toBeVisible();
    await page.getByText("Add cards", { exact: true }).click();
    await page.getByText("Card details", { exact: true }).click();
    await page.getByRole("textbox", { name: /^Card name/ }).fill(cardName);
    await page.getByRole("combobox", { name: /^Grade/ }).selectOption("3");
    await page.getByRole("combobox", { name: /^Nation/ }).selectOption("Dragon Empire");
    await page.getByRole("combobox", { name: /^Card type/ }).selectOption("Normal Unit");
    await page.getByRole("combobox", { name: /^Card set/ }).selectOption(setCode);
    await page.getByRole("textbox", { name: /^Card number/ }).fill("SMOKE/001");
    await page.getByRole("textbox", { name: /^Rarity/ }).fill("C");
    await page
      .getByRole("textbox", { name: "Ability text (optional)", exact: true })
      .fill("Synthetic card for the isolated browser smoke workspace.");
    const [created] = await Promise.all([
      page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/api/cards" &&
        response.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Create card", exact: true }).click(),
    ]);
    expect(created.status()).toBe(201);

    await page.getByPlaceholder("Search name, set, number, rarity, skill...").fill(cardName);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("button", { name: cardName, exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: cardName, exact: true })).toBeVisible();
  });

  await test.step("Create two decks and a version containing the new card", async () => {
    // Uses the desktop sidebar or opens/closes the actual mobile menu.
    await navigate(page, "Deck Library");
    await createDeck(page, firstDeck);
    await createDeck(page, secondDeck);
    await page
      .getByRole("link", { name: `Open ${firstDeck} in deck builder`, exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Deck Builder", level: 1 })).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Deck", exact: true }).locator("option:checked"),
    ).toHaveText(firstDeck);

    // A deck without versions opens the new-version form automatically.
    await page.getByRole("textbox", { name: /^Name(?:\s*\*)?$/ }).fill(versionName);
    await page.getByRole("button", { name: "Create version", exact: true }).click();
    const versions = page.getByRole("combobox", { name: "Version", exact: true });
    await expect(versions.locator("option:checked")).toHaveText(`${versionName} · Active`);

    const catalog = page.getByRole("region", { name: "Card catalog", exact: true });
    await catalog.getByRole("textbox", { name: "Search builder catalog", exact: true }).fill(cardName);
    await catalog.getByRole("button", { name: "Search cards", exact: true }).click();
    await catalog
      .getByRole("button")
      .filter({ has: page.getByText(cardName, { exact: true }) })
      .click();
    await catalog.getByRole("combobox", { name: "Zone", exact: true }).selectOption("main");
    await catalog.getByRole("spinbutton", { name: "Copies", exact: true }).fill("1");
    await catalog.getByRole("button", { name: "Add 1 copy", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "Deck list", exact: true })
        .getByRole("article", { name: cardName, exact: true }),
    ).toBeVisible();

    const sourceVersion = await versions.inputValue();
    await page.getByRole("button", { name: "New version", exact: true }).click();
    await page.getByRole("textbox", { name: /^Name(?:\s*\*)?$/ }).fill(copiedVersionName);
    await page.getByRole("combobox", { name: /^Start from/ }).selectOption(sourceVersion);
    await page.getByRole("button", { name: "Create version", exact: true }).click();
    await expect(versions.locator("option:checked")).toHaveText(`${copiedVersionName} · Active`);
    await expect(
      page.getByRole("region", { name: "Deck list", exact: true })
        .getByRole("article", { name: cardName, exact: true }),
    ).toBeVisible();
  });

  await test.step("Record a deterministic matchup through Play Lab", async () => {
    await navigate(page, "Play Lab");
    await page.getByRole("group", { name: "Match format", exact: true })
      .getByRole("button", { name: "Standard", exact: true }).click();
    await page.getByRole("button", { name: "Custom matchup", exact: true }).click();
    await page.getByRole("combobox", { name: "Deck one", exact: true })
      .selectOption({ label: `${firstDeck} — Standard` });
    await page.getByRole("combobox", { name: "Deck two", exact: true })
      .selectOption({ label: `${secondDeck} — Standard` });
    await page.getByRole("button", { name: "Create matchup", exact: true }).click();
    await page.getByRole("group", { name: "First player", exact: true })
      .getByRole("button", { name: firstDeck, exact: true }).click();
    await page.getByRole("group", { name: "Winner", exact: true })
      .getByRole("button", { name: firstDeck, exact: true }).click();
    await page.getByRole("textbox", { name: "Match notes", exact: true }).fill(matchNotes);
    await page.getByRole("button", { name: "Save match", exact: true }).click();
    await expect(page.getByText(
      "Match saved. The records are updated and the battle is logged.", { exact: true },
    )).toBeVisible();
  });

  await test.step("Edit the saved match and verify persisted deep links", async () => {
    await navigate(page, "Match History");
    const search = page.getByRole("textbox", { name: "Search decks or match notes", exact: true });
    await search.fill(matchNotes);
    const match = page.getByRole("article").filter({ hasText: matchNotes });
    await expect(match).toHaveCount(1);
    await expect(match).toContainText(`${firstDeck} won`);
    await match.getByRole("button", {
      name: `Edit ${firstDeck} versus ${secondDeck} match`, exact: true,
    }).click();
    const editor = page.getByRole("dialog", { name: "Edit match", exact: true });
    await expect(editor.getByRole("textbox", { name: "Notes", exact: true })).toHaveValue(matchNotes);
    await editor.getByRole("textbox", { name: "Notes", exact: true }).fill(editedNotes);
    await editor.getByRole("combobox", { name: "Winner", exact: true })
      .selectOption({ label: secondDeck });
    await editor.getByRole("combobox", { name: "First player", exact: true })
      .selectOption({ label: secondDeck });
    await editor.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(match).toContainText(editedNotes);
    await expect(match).toContainText(`${secondDeck} won`);

    // New documents must load the built SPA and lazy chunks on deep routes.
    await page.goto("/matches");
    await expect(search).toHaveValue(matchNotes);
    await expect(match).toContainText(editedNotes);
    await page.reload();
    await expect(match).toContainText(`${secondDeck} won`);
    await expect(match).toContainText(`First player: ${secondDeck}`);

    await page.goto("/deck-builder");
    await expect(
      page.getByRole("combobox", { name: "Version", exact: true }).locator("option:checked"),
    ).toHaveText(`${copiedVersionName} · Active`);
    await expect(
      page.getByRole("region", { name: "Deck list", exact: true })
        .getByRole("article", { name: cardName, exact: true }),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
