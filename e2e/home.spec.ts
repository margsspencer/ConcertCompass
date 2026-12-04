import { card, expect, heading, openApp, test, toast } from "./test";

test.describe("home", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("leads with the next on-sale among your artists, then your other shows, then more near you", async ({ page, fake }) => {
    fake.flag("Dusty Hollow Band");
    fake.flag("The Velvet Static");
    await openApp(page);
    await expect(page.getByText("Within 100 mi of Winston-Salem, NC")).toBeVisible();
    const next = page.getByRole("region", { name: "Next on-sale" });
    await expect(next).toContainText("Dusty Hollow Band");
    await expect(next).toContainText("Motorco Stage · Durham, NC");
    await expect(next).toContainText("In 5 days");
    await expect(next).toContainText("We’ll alert you the moment tickets are really on sale");

    await expect(page.locator("#view article.card").first()).toContainText("The Velvet Static");
    await expect(page.getByRole("heading", { name: "More near you" })).toBeVisible();
    await expect(card(page, "Mariah Linden")).toBeVisible();
    await page.getByRole("button", { name: "See all" }).click();
    await expect(heading(page, "Explore")).toBeVisible();
  });

  test("an on-sale show of yours shows its ticket link; the card has date, venue, distance and price", async ({ page, fake }) => {
    fake.flag("The Velvet Static");
    await openApp(page);
    const velvet = card(page, "The Velvet Static");
    await expect(velvet.locator(".date-tile")).toHaveText("Jan7");
    await expect(velvet).toContainText("Ziggy's Basement · Winston-Salem, NC");
    await expect(velvet).toContainText("Thu, Jan 7, 2027 · 0 mi away · from $28");
    await expect(velvet.getByRole("link", { name: "Tickets" })).toHaveAttribute("href", "https://tickets.example.com/event/mock-1");
    await expect(page.getByRole("region", { name: "Next on-sale" })).toHaveCount(0);
  });

  test("tomorrow reads as Tomorrow", async ({ page, fake }) => {
    fake.flag("Dusty Hollow Band");
    fake.shows[1].onsale_at = fake.shows[1].starts_at - 46 * 86400000;
    await openApp(page);
    await expect(page.getByRole("region", { name: "Next on-sale" })).toContainText("Tomorrow");
  });

  test("with no artists it asks for some, and with artists but nothing nearby it suggests a wider radius", async ({ page, fake }) => {
    await openApp(page);
    await expect(page.getByText("Add the artists you listen to")).toBeVisible();

    fake.flag("Kestrel Kane");
    await page.goto("/#home");
    await page.reload();
    await expect(page.getByText("None of your artists are playing nearby yet")).toBeVisible();
    await expect(page.getByRole("button", { name: "Widen your radius" })).toBeVisible();
  });

  test("the heart saves a show, and tapping again unsaves it", async ({ page, fake }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Save Gus Mercer" }).click();
    await expect(toast(page)).toHaveText("Saved. We’ll remind you 7 days before");
    await expect(page.getByRole("button", { name: "Unsave Gus Mercer" })).toHaveAttribute("aria-pressed", "true");
    expect(fake.saved.get(5)).toBe(7);
    await page.getByRole("button", { name: "Unsave Gus Mercer" }).click();
    await expect(toast(page)).toHaveText("Removed from saved");
    await expect(page.getByRole("button", { name: "Save Gus Mercer" })).toBeVisible();
  });

  test("a fan who has a city stored but no session shows the setup again after logging in", async ({ page, fake }) => {
    fake.user.city_id = null;
    await openApp(page, "home").catch(() => {});
    await expect(heading(page, "Where are you?")).toBeVisible();
  });
});
