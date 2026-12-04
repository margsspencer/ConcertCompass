import { expect, heading, pickCity, test, toast } from "./test";

test.describe("first-time setup", () => {
  test.beforeEach(({ fake }) => fake.logIn({ newFan: true }));

  test("three steps take a new fan from nothing to their artists' shows", async ({ page, fake }) => {
    await page.goto("/");
    await expect(heading(page, "Where are you?")).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await pickCity(page, "wins", "Winston-Salem NC");
    await page.getByRole("radio", { name: "100 mi", exact: true }).click();
    await expect(page.getByRole("radio", { name: "100 mi", exact: true })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(heading(page, "Who do you listen to?")).toBeVisible();
    expect(fake.user).toMatchObject({ city_id: 1, radius_miles: 100 });
    await expect(page.getByRole("button", { name: "Skip for now" })).toBeVisible();
    await page.getByLabel("Artist name").pressSequentially("dus");
    await page.getByRole("option", { name: "Dusty Hollow Band" }).click();
    await expect(toast(page)).toHaveText("Dusty Hollow Band added");
    await expect(page.locator(".chip")).toHaveText(["Dusty Hollow Band"]);
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(heading(page, "What’s your limit?")).toBeVisible();
    await page.getByRole("radio", { name: "$60" }).click();
    await page.getByLabel("Email me alerts").uncheck();
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(heading(page, "Your artists nearby")).toBeVisible();
    expect(fake.user).toMatchObject({ price_ceiling: 60, email_alerts: false });
    await expect(toast(page)).toHaveText("You’re set. We’ll alert you when tickets drop.");
    await expect(page.getByRole("region", { name: "Next on-sale" })).toContainText("Dusty Hollow Band");
    await expect(page.locator("#tabs")).toBeVisible();
  });

  test("Back keeps what was picked, and a blank or typed name can be added with Enter", async ({ page }) => {
    await page.goto("/");
    await pickCity(page, "ral", "Raleigh NC");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Add artist" }).click();
    await expect(page.locator(".chip")).toHaveCount(0);
    await page.getByLabel("Artist name").fill("Phoebe Bridgers");
    await page.getByLabel("Artist name").press("Enter");
    await expect(page.locator(".chip")).toHaveText(["Phoebe Bridgers"]);
    await page.getByRole("button", { name: "Unflag Phoebe Bridgers" }).click();
    await expect(page.getByText("No artists yet.")).toBeVisible();

    await page.getByRole("button", { name: "Back" }).click();
    await expect(page.getByLabel("Home city")).toHaveValue("Raleigh, NC");
    await expect(page.getByRole("radio", { name: "100 mi", exact: true })).toHaveAttribute("aria-checked", "true");
  });

  test("suggestions skip artists already on the list and close with Escape", async ({ page, fake }) => {
    fake.flag("Mariah Linden");
    await page.goto("/");
    await pickCity(page, "ral", "Raleigh NC");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Artist name").pressSequentially("ma");
    await expect(page.getByRole("option")).toHaveText(["Marble Tide"]);
    await page.getByLabel("Artist name").press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
    await page.getByLabel("Artist name").fill("m");
    await expect(page.getByRole("listbox")).toBeHidden();
  });

  test("the city box ranks bigger cities first, takes Enter, and empties the choice when edited", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Home city").fill("portland");
    await expect(page.getByRole("option")).toHaveText(["PortlandOR", "PortlandME"]);
    await page.getByLabel("Home city").press("Enter");
    await expect(page.getByLabel("Home city")).toHaveValue("Portland, OR");
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
    await page.getByLabel("Home city").fill("zzz");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
    await page.getByLabel("Home city").fill("dur");
    await page.getByLabel("Home city").press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
    await page.getByLabel("Home city").fill("");
    await expect(page.getByRole("listbox")).toBeHidden();
  });

  test("linking Spotify (demo) during setup flags sample artists; there is no Apple Music button", async ({ page }) => {
    await page.goto("/");
    await pickCity(page, "wins", "Winston-Salem NC");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("button", { name: /Apple/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Link Spotify (demo)" }).click();
    await expect(toast(page)).toHaveText("Linked (demo). Sample artists flagged");
    await expect(page.getByText("Linked to Spotify")).toBeVisible();
    await expect(page.locator(".chip")).toHaveCount(4);
  });

  test("real Spotify sign-in during setup comes back to the same step", async ({ page, fake }) => {
    fake.spotifyOauth = true;
    await page.goto("/");
    await pickCity(page, "wins", "Winston-Salem NC");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Link Spotify", exact: true }).click();
    await expect(toast(page)).toHaveText("Spotify linked. 3 artists flagged");
    await expect(heading(page, "Who do you listen to?")).toBeVisible();
    await expect(page.locator(".chip")).toHaveCount(3);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(heading(page, "Your artists nearby")).toBeVisible();
  });
});
