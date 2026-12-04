import { EMAIL, PASSWORD } from "./fixtures";
import { expect, heading, openApp, tab, test } from "./test";

test.describe("welcome and logging in", () => {
  test("the welcome screen leads with sign up, and a returning fan can log in and out", async ({ page }) => {
    await page.goto("/");
    await expect(heading(page, "Never miss an on-sale again")).toBeVisible();
    await expect(page.getByText("Pick your city")).toBeVisible();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
    await expect(page.locator("#tabs")).toBeHidden();
    await expect(page.getByRole("button", { name: "Settings" })).toBeHidden();

    await page.getByRole("button", { name: "I already have an account" }).click();
    await expect(page.getByText("At least 8 characters.")).toBeHidden();
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(heading(page, "Your artists nearby")).toBeVisible();
    await expect(tab(page, "Home")).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(heading(page, "Never miss an on-sale again")).toBeVisible();
  });

  test("a wrong password shows the error under the form", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "I already have an account" }).click();
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill("wrongpassword");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Incorrect email or password.");
  });

  test("signing up with a taken email says so, and a new email starts setup", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toHaveText("An account with that email already exists.");

    await page.getByLabel("Email").fill("newfan@example.com");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(heading(page, "Where are you?")).toBeVisible();
    await expect(page.locator("#tabs")).toBeHidden();
  });

  test("switching between sign up and log in clears the error", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toHaveText("An account with that email already exists.");
    await page.getByRole("button", { name: "I already have an account" }).click();
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText("");
    await page.getByRole("button", { name: "Create an account" }).click();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
  });

  test("if the session runs out mid-visit the app goes back to the welcome screen", async ({ page, fake }) => {
    fake.logIn();
    await openApp(page);
    fake.signedIn = false;
    await tab(page, "Saved").click();
    await expect(heading(page, "Never miss an on-sale again")).toBeVisible();
  });
});
