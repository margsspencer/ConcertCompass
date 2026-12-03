import { expect, openApp, test, toast } from "./test";

test.describe("settings", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("saves home city, radius, price ceiling and email alerts", async ({ page, fake }) => {
    await openApp(page, "settings");
    await page.getByLabel("Home city").selectOption({ label: "Raleigh, NC" });
    await page.getByLabel("Travel radius (miles)").fill("250");
    await page.getByLabel("Price ceiling ($)").fill("");
    await page.getByLabel("Email me alerts").uncheck();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(toast(page)).toHaveText("Preferences saved");
    expect(fake.user).toMatchObject({ city_id: 2, radius_miles: 250, price_ceiling: null, email_alerts: false });

    await page.getByRole("button", { name: "Concerts" }).click();
    await expect(page.getByRole("button", { name: "Within 250 mi" })).toBeVisible();
  });

  test("a bad radius shows the server's message", async ({ page }) => {
    await openApp(page, "settings");
    await page.getByLabel("Travel radius (miles)").fill("0");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(toast(page)).toHaveText("Radius must be 1–3000 miles.");
  });

  test("flags an artist by hand with a genre, ignores a blank name, and the × unflags it", async ({ page, fake }) => {
    await openApp(page, "settings");
    await expect(page.locator(".chips")).toHaveText("None yet");
    await page.getByRole("button", { name: "Add artist" }).click();
    expect(fake.requests).not.toContain("POST /api/me/artists");

    await page.getByPlaceholder("Artist name").fill("Phoebe Bridgers");
    await page.getByPlaceholder("Genre (optional)").fill("Indie");
    await page.getByRole("button", { name: "Add artist" }).click();
    await expect(page.locator(".chip")).toHaveText(["Phoebe Bridgers · indie×"]);

    await page.getByRole("button", { name: "Unflag Phoebe Bridgers" }).click();
    await expect(page.locator(".chips")).toHaveText("None yet");
  });

  test("linking Apple Music (demo) flags its top artists and Disconnect deletes only those", async ({ page, fake }) => {
    fake.flag("Hozier");
    await openApp(page, "settings");
    await expect(page.getByRole("button", { name: "Link Spotify (demo)" })).toBeVisible();
    await page.getByRole("button", { name: "Link Apple Music (demo)" }).click();
    await expect(toast(page)).toHaveText("Linked (demo) — sample artists flagged");
    await expect(page.getByText("Linked to Apple Music. Disconnecting deletes the artists it imported.")).toBeVisible();
    await expect(page.locator(".chip")).toHaveCount(5);
    await expect(page.locator(".chip").filter({ hasText: "Juno Vale" })).toContainText("(apple)");

    await page.getByRole("button", { name: "Disconnect" }).click();
    await expect(toast(page)).toHaveText("Disconnected and imported artists deleted");
    await expect(page.locator(".chip")).toHaveText(["Hozier×"]);
  });

  test("linking Spotify (demo) says it is linked to Spotify", async ({ page }) => {
    await openApp(page, "settings");
    await page.getByRole("button", { name: "Link Spotify (demo)" }).click();
    await expect(page.getByText("Linked to Spotify.", { exact: false })).toBeVisible();
  });

  test("real Spotify sign-in goes out to Spotify and comes back with the artists flagged", async ({ page, fake }) => {
    fake.spotifyOauth = true;
    await openApp(page, "settings");
    await expect(page.getByText("You sign in on Spotify’s own page", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Link Spotify", exact: true }).click();
    await expect(toast(page)).toHaveText("Spotify linked — 3 artists flagged");
    await expect(page).toHaveURL(/\/#settings$/);
    await expect(page.locator(".chip")).toHaveCount(3);
  });

  for (const [result, message] of [
    ["denied", "Spotify link cancelled."],
    ["expired", "That Spotify sign-in expired. Please try again."],
    ["not-allowed", "This Spotify account isn’t on the app’s tester list yet. Ask the team to add your Spotify email."],
    ["error", "Couldn’t link Spotify. Please try again."],
    ["something-new", "Couldn’t link Spotify. Please try again."],
  ]) {
    test(`coming back from Spotify with "${result}" explains what happened`, async ({ page }) => {
      await page.goto(`/?spotify=${result}#settings`);
      await expect(toast(page)).toHaveText(message);
    });
  }

  test("a Spotify account with no listening history gets told to add artists by hand", async ({ page }) => {
    await page.goto("/?spotify=linked&n=0#settings");
    await expect(toast(page)).toHaveText("Spotify linked, but it had no top artists yet. Add some by hand below.");
  });

  test("the Demo panel is hidden when demo mode is off", async ({ page, fake }) => {
    fake.demo = false;
    await openApp(page, "settings");
    await expect(page.getByRole("heading", { name: "Flagged artists" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Demo controls" })).toHaveCount(0);
  });
});
