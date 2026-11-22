import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

// Task 14: paste a saved example repository, open a ghost's evidence, switch to boring mode, export CSV.
// vercel/commerce is a saved example, so no network or git is needed.

test("rejects input that is not a repository", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("GitHub repository").fill("not a repository");
  await page.getByRole("button", { name: "Raise the dead" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("owner/repo or https://github.com/owner/repo");
  await expect(page).toHaveURL(/\/$/);
});

test("walks through a graveyard with the keyboard, then exports it from boring mode", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Graveyard" })).toBeVisible();
  await page.getByLabel("GitHub repository").fill("https://github.com/vercel/commerce");
  await page.getByRole("button", { name: "Raise the dead" }).click();

  await expect(page).toHaveURL(/\/r\/vercel\/commerce$/);
  await expect(page.getByRole("heading", { level: 1, name: "vercel/commerce" })).toBeVisible();
  const summary = page.getByRole("region", { name: "Summary" });
  await expect(summary.getByRole("button", { name: /Ghost/ })).toContainText("1");
  await expect(summary.getByRole("button", { name: /Haunted houses/ })).toContainText("19");
  await expect(page.locator(".scene canvas")).toBeVisible();

  // Arrow keys move between sprites; Enter opens the evidence panel (Requirement 6.6).
  const findings = page.getByRole("list", { name: /^Findings/ });
  await expect(findings.getByRole("button")).toHaveCount(38);
  const ghost = findings.getByRole("button", { name: /^Ghost, certain: lib\/shopify\/types\.ts:1/ });
  await ghost.focus();
  await expect(page.locator(".status-line")).toContainText("Maybe ghost");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".status-line")).toContainText("haunted house");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");

  // Every field of the finding is shown (Requirement 6.3).
  const evidence = page.getByRole("complementary", { name: "Evidence for Maybe" });
  await expect(evidence).toBeVisible();
  for (const text of ["Unused export", "lib/shopify/types.ts", "Maybe", "certain", "Exported but never imported by any module"]) {
    await expect(evidence).toContainText(text);
  }
  await expect(evidence.getByRole("link", { name: "View on GitHub" })).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/vercel\/commerce\/blob\/[0-9a-f]{40}\/lib\/shopify\/types\.ts#L1$/,
  );
  await page.keyboard.press("Escape");
  await expect(evidence).toBeHidden();

  // Boring mode: the same findings as a sortable table (Requirement 7).
  await page.getByRole("button", { name: "Boring mode" }).click();
  const table = page.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(39); // header + 38 findings
  await page.getByRole("button", { name: "Location" }).click();
  await expect(table.getByRole("columnheader", { name: /Location/ })).toHaveAttribute("aria-sort", "ascending");
  const locations = (await table.locator("tbody tr td:nth-child(2)").allTextContents()).map((text) => text.toLowerCase());
  expect(locations).toEqual([...locations].sort());

  // Hiding a kind filters the table too.
  await summary.getByRole("button", { name: /Graves/ }).click();
  await expect(table.getByRole("row")).toHaveCount(21);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
  expect(download.suggestedFilename()).toBe("graveyard-vercel-commerce.csv");
  const csv = await readFile(await download.path(), "utf8");
  const lines = csv.trim().split("\r\n");
  expect(lines[0]).toBe("kind,location,symbol,confidence,date,detail,reason");
  expect(lines).toHaveLength(39);
  expect(lines[1]).toMatch(/^ghost,lib\/shopify\/types\.ts:1,Maybe,certain,/);
});

test("respects reduced motion and has no console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/r/vercel/commerce");
  await expect(page.locator(".scene canvas")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(errors).toEqual([]);
});
