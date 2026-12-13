// Micro muet pendant un enregistrement (appel, Siri) : une alerte non bloquante le dit, l'enregistrement continue,
// et l'alerte disparaît quand le son revient.
// Mutation qui doit faire échouer ce test : dans src/main.ts (renderRecording), remplacer
// « const muted = !stopping && view.microphoneMuted; » par « const muted = false; ».
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ISOLATED, openReady, startRecording, stopRecording, useFakeMic } from "../support/app.ts";

/** Émet un événement sur la piste du faux micro (gardée dans window.fakeMicNodes par useFakeMic). */
async function trackEvent(page: Page, type: "mute" | "unmute"): Promise<void> {
  await page.evaluate((name) => {
    const [, , destination] = (window as unknown as { fakeMicNodes: [unknown, unknown, MediaStreamAudioDestinationNode] }).fakeMicNodes;
    const [track] = destination.stream.getAudioTracks();
    Object.defineProperty(track, "muted", { configurable: true, get: () => name === "mute" });
    track.dispatchEvent(new Event(name));
  }, type);
}

test("micro muet : alerte visible, enregistrement poursuivi ; le son revenu, l'alerte disparaît", async ({ page }) => {
  // Arrange
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-une-voix.wav");
  await startRecording(page);
  const warning = page.locator("#mic-muted-warning");
  await expect(warning).toBeHidden();

  // Act : le système rend la piste muette
  await trackEvent(page, "mute");

  // Assert : l'alerte est là, sans role=alert, et l'enregistrement continue
  await expect(warning).toBeVisible();
  await expect(warning).toHaveText("Le micro ne capte plus rien (appel, Siri ?) : l'enregistrement continue et reprendra le son dès qu'il revient.");
  expect(await warning.getAttribute("role")).toBeNull();
  await page.waitForTimeout(1500);
  await expect(page.locator("#recording-band")).toBeVisible();
  await expect(page.locator("#view-recording")).toBeVisible();

  // Act puis Assert : le son revient
  await trackEvent(page, "unmute");
  await expect(warning).toBeHidden();
  await expect(page.locator("#recording-band")).toBeVisible();
  await stopRecording(page);
  await expect(page.locator("#review-list li")).toHaveCount(1);
  await expect(page.locator("#review-list")).toContainText("Micro muet");
  await expect(page.getByRole("button", { name: "Écouter la copie" })).toHaveCount(0);
  await page.getByRole("button", { name: "Écouter le direct" }).click();
  await expect(page.locator("#player-label")).toHaveText("Pause");
});
