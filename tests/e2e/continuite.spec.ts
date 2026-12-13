// Le vrai MediaRecorder reçoit le même faux micro que le direct. Seul le contexte du direct est suspendu.
// Cet essai ne reproduit ni la politique du micro d’iOS ni la mise en veille d’un téléphone.
import { expect, test } from "@playwright/test";
import { expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, references, startRecording, stopRecording, storedSessions, storedSliceCount, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

test.use({ serviceWorkers: "block" });

test("la copie de secours conserve la parole pendant un gel du direct supérieur à 15 s", async ({ page, context }, info) => {
  const offsite = await forbidOffsiteRequests(context);
  await openReady(page, ISOLATED);
  await page.click("#nav-settings");
  const option = page.locator("#backup-enabled");
  await expect(option).toBeVisible({ timeout: 3000 });
  await expect(option).not.toBeChecked();
  await option.check();
  await page.click("#nav-back");
  await useFakeMic(page, "fr-une-voix.wav");
  await page.evaluate(() => {
    const original = AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource = function (stream) {
      const node = original.call(this, stream);
      Object.assign(window, { direct: this });
      return node;
    };
  });
  await startRecording(page);
  await page.evaluate(async () => {
    const ctx = (window as unknown as { direct: AudioContext }).direct;
    ctx.resume = async () => {};
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    await ctx.suspend();
  });
  await fakeMicDone(page);
  await expect(page.locator("#recording-band")).toBeVisible();
  await expect(page.locator("#backup-status")).toContainText("direct");
  const [before] = await storedSessions(page);
  expect(before.pieces[0].backup?.count).toBeGreaterThan(1);
  expect(before.pieces[0].savedSeconds).toBeLessThan(1);
  await page.evaluate(() => {
    const ctx = (window as unknown as { direct: AudioContext }).direct;
    Reflect.deleteProperty(ctx, "resume");
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { direct: AudioContext }).direct.state)).toBe("running");
  await expect(page.locator("#record-risk")).toBeVisible();
  await stopRecording(page);
  await page.reload();
  const recover = page.getByRole("button", { name: "Transcrire la copie" });
  await expect(recover).toBeEnabled();
  await expect(page.locator("#session-risk")).toBeVisible();
  await page.screenshot({ path: info.outputPath("secours.png"), scale: "css", fullPage: true });
  await expect(page.locator("#audio-track option:checked")).toHaveText("Copie de secours");
  await page.click("#player-toggle");
  await expect.poll(() => page.locator("#player-audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(0.25);
  await page.click("#player-toggle");
  await recover.click();
  await expect(page.locator("#session-source")).toContainText("Copie");
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 90_000 });
  const result = await page.locator("#session-text").innerText();
  const rate = wer(references["fr-une-voix.wav"].text, result);
  console.log(`Copie de secours : WER ${(rate * 100).toFixed(1)} % — ${result}`);
  expect(rate).toBeLessThanOrEqual(MAX_WER);
  expect(await storedSessions(page)).toHaveLength(2);
  await expectNoOffsiteRequests(page, offsite);
});

test("un refus du secours laisse le direct actif et le départ conserve une tranche courte", async ({ page }) => {
  await openReady(page, ISOLATED + "?sessionAudio=1");
  await page.click("#nav-settings");
  await page.check("#backup-enabled");
  await page.click("#nav-back");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "audioSession", { value: { type: "auto" } });
    window.MediaRecorder = class extends MediaRecorder {
      override start(): void { throw new Error("Encodeur indisponible"); }
    };
  });
  const sessionType = () => page.evaluate(() => Reflect.get(navigator, "audioSession").type);
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  expect(await sessionType()).toBe("play-and-record");
  await expect(page.locator("#backup-status")).toContainText("échoué");
  await expect(page.locator("#clock")).toHaveText("00:00:01");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(async () => (await storedSessions(page))[0].pieces[0].savedSeconds, { timeout: 2400 }).toBeGreaterThan(0);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await fakeMicDone(page);
  const text = await stopRecording(page);
  expect(await sessionType()).toBe("auto");
  expect(wer(references["fr-courte.wav"].text, text)).toBeLessThanOrEqual(MAX_WER);
  await expect(page.locator("#backup-section")).toBeHidden();
  await expect(page.locator("#session-risk")).toBeHidden();
});

test("avec les deux pistes actives, le direct reste lisible et la suppression de l’audio efface les deux", async ({ page }) => {
  await openReady(page, ISOLATED);
  await page.click("#nav-settings");
  await page.check("#backup-enabled");
  await page.click("#nav-back");
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await fakeMicDone(page);
  const text = await stopRecording(page);
  expect(wer(references["fr-courte.wav"].text, text)).toBeLessThanOrEqual(MAX_WER);
  await expect(page.locator("#audio-track option:checked")).toHaveText("Audio du direct");
  await page.click("#player-toggle");
  await expect(page.locator("#player-label")).toHaveText("Pause");
  await page.locator("#audio-track").selectOption({ label: "Copie de secours" });
  await expect(page.locator("#player-label")).toHaveText("Lire");
  await expect(page.locator("#backup-transcribe")).toBeEnabled();
  const [stored] = await storedSessions(page);
  expect(stored.pieces[0].backup?.count).toBeGreaterThan(0);
  expect(await storedSliceCount(page)).toBe(stored.pieces[0].slices + stored.pieces[0].backup!.count);
  await page.click("#delete-audio");
  await expect(page.locator("#delete-confirm-title")).toContainText("copie de secours");
  await page.click("#delete-yes");
  await expect(page.locator("#session-audio")).toBeHidden();
  await expect(page.locator("#session-text")).toHaveText(text);
  expect(await storedSliceCount(page)).toBe(0);
});
