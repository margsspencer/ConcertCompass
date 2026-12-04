import { badge, card, expect, heading, openApp, tab, test } from "./test";

test.describe("explore", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("nearby shows are grouped by month with on-sale status on each", async ({ page }) => {
    await openApp(page, "explore");
    await expect(page.getByRole("button", { name: "Nearby" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#view article.card")).toHaveCount(6);
    await expect(page.locator("h3.month")).toHaveText(["January 2027", "February 2027"]);
    await expect(card(page, "Dusty Hollow Band", "Motorco Stage").locator(".badge").first()).toHaveText("On sale Wed, Dec 9");
    await expect(card(page, "Oriel Wren")).toContainText("Price not posted");
    await expect(card(page, "Oriel Wren").locator(".badge").first()).toHaveText("On-sale date TBA");
    await expect(card(page, "Oriel Wren").getByRole("link", { name: "Tickets" })).toHaveCount(0);
  });

  test("Everywhere shows far-away shows but still hides the cancelled one; your artists are marked", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    await openApp(page, "explore");
    await page.getByRole("button", { name: "Everywhere" }).click();
    await expect(page.getByText("Every show we know about")).toBeVisible();
    await expect(page.locator("#view article.card")).toHaveCount(7);
    await expect(card(page, "Dusty Hollow Band", "The Bluebird Room")).toContainText("Nashville, TN");
    await expect(page.getByText("Marble Tide")).toHaveCount(0);
    await expect(card(page, "Mariah Linden").locator(".badge.brand")).toHaveText("Your artist");
  });

  test("For you suggests same-genre shows and small venues, never your own artists", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    fake.user.radius_miles = 300;
    await openApp(page, "explore");
    await page.getByRole("button", { name: "For you" }).click();
    await expect(page.getByText("Suggestions only. These never send alerts.")).toBeVisible();
    await expect(card(page, "Dusty Hollow Band").first()).toBeVisible();
    await expect(page.getByText("Mariah Linden")).toHaveCount(0);
    await expect(card(page, "The Velvet Static")).toContainText("Small venue");
  });

  test("For you with nothing to suggest explains why", async ({ page, fake }) => {
    fake.shows = [];
    await openApp(page, "explore");
    await page.getByRole("button", { name: "For you" }).click();
    await expect(page.getByText("Flag artists with genres to see similar shows.")).toBeVisible();
    await expect(page.getByText("No small venues in range")).toBeVisible();
    await page.getByRole("button", { name: "Nearby" }).click();
    await expect(page.getByText("No concerts in your radius")).toBeVisible();
  });

  test("when the server fails the tab says so with a retry, instead of a blank page", async ({ page, fake }) => {
    fake.fail("GET /api/concerts", "Something went wrong.");
    await openApp(page, "alerts");
    await tab(page, "Explore").click();
    await expect(page.getByText("Something went wrong").first()).toBeVisible();
    await expect(badge(page)).toBeHidden();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
