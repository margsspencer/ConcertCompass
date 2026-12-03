import { badge, card, expect, openApp, tab, test, toast } from "./test";

test.describe("concerts", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("lists nearby shows with venue, distance, price and on-sale status", async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole("button", { name: "Within 100 mi" })).toHaveAttribute("aria-pressed", "true");
    const cards = page.locator("#view article.card");
    await expect(cards).toHaveCount(6);

    const velvet = card(page, "The Velvet Static");
    await expect(velvet).toContainText("Ziggy's Basement · Winston-Salem, NC");
    await expect(velvet).toContainText("Thu, Jan 7, 2027 · 0 mi away · from $28");
    await expect(velvet.locator(".badge")).toHaveText(["On sale", "Small venue"]);
    await expect(velvet.getByRole("link", { name: "Tickets" })).toHaveAttribute("href", "https://tickets.example.com/event/mock-1");

    await expect(card(page, "Dusty Hollow Band", "Motorco Stage").locator(".badge").first()).toHaveText("On sale Wed, Dec 9, 2026");
    await expect(card(page, "Oriel Wren")).toContainText("Price not posted");
    await expect(card(page, "Oriel Wren").locator(".badge").first()).toHaveText("On-sale date TBA");
    await expect(card(page, "Oriel Wren").getByRole("link", { name: "Tickets" })).toHaveCount(0);
  });

  test("Everywhere shows far-away shows too but still hides the cancelled one", async ({ page }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Everywhere" }).click();
    await expect(page.locator("#view article.card")).toHaveCount(7);
    await expect(card(page, "Dusty Hollow Band", "The Bluebird Room")).toContainText("Nashville, TN");
    await expect(page.getByText("Marble Tide")).toHaveCount(0);
  });

  test("flagged artists get a Flagged badge", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    await openApp(page);
    await expect(card(page, "Mariah Linden").locator(".badge.brand")).toHaveText("Flagged");
    await expect(card(page, "Oriel Wren").locator(".badge.brand")).toHaveCount(0);
  });

  test("a fan with no city starts on Settings, and Concerts asks for a city with a button back to Settings", async ({ page, fake }) => {
    fake.logIn({ newFan: true });
    await openApp(page);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await tab(page, "Concerts").click();
    await expect(page.getByText("Set your city first.")).toBeVisible();
    await expect(page.getByText("No concerts match your radius. Try a larger radius in Settings.")).toBeVisible();
    await page.getByRole("button", { name: "Open settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(tab(page, "Settings")).toHaveAttribute("aria-current", "page");
  });

  test("when the server fails the tab shows the error instead of a blank page", async ({ page, fake }) => {
    fake.fail("GET /api/concerts", "Something went wrong.");
    await openApp(page, "alerts");
    await tab(page, "Concerts").click();
    await expect(page.locator("#view .empty")).toHaveText("Something went wrong.");
    await expect(badge(page)).toBeHidden();
  });

  test("saving a show from the list asks for a 7 day reminder, and Unsave takes it back", async ({ page, fake }) => {
    await openApp(page);
    await card(page, "Mariah Linden").getByRole("button", { name: "Save" }).click();
    await expect(toast(page)).toHaveText("Saved — we’ll remind you 7 days before");
    await expect(card(page, "Mariah Linden")).toContainText("Reminder 7 days before");
    expect(fake.saved.get(3)).toBe(7);

    await card(page, "Mariah Linden").getByRole("button", { name: "Unsave" }).click();
    await expect(toast(page)).toHaveText("Removed from saved");
    await expect(card(page, "Mariah Linden").getByRole("button", { name: "Save" })).toBeVisible();
  });
});
