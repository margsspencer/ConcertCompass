import { expect, heading, openApp, pickCity, test, toast } from "./test";

test.describe("settings", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("opens from the profile button and saves city, radius, price ceiling and email alerts", async ({ page, fake }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Settings" }).click();
    await expect(heading(page, "Settings")).toBeVisible();
    await expect(page.getByRole("button", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("fan@example.com")).toBeVisible();
    await pickCity(page, "ral", "Raleigh NC");
    await page.getByLabel("Travel radius (miles)").fill("250");
    await page.getByLabel("Price ceiling ($)").fill("");
    await page.getByLabel("Email me alerts").uncheck();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(toast(page)).toHaveText("Preferences saved");
    expect(fake.user).toMatchObject({ city_id: 2, radius_miles: 250, price_ceiling: null, email_alerts: false });

    await page.locator("#tabs").getByRole("button", { name: "Home" }).click();
    await expect(page.getByText("Within 250 mi of Raleigh, NC")).toBeVisible();
  });

  test("a bad radius shows the server's message", async ({ page }) => {
    await openApp(page, "settings");
    await page.getByLabel("Travel radius (miles)").fill("0");
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(toast(page)).toHaveText("Radius must be 1–3000 miles.");
  });

  test("artists and the music account live on the Artists tab, not here", async ({ page }) => {
    await openApp(page, "settings");
    await expect(page.getByText("Your artists and music account are on the Artists tab.")).toBeVisible();
    await expect(page.getByLabel("Artist name")).toHaveCount(0);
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

  test("the Demo button is hidden when demo mode is off, and an unknown page falls back to Home", async ({ page, fake }) => {
    fake.demo = false;
    await openApp(page, "nowhere");
    await expect(heading(page, "Your artists nearby")).toBeVisible();
    await expect(page.locator("#demo")).toBeHidden();
  });
});
