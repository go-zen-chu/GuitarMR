/** Files in and out: dropping, broken files, reopening a saved gts, saving, copying, old drafts, blocked storage. */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { validate } from "@guitarmr/gts/validate";
import { SAMPLES, generatePdf, scanPages, writePdf } from "@guitarmr/samples";
import type { Browser } from "playwright-core";
import { analyzed, dropFiles, launch, loadExample, openPage, openSample, readEnded, show } from "./helpers.ts";

type Doc = { source: { sha256: string }; sections: { measures: { id: string; review?: { status: string } }[] }[] };

/**
 * A page of chord diagrams drawn sideways side by side, four rows of them:
 * each row's strings run on like a TAB's lines and every fret is a vertical
 * line across them, so detection finds systems on it.
 */
function chordTablePage() {
  const [width, height, spacing] = [2122, 3000, 18];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const ink = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) data.fill(30, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  for (let row = 0; row < 4; row++) {
    const top = 500 + row * 600;
    for (let i = 0; i < 6; i++) ink(150, top + i * spacing, 1970, top + i * spacing + 1);
    for (let x = 150; x <= 1970; x += 4 * spacing) ink(x, top, x + 1, top + 5 * spacing + 1);
  }
  return { width, height, data };
}

describe("files in and out", { timeout: 300_000 }, () => {
  let browser: Browser;
  let dir: string;
  let song: Uint8Array;
  let sakuraSha: string;
  before(async () => {
    browser = await launch();
    dir = mkdtempSync(join(tmpdir(), "gts-e2e-"));
    song = await generatePdf("twinkle-twinkle");
    writeFileSync(join(dir, "song.pdf"), song);
    writeFileSync(join(dir, "other.pdf"), await generatePdf("sakura-sakura"));
    // The built-in sample the page opens with is the same deterministic PDF.
    sakuraSha = createHash("sha256").update(await generatePdf("sakura-sakura")).digest("hex");
    writeFileSync(join(dir, "broken.pdf"), "%PDF-1.4\nthis is not really a PDF\n");
    const blank = { width: 600, height: 850, data: new Uint8ClampedArray(600 * 850 * 4).fill(255) };
    writeFileSync(join(dir, "lyrics.pdf"), await writePdf([blank]));
    const twinkle = SAMPLES["twinkle-twinkle"]!;
    writeFileSync(join(dir, "with-chords.pdf"), await writePdf([...scanPages(twinkle, twinkle.build()), chordTablePage()]));
    writeFileSync(join(dir, "not-a-score.gts.json"), JSON.stringify({ hello: "world" }));
  });
  after(() => browser?.close());

  it("If a PDF is dropped on the page it should be analyzed like a picked one", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    await dropFiles(page, [{ name: "dropped.pdf", type: "application/pdf", bytes: song }]);
    await analyzed(page, "dropped.pdf");
    assert.match((await page.locator("#summary-stats").textContent())!, /1 ページ · 12 小節/);
    assert.deepEqual(errors, []);
  });

  it("If a PDF of several pages is picked its score should open with the first page's measures before the last page is done", async () => {
    const { page, errors } = await openPage(browser);
    await show(page, "scan");
    // Note what is on screen when the score first shows a measure.
    await page.evaluate(() => {
      const w = window as unknown as { __early?: { summary: boolean; page2: boolean } };
      const observer = new MutationObserver(() => {
        const shown = !document.getElementById("view-score")!.hidden;
        if (w.__early || !shown || !document.querySelector('.page[data-page="0"] svg .measure')) return;
        w.__early = {
          summary: !document.getElementById("summary")!.hidden,
          page2: !!document.querySelector('.page[data-page="1"]'),
        };
        observer.disconnect();
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
    });
    await page.setInputFiles("#pdf-file", join(dir, "other.pdf"));
    await analyzed(page, "other.pdf");
    const early = await page.evaluate(() => (window as unknown as { __early?: unknown }).__early);
    assert.deepEqual(early, { summary: false, page2: false });
    assert.deepEqual(errors, []);
  });

  it("If several PDFs are picked the first should be analyzed", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    await page.setInputFiles("#pdf-file", [join(dir, "song.pdf"), join(dir, "other.pdf")]);
    await analyzed(page, "song.pdf");
    assert.deepEqual(errors, []);
  });

  it("If a PDF is broken or has no TAB it should say so and keep the page usable", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    await page.setInputFiles("#pdf-file", join(dir, "broken.pdf"));
    await page.waitForFunction(() => document.querySelector("#status")?.textContent?.includes("broken.pdf を処理できませんでした"));
    await page.setInputFiles("#pdf-file", join(dir, "lyrics.pdf"));
    await page.waitForFunction(() => document.querySelector("#status")?.textContent?.includes("どのページにも段（TAB譜の6本線）が見つかりませんでした"));
    // The skipped page is still listed, and the next PDF opens normally.
    assert.match((await page.locator(".page.skipped").textContent())!, /スキップしました/);
    await page.setInputFiles("#pdf-file", join(dir, "song.pdf"));
    await analyzed(page, "song.pdf");
    assert.deepEqual(errors, []);
  });

  it("If a page of the PDF is a table of chord diagrams it should leave it out of the score, say so, and bring it back on request", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    await page.setInputFiles("#pdf-file", join(dir, "with-chords.pdf"));
    await analyzed(page, "with-chords.pdf");
    // Its systems were found, but none of its "measures" are in the score, and the checks find nothing about them.
    assert.match((await page.locator("#summary-stats").textContent())!, /2 ページ · 12 小節/);
    const card = page.locator('.page[data-page="1"]');
    assert.equal(await card.evaluate((li) => li.classList.contains("excluded")), true);
    assert.equal(await card.locator(".page-note").textContent(), "楽譜ではなさそうなので外しました（コード表など）");
    assert.equal(await page.locator('.page[data-page="0"] .page-note').isVisible(), false);
    assert.equal(await page.locator("#checks").isVisible(), false);
    await card.locator(".page-remove").click();
    assert.doesNotMatch((await page.locator("#summary-stats").textContent())!, /· 12 小節/);
    assert.equal(await card.locator(".page-note").isVisible(), false);
    assert.equal(await page.locator("#checks").isVisible(), true);
    assert.deepEqual(errors, []);
  });

  it("If a saved gts file is opened again it should continue only on its own PDF", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    // A gts of the open PDF, with one measure reviewed.
    const doc = structuredClone(loadExample("sakura-sakura.gts.json")) as Doc;
    doc.source.sha256 = sakuraSha;
    doc.sections[0]!.measures[0]!.review = { status: "reviewed" };
    writeFileSync(join(dir, "sakura-sakura.gts.json"), JSON.stringify(doc));
    await page.setInputFiles("#gts-file", join(dir, "sakura-sakura.gts.json"));
    await page.waitForFunction(() => document.querySelector("#save-note")?.textContent === "sakura-sakura.gts.json を開きました。");
    assert.match((await page.locator("#review-summary").textContent())!, /確認済み 1/);
    assert.equal(await page.locator("#summary-stats").textContent(), "2 ページ · 15 小節");

    // Through the main button too; another PDF's gts is refused, and so is a file that is not gts.
    const other = { ...doc, source: { ...doc.source, sha256: "0".repeat(64) } };
    writeFileSync(join(dir, "other.gts.json"), JSON.stringify(other));
    await page.setInputFiles("#pdf-file", join(dir, "other.gts.json"));
    await page.waitForFunction(() => document.querySelector("#save-note")?.textContent?.includes("いま開いている PDF の gts ではありません"));
    await page.setInputFiles("#gts-file", join(dir, "not-a-score.gts.json"));
    await page.waitForFunction(() => document.querySelector("#save-note")?.textContent?.includes("を開けませんでした（gts ではありません）"));
    assert.match((await page.locator("#review-summary").textContent())!, /確認済み 1/);
    assert.deepEqual(errors, []);
  });

  it("If the score is saved outside claude.ai it should download as a valid gts file", async () => {
    const { page, errors } = await openPage(browser);
    await openSample(page);
    const download = page.waitForEvent("download");
    await page.click("#save");
    const file = join(dir, (await download).suggestedFilename());
    await (await download).saveAs(file);
    assert.match(file, /sakura-sakura\.gts\.json$/);
    const doc = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(validate(doc), { valid: true, errors: [] });
    assert.equal(doc.source.sha256, sakuraSha);
    assert.deepEqual(errors, []);
  });

  it("If the viewer declines the save dialog it should say it was cancelled", async () => {
    const { page, errors } = await openPage(browser, { claude: { truth: loadExample("sakura-sakura.gts.json"), save: "decline" } });
    await openSample(page);
    await page.click("#save");
    await page.waitForFunction(() => document.querySelector("#save-note")?.textContent === "保存をキャンセルしました。");
    assert.deepEqual(errors, []);
  });

  it("If the JSON is copied it should be on the clipboard, or selected when copying is refused", async () => {
    const granted = await openPage(browser, { permissions: ["clipboard-read", "clipboard-write"] });
    await openSample(granted.page);
    await granted.page.click("#copy");
    await granted.page.waitForFunction(() => document.querySelector("#save-note")?.textContent === "JSONをコピーしました。");
    const copied = JSON.parse(await granted.page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(copied.source.sha256, sakuraSha);

    const refused = await openPage(browser, {
      setup: (page) =>
        page.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) } });
        }),
    });
    await openSample(refused.page);
    await refused.page.click("#copy");
    await refused.page.waitForFunction(() => document.querySelector("#save-note")?.textContent?.includes("全体を選択しました"));
    assert.equal(await refused.page.locator("#json").isVisible(), true);
    const selected = await refused.page.evaluate(() => {
      const json = document.querySelector<HTMLTextAreaElement>("#json")!;
      return json.selectionEnd - json.selectionStart === json.value.length && document.activeElement === json;
    });
    assert.equal(selected, true);
    assert.deepEqual([...granted.errors, ...refused.errors], []);
  });

  it("If a gts file is opened in the play view it should play without its PDF, and a wrong file be refused", async () => {
    const { page, errors } = await openPage(browser, { claudeFrom: loadExample("sakura-sakura.gts.json") });
    await openSample(page);
    // Measures not read yet would play as empty bars.
    assert.equal(await page.locator("#play-open").isHidden(), true);
    await page.click("#read");
    await readEnded(page);
    assert.equal(await page.locator("#play-open").isVisible(), true);
    await show(page, "settings");
    await page.setInputFiles("#play-gts", join(dir, "not-a-score.gts.json"));
    await page.waitForFunction(() => document.querySelector("#status")?.textContent?.includes("演奏ビューで開けませんでした"));
    writeFileSync(join(dir, "twinkle.gts.json"), JSON.stringify(loadExample("twinkle-twinkle.gts.json")));
    await page.setInputFiles("#play-gts", join(dir, "twinkle.gts.json"));
    await page.waitForSelector("#player:not([hidden])");
    assert.match((await page.locator("#player-title").textContent())!, /Twinkle/);
    await page.click("#player-close");
    // The score being worked on opens in the play view too; the browser's back returns to it.
    await page.goBack();
    await page.waitForSelector("#view-score:not([hidden])");
    await page.click("#play-open");
    await page.waitForSelector("#player:not([hidden])");
    assert.equal(await page.locator("#player-bars .bar").count() > 0, true);
    assert.deepEqual(errors, []);
  });

  it("If the browser blocks storage the page should still work and say the work is not kept", async () => {
    const { page, errors } = await openPage(browser, {
      setup: (p) =>
        p.addInitScript(() => {
          Object.defineProperty(window, "indexedDB", {
            get() {
              throw new DOMException("blocked", "SecurityError");
            },
          });
        }),
    });
    await openSample(page);
    assert.equal(await page.locator("#library").isVisible(), false);
    await show(page, "library");
    assert.equal(await page.locator("#library-unavailable").isVisible(), true);
    assert.equal(await page.locator("#library-empty").isVisible(), false);
    await page.setInputFiles("#pdf-file", join(dir, "song.pdf"));
    await analyzed(page, "song.pdf");
    assert.match((await page.locator("#save-note").textContent())!, /端末に保存できません/);
    await page.locator('[data-id="m1"]').click();
    await page.click("#sheet-ok");
    await page.click("#sheet-close");
    assert.match((await page.locator("#review-summary").textContent())!, /確認済み 1/);
    assert.deepEqual(errors, []);
  });
});
