/** Accessibility: axe-core over every screen and panel, in both languages and both color schemes. */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import type { Browser, Page } from "playwright-core";
import { analyzed, launch, loadExample, openPage, show } from "./helpers.ts";

/** WCAG 2.2 A and AA, plus axe's best practices. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING = new Set(["serious", "critical"]);

/** The serious and critical axe violations on what is shown now, one line per rule with its first elements. */
async function violations(page: Page, state: string): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const sheetSized = await page.evaluate(() =>
    [...document.querySelectorAll("#sheet input, #sheet select, #sheet button")]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width >= 24 && box.height >= 24;
      })
      .map((el) => `#${el.id}`),
  );
  return violations
    .filter((v) => BLOCKING.has(v.impact ?? ""))
    .map((v) => ({
      ...v,
      // The editor sheet scrolls under its sticky actions bar, so whichever
      // field sits at the bar's edge is cut short; where that falls depends on
      // the fonts. Its own size is what counts there.
      nodes: v.id === "target-size" ? v.nodes.filter((n) => !sheetSized.includes(String(n.target[0]))) : v.nodes,
    }))
    .filter((v) => v.nodes.length)
    .map((v) => {
      const targets = v.nodes.slice(0, 3).map((n) => n.target.join(" "));
      const more = v.nodes.length > 3 ? ` and ${v.nodes.length - 3} more` : "";
      return `${state}: ${v.id} (${v.impact}, ${v.help}) on ${targets.join(", ")}${more}`;
    });
}

/** Walk home, scan, settings, a sample's score, its reading, the measure editor and the play view, collecting violations. */
async function walk(page: Page): Promise<string[]> {
  const found: string[] = [];
  await page.waitForFunction(() => document.querySelectorAll("#library-list .sample-song .cover img").length === 2, null, { timeout: 60_000 });
  found.push(...(await violations(page, "home")));
  await show(page, "scan");
  found.push(...(await violations(page, "scan")));
  await show(page, "settings");
  found.push(...(await violations(page, "settings")));

  await show(page, "library");
  await page.locator("#library-list li.sample-song").first().locator(".cover").click();
  await analyzed(page, "sakura-sakura.pdf");
  await page.waitForSelector("#view-score:not([hidden])");
  found.push(...(await violations(page, "score")));

  await page.click("#read");
  await page.waitForFunction(
    () => (window as unknown as { __calls: unknown[] }).__calls.length > 0 && !(document.querySelector("#stop") as HTMLElement).offsetParent,
    null,
    { timeout: 60_000 },
  );
  found.push(...(await violations(page, "score read")));

  await page.locator('[data-id="m3"]').click();
  await page.waitForSelector("#sheet:not([hidden])");
  found.push(...(await violations(page, "measure editor")));
  await page.keyboard.press("Escape");
  await page.waitForSelector("#sheet", { state: "hidden" });

  await page.click("#play-open");
  await page.waitForSelector("#player:not([hidden])");
  found.push(...(await violations(page, "play view")));
  return found;
}

describe("accessibility", { timeout: 300_000 }, () => {
  let browser: Browser;
  before(async () => {
    browser = await launch();
  });
  after(() => browser?.close());

  for (const [locale, colorScheme] of [
    ["ja-JP", "light"],
    ["en-US", "light"],
    ["ja-JP", "dark"],
  ] as const) {
    it(`If every screen is shown in ${locale} with the ${colorScheme} scheme it should have no serious or critical axe violations`, async () => {
      const { page, errors } = await openPage(browser, { locale, colorScheme, claudeFrom: loadExample("sakura-sakura.gts.json") });
      assert.deepEqual(await walk(page), []);
      assert.deepEqual(errors, []);
    });
  }
});
