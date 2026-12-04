import { card, expect, heading, openApp, tab, test, toast } from "./test";

test.describe("artists", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("starts empty, then searching adds an artist and their shows appear at any distance", async ({ page }) => {
    await openApp(page, "artists");
    await expect(tab(page, "Artists")).toHaveAttribute("aria-current", "page");
    await expect(heading(page, "Your artists")).toBeVisible();
    await expect(page.getByText("No artists yet").first()).toBeVisible();

    await page.getByLabel("Artist name").pressSequentially("dus");
    await page.getByRole("option", { name: "Dusty Hollow Band" }).click();
    await expect(toast(page)).toHaveText("Dusty Hollow Band added");
    await expect(page.locator(".chip")).toHaveText(["Dusty Hollow Band"]);
    await expect(page.getByText("2 shows, any distance")).toBeVisible();
    await expect(card(page, "Dusty Hollow Band", "The Bluebird Room")).toContainText("Nashville, TN");
    await expect(card(page, "Dusty Hollow Band", "Motorco Stage")).toBeVisible();
  });

  test("an artist with nothing announced is listed as quiet, and the × unflags", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    fake.flag("Kestrel Kane");
    await openApp(page, "artists");
    await expect(page.getByText("1 show, any distance")).toBeVisible();
    await expect(page.getByText("No shows announced yet for Kestrel Kane. We’ll alert you when one is.")).toBeVisible();
    await page.getByRole("button", { name: "Unflag Kestrel Kane" }).click();
    await expect(page.locator(".chip")).toHaveText(["Mariah Linden"]);
    await expect(page.getByText("No shows announced yet", { exact: false })).toHaveCount(0);
  });

  test("Link Spotify (demo) imports sample artists; Disconnect deletes only those", async ({ page, fake }) => {
    fake.flag("Hozier");
    await openApp(page, "artists");
    await expect(page.getByRole("button", { name: /Apple/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Link Spotify (demo)" }).click();
    await expect(page.getByText("Linked to Spotify. Disconnecting deletes the artists it imported.")).toBeVisible();
    await expect(page.locator(".chip")).toHaveCount(5);
    await expect(page.locator(".chip").filter({ hasText: "Neon Parade" })).toContainText("Spotify");
    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(toast(page)).toHaveText("Disconnected and imported artists deleted");
    await expect(page.locator(".chip")).toHaveText(["Hozier"]);
  });

  test("real Spotify sign-in goes out to Spotify and comes back with the artists flagged", async ({ page, fake }) => {
    fake.spotifyOauth = true;
    await openApp(page, "artists");
    await page.getByRole("button", { name: "Link Spotify", exact: true }).click();
    await expect(toast(page)).toHaveText("Spotify linked. 3 artists flagged");
    await expect(page).toHaveURL(/\/#artists$/);
    await expect(page.locator(".chip")).toHaveCount(3);
  });

  test("Home's Add artists button opens this tab", async ({ page }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Add artists" }).click();
    await expect(heading(page, "Your artists")).toBeVisible();
  });
});
