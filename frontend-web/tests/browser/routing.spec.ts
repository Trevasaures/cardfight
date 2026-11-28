import { expect, test } from "@playwright/test";

test("a direct deck library link loads the built SPA and its same-origin API", async ({ page, baseURL }) => {
  const deckList = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.origin === baseURL && url.pathname === "/api/decks" && response.request().method() === "GET";
  });

  const document = await page.goto("/decks");
  expect(document?.status()).toBe(200);
  expect(document?.headers()["content-type"]).toContain("text/html");
  await expect(page.getByRole("heading", { name: "Deck Library", exact: true })).toBeVisible();

  const response = await deckList;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(Array.isArray(await response.json())).toBe(true);

  const missing = await page.request.get("/api/browser-smoke-missing");
  expect(missing.status()).toBe(404);
  expect(missing.headers()["content-type"]).toContain("application/json");
});
