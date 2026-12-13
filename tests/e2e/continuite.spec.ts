// Le vrai MediaRecorder reçoit le même faux micro que le direct. Seul le contexte du direct est suspendu.
// Cet essai ne reproduit ni la politique du micro d’iOS ni la mise en veille d’un téléphone.
import { expect, test as base } from "@playwright/test";
import { expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, references, startRecording, stopRecording, storedSessions, storedSliceCount, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const test = base.extend<{ networkGuard: void }>({
  networkGuard: [async ({ context, page }, use) => {
    const offsite = await forbidOffsiteRequests(context);
    await use();
    await expectNoOffsiteRequests(page, offsite);
  }, { auto: true }],
});
test.use({ serviceWorkers: "block" });

test("la copie de secours conserve la parole pendant un gel du direct supérieur à 15 s", async ({ page }, info) => {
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
  expect(before.pieces[0].backupState).toBe("pending");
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
  // Un contexte « running » peut rester sans échantillons. Vérifier ce qui arrive au stockage.
  await expect(page.locator("#clock")).toHaveText(/00:00:0[2-9]/, { timeout: 8000 });
  await stopRecording(page);
  const [after] = await storedSessions(page);
  expect(after.pieces[0].backupState).toBe("finalized");
  expect(after.pieces[0].savedSeconds).toBeGreaterThanOrEqual(2);
  expect(after.pieces[0].trace?.some((event) => event.kind === "flow")).toBe(true);
  await page.reload();
  const recover = page.getByRole("button", { name: "Transcrire la copie" });
  await expect(recover).toBeEnabled();
  await expect(page.locator("#backup-warning")).toBeHidden();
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
  await expect(page.locator("#backup-warning")).toContainText("Aucune copie");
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
  await expect(page.locator("#backup-warning")).toBeHidden();
  expect(stored.pieces[0].backup?.count).toBeGreaterThan(0);
  expect(await storedSliceCount(page)).toBe(stored.pieces[0].slices + stored.pieces[0].backup!.count);
  await page.click("#delete-audio");
  await expect(page.locator("#delete-confirm-title")).toContainText("copie de secours");
  await page.click("#delete-yes");
  await expect(page.locator("#session-audio")).toBeHidden();
  await expect(page.locator("#session-text")).toHaveText(text);
  expect(await storedSliceCount(page)).toBe(0);
});

test("le silence numérique prolongé est signalé, puis réécoutable sur les deux pistes après réouverture", async ({ page }) => {
  await openReady(page, ISOLATED);
  await page.click("#nav-settings");
  await page.check("#backup-enabled");
  await page.click("#nav-back");
  await page.evaluate(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.18;
      oscillator.connect(gain).connect(dest);
      oscillator.start();
      Object.assign(window, { gain, oscillator });
      return dest.stream;
    };
  });
  const volume = (v: number) => page.evaluate((level) => {
    (window as unknown as { gain: GainNode }).gain.gain.value = level;
  }, v);
  await startRecording(page);
  await expect(page.locator("#clock")).toHaveText("00:00:06", { timeout: 15_000 });
  await volume(0);
  const warning = page.locator("#signal-warning");
  await expect(warning).toBeVisible({ timeout: 10_000 });
  await volume(0.18);
  await expect(warning).toBeHidden();
  await expect(page.locator("#record-risk")).toBeVisible();
  await stopRecording(page);
  await page.reload();
  await expect(page.locator("#review-list li")).toHaveCount(1);
  await expect(page.locator("#review-list")).toContainText("Silence prolongé");
  for (const [label, track] of [["Écouter le direct", "Audio du direct"], ["Écouter la copie", "Copie de secours"]]) {
    await page.getByRole("button", { name: label }).click();
    await expect(page.locator("#audio-track option:checked")).toHaveText(track);
    // Le premier son doit commencer près du passage, même au premier chargement de la piste.
    await expect.poll(() => page.locator("#player-audio").evaluate((audio: HTMLAudioElement) =>
      !audio.paused && audio.currentTime > 2 && audio.currentTime < 7), { timeout: 1800 }).toBe(true);
    await page.click("#player-toggle");
  }
});

test("si le contexte tourne à vide, le direct repart sur le même micro sans demander un nouvel accès", async ({ page }) => {
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await page.evaluate(() => {
    const get = MediaDevices.prototype.getUserMedia;
    const source = AudioContext.prototype.createMediaStreamSource;
    const probe = { requests: 0, sources: 0, first: null as MediaStreamAudioSourceNode | null };
    Object.assign(window, { probe });
    MediaDevices.prototype.getUserMedia = function (options) {
      probe.requests++;
      return get.call(this, options);
    };
    AudioContext.prototype.createMediaStreamSource = function (stream) {
      const node = source.call(this, stream);
      probe.sources++;
      probe.first ??= node;
      return node;
    };
  });
  await startRecording(page);
  await expect(page.locator("#clock")).toHaveText("00:00:01");
  const state = await page.evaluate(() => {
    const { first } = (window as unknown as { probe: { first: MediaStreamAudioSourceNode } }).probe;
    first.disconnect();
    return first.context.state;
  });
  expect(state).toBe("running");
  // Plus aucun paquet ne rejoint le traitement. Le micro, lui, fournit encore la parole.
  await expect(page.locator("#clock")).toHaveText(/00:00:0[4-9]/, { timeout: 12_000 });
  await stopRecording(page);
  const [session] = await storedSessions(page);
  expect(session.pieces[0].savedSeconds).toBeGreaterThan(4);
  expect(session.pieces[0].segments.length).toBeGreaterThan(0);
  await expect(page.locator("#review-list")).toContainText("Direct interrompu");
  expect(await page.evaluate(() => {
    const { requests, sources } = (window as unknown as { probe: { requests: number; sources: number } }).probe;
    return { requests, sources };
  })).toEqual({ requests: 1, sources: 2 });
});

test("une copie interrompue garde son avertissement après réouverture et reste accessible", async ({ page }, info) => {
  await openReady(page, ISOLATED);
  await page.click("#nav-settings");
  await page.check("#backup-enabled");
  await page.click("#nav-back");
  await useFakeMic(page, "fr-une-voix.wav");
  await page.evaluate(() => {
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (interval) {
      Object.assign(window, { failBackup: () => this.dispatchEvent(new Event("error")) });
      start.call(this, interval);
    };
  });
  await startRecording(page);
  await expect(page.locator("#backup-status")).toContainText("en cours");
  await page.evaluate(() => (window as unknown as { failBackup(): void }).failBackup());
  await expect(page.locator("#backup-status")).toContainText("échoué");
  await page.waitForTimeout(5100);
  await stopRecording(page);
  await page.reload();
  await expect(page.locator("#view-session")).toBeVisible();
  const [session] = await storedSessions(page);
  expect(session.pieces[0].backupState).toBe("failed");
  expect(session.pieces[0].backup?.count).toBeGreaterThan(0);
  expect(session.pieces[0].savedSeconds).toBeGreaterThan(7);
  const warning = page.locator("#backup-warning");
  await expect(warning).toContainText("incomplète", { timeout: 5000 });
  await page.locator("#audio-track").selectOption({ label: "Copie de secours" });
  await expect(page.locator("#backup-transcribe")).toBeEnabled();
  await expect(warning).toBeVisible();
  await page.screenshot({ path: info.outputPath("copie-incomplete.png"), scale: "css", fullPage: true });
  await page.click("#delete-audio");
  await page.click("#delete-yes");
  await expect(warning).toBeHidden();
  expect(await storedSliceCount(page)).toBe(0);
});
