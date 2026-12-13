// Ticket #11 : importer un fichier audio ou vidéo, le transcrire sur l'appareil, en faire une séance.
import { expect, test } from "@playwright/test";
import { chooseImportFile, expectNoOffsiteRequests, expectReady, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, outbox, references, repeatedWav, slowEngine, storedAudioSeconds, storedSessions, watchOutbox } from "../support/app.ts";
import { wer } from "../support/wer.ts";

test("un fichier audio français connu produit une séance avec le texte attendu", async ({ page, context, browserName }, testInfo) => {
  // Arrange : aucune requête hors du serveur local, garde posé avant le chargement de la page
  const offsite = await forbidOffsiteRequests(context);
  await watchOutbox(page, { share: true });
  await openReady(page, ISOLATED);

  // Act : choisir le fichier, et attendre la fin de sa transcription
  await chooseImportFile(page, "audio/fr-une-voix.wav");
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 120_000 });

  // Assert : le texte attendu, à l'écran et dans le stockage ; une séance comme les autres
  const text = await page.locator("#session-text").innerText();
  const rate = wer(references["fr-une-voix.wav"].text, text);
  console.log(`[${testInfo.project.name}] import audio : WER ${(rate * 100).toFixed(1)} %`);
  expect(rate, `texte obtenu : ${text}`).toBeLessThanOrEqual(MAX_WER);
  await expect(page.locator("#session-source")).toHaveText("fr-une-voix.wav");
  await expect(page.locator("#session-duration")).toHaveText("00:17");
  const [stored] = await storedSessions(page);
  expect(stored.importedFrom).toBe("fr-une-voix.wav");
  expect(stored.pieces.map((piece) => piece.state)).toEqual(["done"]);
  expect(stored.pieces[0].transcribedSeconds).toBe(stored.pieces[0].savedSeconds);
  expect(stored.pieces[0].segments.map((segment) => segment.text).join(" ")).toBe(text.replace(/\n+/g, " "));
  expect(await storedAudioSeconds(page, stored.id)).toBeCloseTo(17.4, 0);
  // lecture, copie, suppression, liste : les mêmes que pour un enregistrement
  await expect(page.getByRole("button", { name: "Lire" })).toBeVisible();
  await page.getByRole("button", { name: "Copier" }).click();
  expect((await outbox(page)).copied).toEqual([text]);
  await expect(page.getByRole("button", { name: "Supprimer la séance" })).toBeEnabled();
  await expect(page.locator("#view-session").getByRole("button", { name: "Reprendre l'enregistrement" }), "un fichier importé ne se prolonge pas").toBeHidden();
  await page.getByRole("link", { name: "Séances" }).click();
  await expect(page.locator("#sessions li")).toHaveCount(1);
  await expect(page.locator("#sessions li")).toContainText(text.slice(0, 30));
  // Dans WebKit, l'interception est aveugle sous service worker (voir hors-connexion.spec.ts) : vérifié sous Chromium seulement.
  if (browserName === "chromium") await expectNoOffsiteRequests(page, offsite);
  else testInfo.annotations.push({ type: "non vérifié", description: "requêtes hors site invisibles pour Playwright dans WebKit sous service worker" });
});

test("un fichier vidéo est accepté et transcrit", async ({ page }, testInfo) => {
  await openReady(page, ISOLATED);

  await chooseImportFile(page, "video/fr-courte.mp4");
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 120_000 });

  const text = await page.locator("#session-text").innerText();
  const rate = wer(references["fr-courte.wav"].text, text);
  console.log(`[${testInfo.project.name}] import vidéo : WER ${(rate * 100).toFixed(1)} %`);
  expect(rate, `texte obtenu : ${text}`).toBeLessThanOrEqual(MAX_WER);
  await expect(page.locator("#session-source")).toHaveText("fr-courte.mp4");
});

/** Le fichier de référence à deux voix, trois fois de suite : 108 s, que le moteur transcrit en plusieurs blocs. */
const LONG = () => repeatedWav("fr-deux-voix.wav", 3);
const LONG_TEXT = Array(3).fill(references["fr-deux-voix.wav"].text).join(" ");

