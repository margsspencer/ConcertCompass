import { card, expect, openApp, tab, test } from "./test";

test.describe("discover", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("suggests same-genre shows and small venues nearby, never the flagged artist", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    fake.user.radius_miles = 300;
    await openApp(page, "discover");
    await expect(page.getByText("Suggestions only — these never send alerts.")).toBeVisible();
    await expect(card(page, "Dusty Hollow Band").first()).toBeVisible();
    await expect(page.getByText("Mariah Linden")).toHaveCount(0);
    await expect(card(page, "Gus Mercer").first().locator(".badge.brand")).toHaveCount(0);
    await expect(card(page, "The Velvet Static")).toContainText("Small venue");
  });

  test("with no flagged artists and no city it explains what to do", async ({ page, fake }) => {
    fake.logIn({ newFan: true });
    await openApp(page);
    await tab(page, "Discover").click();
    await expect(page.getByText("Flag artists with genres to see similar shows.")).toBeVisible();
    await expect(page.getByText("No small-venue shows in range.")).toBeVisible();
    await expect(page.getByText("Set your city first.")).toBeVisible();
  });
});
