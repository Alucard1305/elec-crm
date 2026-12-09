import { expect, test } from "@playwright/test";

// Phase 0 smoke test: the shell loads, divisions switch, lists and record pages work, search finds a client.
// Needs the local database: npm run db:reset:local

test.beforeEach(async ({ page }) => {
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
});

test("home, division switch, clients list and record", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Good to see you/ })).toBeVisible();
  await expect(page.getByText("Cash in each bank")).toBeVisible();

  await page.getByTestId("division-switcher").click();
  await page.getByTestId("division-carlen").click();
  await expect(page.getByTestId("division-switcher")).toContainText("Carlen Pools");
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--div-primary").trim());
  expect(primary.toLowerCase()).toBe("#3a2e73");

  if (isMobile) {
    await page.getByTestId("mobile-menu").click();
    await page.getByRole("link", { name: "Clients" }).click();
  } else {
    await page.getByTestId("tab-clients").click();
  }
  await expect(page).toHaveURL(/\/clients$/);
  await page.getByText("Pearl Bay Hotel", { exact: false }).filter({ visible: true }).first().click();
  await expect(page.getByRole("heading", { name: /90001/ })).toBeVisible();
  await expect(page.getByText("90001-1 - AMC POOLS 2026")).toBeVisible();
});

test("global search and client-code jump", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("global-search").filter({ visible: true }).fill("90004");
  await page.getByRole("option", { name: /^90004 · Lusail Marina/ }).click();
  await expect(page.getByRole("heading", { name: /90004/ })).toBeVisible();

  await page.goto("/");
  await page.getByTestId("client-code-input").fill("90012");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: /Mediterranea/ })).toBeVisible();

  await page.goto("/");
  await page.getByTestId("client-code-input").fill("Mediterranea");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: /Mediterranea/ })).toBeVisible();
});

test("unbuilt modules show their phase", async ({ page }) => {
  await page.goto("/employees");
  await expect(page.getByText("Employees arrives in Phase 4")).toBeVisible();
});
