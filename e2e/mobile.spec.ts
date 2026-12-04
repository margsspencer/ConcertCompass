import { expect, openApp, tab, test } from "./test";

test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

test("on a phone the tab bar sits at the bottom of the screen and tapping a tab switches to it", async ({ page, fake }) => {
  fake.logIn();
  await openApp(page);
  const bar = await page.locator("#tabs").boundingBox();
  expect(Math.round(bar!.y + bar!.height)).toBe(800);
  expect(Math.round(bar!.width)).toBe(390);

  await tab(page, "Saved").tap();
  await expect(page.getByRole("heading", { name: "Saved shows" })).toBeVisible();
  await expect(page).toHaveURL(/#saved$/);
});

test("on a phone the demo drawer slides up from the bottom", async ({ page, fake }) => {
  fake.logIn();
  await openApp(page);
  await page.locator("#demo").tap();
  // Wait out the slide-up animation, then the sheet sits flush with the bottom edge.
  await expect.poll(async () => { const b = await page.getByRole("dialog", { name: "Demo controls" }).boundingBox(); return Math.round(b!.y + b!.height); }).toBe(800);
});
