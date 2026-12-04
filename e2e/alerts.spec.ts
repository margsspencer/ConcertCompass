import type { Page } from "@playwright/test";
import { badge, card, expect, heading, openApp, tab, test } from "./test";

// The Demo drawer stands in for Ticketmaster changing a listing, then runs the alert engine.
async function simulate(page: Page, concert: string, action: string) {
  if (!(await page.getByRole("dialog", { name: "Demo controls" }).isVisible())) await page.locator("#demo").click();
  const value = await page.locator("select[aria-label=Concert] option", { hasText: concert }).first().getAttribute("value");
  await page.getByLabel("Concert").selectOption(value!);
  await page.getByRole("button", { name: action }).click();
}
const result = (page: Page) => page.getByRole("dialog").getByRole("status");

test.describe("alerts", () => {
  test.beforeEach(({ fake }) => {
    fake.logIn();
    fake.flag("Dusty Hollow Band");
    fake.flag("Mariah Linden");
  });

  test("starts empty with a way back to your artists", async ({ page }) => {
    await openApp(page, "alerts");
    await expect(page.getByText("No alerts yet")).toBeVisible();
    await expect(badge(page)).toBeHidden();
    await page.getByRole("button", { name: "See your artists" }).click();
    await expect(heading(page, "Your artists nearby")).toBeVisible();
  });

  test("a flagged artist going on sale nearby sends one alert with distance, price and a ticket link", async ({ page }) => {
    await openApp(page);
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Put on sale now");
    await expect(result(page)).toHaveText("Engine: 1 alert(s), 0 held, 0 reminder(s), 0 update(s)");
    await expect(badge(page)).toHaveText("1");
    await page.getByRole("button", { name: "Close demo controls" }).click();

    await tab(page, "Alerts").click();
    const alert = card(page, "Dusty Hollow Band");
    await expect(alert.locator(".badge")).toHaveText("Tickets on sale");
    await expect(alert).toContainText("Motorco Stage · Durham, NC");
    await expect(alert).toContainText("Wed, Jan 20, 2027 · 76 mi · From $30");
    await expect(alert).toContainText("Sent Dec 4, 12:00 PM");
    await expect(alert).toContainText("Email logged (demo)");
    await expect(alert.getByRole("link", { name: "Open tickets" })).toHaveAttribute("href", "https://tickets.example.com/event/mock-2");
  });

  test("shows over the price ceiling or outside the radius never alert", async ({ page }) => {
    await openApp(page);
    await simulate(page, "Mariah Linden — Winston-Salem, NC", "Put on sale now");
    await expect(result(page)).toHaveText("Engine: 0 alert(s), 0 held, 0 reminder(s), 0 update(s)");
    await simulate(page, "Dusty Hollow Band — Nashville, TN", "Put on sale now");
    await expect(result(page)).toHaveText("Engine: 0 alert(s), 0 held, 0 reminder(s), 0 update(s)");
    await expect(badge(page)).toBeHidden();
  });

  test("when the ticket seller is down the alert is held, then sent once it is back", async ({ page }) => {
    await openApp(page);
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Seller down");
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Put on sale now");
    await expect(result(page)).toHaveText("Engine: 0 alert(s), 1 held, 0 reminder(s), 0 update(s)");
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Seller up");
    await expect(result(page)).toHaveText("Engine: 1 alert(s), 0 held, 0 reminder(s), 0 update(s)");
  });

  test("tapping outside the drawer closes it", async ({ page }) => {
    await openApp(page);
    await page.locator("#demo").click();
    await expect(page.getByRole("dialog", { name: "Demo controls" })).toBeVisible();
    await page.mouse.click(10, 100);
    await expect(page.getByRole("dialog", { name: "Demo controls" })).toBeHidden();
  });

  test("with email off the alert says dashboard only", async ({ page, fake }) => {
    fake.user.email_alerts = false;
    await openApp(page);
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Put on sale now");
    await page.getByRole("button", { name: "Close demo controls" }).click();
    await tab(page, "Alerts").click();
    await expect(card(page, "Dusty Hollow Band")).toContainText("Email off (dashboard only)");
  });

  test("Link broken? re-checks the seller listing", async ({ page }) => {
    await openApp(page);
    await simulate(page, "Dusty Hollow Band — Durham, NC", "Put on sale now");
    await page.getByRole("button", { name: "Close demo controls" }).click();
    await tab(page, "Alerts").click();
    await card(page, "Dusty Hollow Band").getByRole("button", { name: "Link broken?" }).click();
    await expect(page.locator("#toast")).toHaveText("Thanks. We re-checked the seller listing and updated the link");
    await expect(card(page, "Dusty Hollow Band").getByRole("button", { name: "Link re-checked" })).toBeVisible();
  });

  test("a saved show gets a reminder, and an update with no ticket link when it is cancelled", async ({ page, fake }) => {
    fake.saved.set(5, 90);
    await openApp(page);
    await simulate(page, "Gus Mercer — Charlotte, NC", "Post price");
    await expect(result(page)).toHaveText("Engine: 0 alert(s), 0 held, 1 reminder(s), 0 update(s)");
    await simulate(page, "Gus Mercer — Charlotte, NC", "Cancel show");
    await expect(result(page)).toHaveText("Engine: 0 alert(s), 0 held, 0 reminder(s), 1 update(s)");
    await expect(badge(page)).toHaveText("2");
    await page.getByRole("button", { name: "Close demo controls" }).click();

    await tab(page, "Alerts").click();
    const update = page.locator("#view article.card").first();
    await expect(update.locator(".badge")).toHaveText("Show update");
    await expect(update).toContainText("Show cancelled");
    await expect(update.getByRole("link")).toHaveCount(0);
    await expect(page.locator("#view article.card").nth(1).locator(".badge")).toHaveText("Reminder");
  });
});
