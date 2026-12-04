import { card, expect, heading, openApp, test, toast } from "./test";

test.describe("saved shows", () => {
  test.beforeEach(({ fake }) => fake.logIn());

  test("starts empty with a way to find shows", async ({ page }) => {
    await openApp(page, "saved");
    await expect(page.getByText("Nothing saved yet")).toBeVisible();
    await page.getByRole("button", { name: "Explore concerts" }).click();
    await expect(heading(page, "Explore")).toBeVisible();
  });

  test("changes how early the reminder comes, and unsaving removes the show", async ({ page, fake }) => {
    fake.saved.set(1, 7);
    await openApp(page, "saved");
    const show = card(page, "The Velvet Static");
    await expect(show.getByLabel("Reminder lead time")).toHaveValue("7");
    await expect(show.getByRole("button", { name: "Unsave The Velvet Static" })).toHaveAttribute("aria-pressed", "true");

    await show.getByLabel("Reminder lead time").selectOption({ label: "Remind me 1 day before" });
    await expect(toast(page)).toHaveText("Reminder updated");
    await expect(show).toContainText("Reminder 1 days before");
    expect(fake.saved.get(1)).toBe(1);

    await show.getByRole("button", { name: "Unsave The Velvet Static" }).click();
    await expect(page.getByText("Nothing saved yet")).toBeVisible();
  });

  test("a saved show that gets cancelled stays visible with a cancelled badge", async ({ page, fake }) => {
    fake.saved.set(8, 7);
    await openApp(page, "saved");
    await expect(card(page, "Marble Tide").locator(".badge").first()).toHaveText("cancelled");
    await expect(card(page, "Marble Tide").getByRole("link", { name: "Tickets" })).toHaveCount(0);
  });
});