test("l'avancement est affiché pendant la transcription d'un fichier long, et le texte arrive au fur et à mesure", async ({ page }, testInfo) => {
  // Arrange : un moteur ralenti, pour que les étapes se voient
  await openReady(page, ISOLATED);
  await slowEngine(page, 2500);

  // Act
  await chooseImportFile(page, LONG());
  await expect(page.locator("#view-session")).toBeVisible({ timeout: 60_000 });

  // Assert : une barre qui avance par étapes, un reste annoncé, du texte avant la fin
  const bar = page.locator("#session-catch-up-progress");
  await expect(bar).toBeVisible();
  await expect(page.locator("#session-catch-up-text")).toContainText(/^Il reste .+ d'audio à transcrire\. Le texte s'affiche au fur et à mesure/);
  const seen: { done: number; caption: string; characters: number }[] = [];
  while (await page.locator("#session-catch-up").isVisible()) {
    seen.push({
      done: await bar.evaluate((node: HTMLProgressElement) => node.value / node.max).catch(() => 1),
      caption: await page.locator("#session-catch-up-text").innerText().catch(() => ""),
      characters: (await page.locator("#session-text").innerText()).length,
    });
    await page.waitForTimeout(400);
  }
  const steps = [...new Set(seen.map((sample) => sample.done.toFixed(2)))];
  console.log(`[${testInfo.project.name}] import long : étapes ${steps.join(", ")} ; restes « ${[...new Set(seen.map((sample) => sample.caption.split(".")[0]))].join(" » « ")} »`);
  expect(steps.length, "au moins trois étapes distinctes").toBeGreaterThanOrEqual(3);
  expect(seen.map((sample) => sample.done)).toEqual([...seen.map((sample) => sample.done)].sort((x, y) => x - y));
  const partial = seen.filter((sample) => sample.characters > 0 && sample.done < 0.8);
  expect(partial.length, "du texte était affiché alors qu'il restait de l'audio à transcrire").toBeGreaterThan(0);
  const text = await page.locator("#session-text").innerText();
  expect(wer(LONG_TEXT, text), `texte obtenu : ${text}`).toBeLessThanOrEqual(MAX_WER);
});

test("une transcription de fichier coupée par la fermeture de l'app reprend à la réouverture, sans rien refaire ni perdre", async ({ page }) => {
  // Arrange : la transcription d'un fichier est en route, une partie du texte est acquise
  await openReady(page, ISOLATED);
  await slowEngine(page, 2500);
  await chooseImportFile(page, LONG());
  await expect.poll(async () => (await storedSessions(page))[0]?.pieces[0].segments.length ?? 0, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
  const [before] = await storedSessions(page);
  expect(before.pieces[0].transcribedSeconds).toBeLessThan(before.pieces[0].savedSeconds - 5);

  // Act : l'app est fermée brutalement puis rouverte
  await page.reload();
  await expectReady(page);
  await expect(page.locator("#session-catch-up")).toBeHidden({ timeout: 120_000 });

  // Assert : le texte acquis avant la coupure est resté, la suite s'y est ajoutée, le tout est juste
  const [after] = await storedSessions(page);
  expect(after.pieces[0].transcribedSeconds).toBe(after.pieces[0].savedSeconds);
  expect(after.pieces[0].segments.slice(0, before.pieces[0].segments.length)).toEqual(before.pieces[0].segments);
  expect(after.pieces[0].segments.length).toBeGreaterThan(before.pieces[0].segments.length);
  const text = await page.locator("#session-text").innerText();
  expect(wer(LONG_TEXT, text), `texte obtenu : ${text}`).toBeLessThanOrEqual(MAX_WER);
});

test("un format non pris en charge donne un message clair, et aucune séance", async ({ page }) => {
  await openReady(page, ISOLATED);

  await chooseImportFile(page, { name: "notes.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("Ceci n'est pas un fichier audio.") });

  await expect(page.getByRole("alert")).toContainText("« notes.mp3 » n'a pas pu être lu : ce navigateur ne sait pas en extraire le son");
  await expect(page.getByRole("alert")).toContainText("m4a, mp3, wav, mp4, mov");
  await expect(page.locator("#view-home")).toBeVisible();
  await expect(page.getByRole("button", { name: "Importer un fichier" })).toBeEnabled();
  expect(await storedSessions(page)).toHaveLength(0);
});
