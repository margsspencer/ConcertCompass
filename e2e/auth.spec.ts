import { EMAIL, PASSWORD } from "./fixtures";
import { expect, openApp, tab, test } from "./test";

test.describe("logging in", () => {
  test("a returning fan logs in and lands on Concerts, and Log out goes back to the login screen", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Never miss an on-sale again" })).toBeVisible();
    await expect(page.locator("#tabs")).toBeHidden();

    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { name: "Concerts" })).toBeVisible();
    await expect(tab(page, "Concerts")).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page.getByRole("heading", { name: "Never miss an on-sale again" })).toBeVisible();
  });

  test("a wrong password shows the error under the form", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill("wrongpassword");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Incorrect email or password.");
  });

  test("a new fan creates an account and is sent to Settings to pick a city", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create an account" }).click();
    await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();

    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toHaveText("An account with that email already exists.");

    await page.getByLabel("Email").fill("newfan@example.com");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByLabel("Home city")).toHaveValue("");
  });

  test("switching back from sign-up to log in clears the error", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByLabel("Email").fill(EMAIL);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("alert")).toHaveText("An account with that email already exists.");
    await page.getByRole("button", { name: "I already have an account" }).click();
    await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText("");
  });

  test("if the session runs out mid-visit the app goes back to the login screen", async ({ page, fake }) => {
    fake.logIn();
    await openApp(page);
    fake.signedIn = false;
    await tab(page, "Saved").click();
    await expect(page.getByRole("heading", { name: "Never miss an on-sale again" })).toBeVisible();
  });
});
