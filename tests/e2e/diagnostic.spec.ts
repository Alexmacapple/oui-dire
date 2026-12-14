// Ticket #4 : la page de diagnostic, outil du ticket humain #5. Elle affiche l'état du moteur et mesure
// la transcription de l'extrait de référence embarqué.
import { expect, test } from "@playwright/test";
import { expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, putStoredSession, references, startRecording, stopRecording, storedSessions, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

// Ce test mesure le réseau : le service worker est bloqué (voir expectNoOffsiteRequests). Le serveur isole la page.
test.use({ serviceWorkers: "block" });

test("la page de diagnostic affiche l'état du moteur et transcrit l'extrait de référence", async ({ page, context }, testInfo) => {
  // Arrange
  const offsite = await forbidOffsiteRequests(context);
  await page.goto(`${ISOLATED}diagnostic.html`);
  await expect(page.getByRole("status")).toHaveText("Prêt pour la mesure", { timeout: 120_000 });

  // Assert : les valeurs que le ticket #5 doit relever
  await expect(page.locator("#diag-isolated")).toHaveText("oui");
  await expect(page.locator("#diag-engine")).toHaveText("WebAssembly (CPU)");
  expect(Number(await page.locator("#diag-threads").innerText())).toBeGreaterThan(1);
  expect(Number(await page.locator("#diag-cores").innerText())).toBeGreaterThan(0);
  await expect(page.locator("#diag-user-agent")).toHaveText(await page.evaluate(() => navigator.userAgent));

  // #23 : le libellé du bouton de copie revient à l'état initial quand le résumé change (mutation : jamais remis)
  const copySummary = page.locator("#copy");
  await copySummary.click();
  await expect(copySummary).not.toHaveText("Copier les résultats");

  // Act : mesurer
  await page.getByRole("button", { name: "Lancer la mesure" }).click();
  await expect(page.getByRole("status")).toHaveText("Mesure terminée", { timeout: 120_000 });
  await expect(copySummary).toHaveText("Copier les résultats");

  // Assert : le texte, le temps et le rapport à la durée de parole
  const text = await page.locator("#diag-text").innerText();
  const rate = wer(references["fr-courte.wav"].text, text);
  const seconds = Number((await page.locator("#diag-time").innerText()).replace(",", ".").replace(/[^\d.]/g, ""));
  const ratio = Number((await page.locator("#diag-ratio").innerText()).replace(",", ".").replace(/[^\d.]/g, ""));
  console.log(`[${testInfo.project.name}] diagnostic : ${seconds} s pour 10,5 s de parole (rapport ${ratio}), WER ${(rate * 100).toFixed(1)} %\n  texte : ${text}`);
  expect(rate, `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);
  expect(seconds).toBeGreaterThan(0);
  expect(ratio).toBeCloseTo(seconds / references["fr-courte.wav"].seconds, 1);
  await expectNoOffsiteRequests(page, offsite);

  // le résumé à coller dans le ticket reprend les valeurs affichées
  const summary = await page.locator("#diag-summary").inputValue();
  expect(summary).toContain("crossOriginIsolated : oui");
  expect(summary).toContain(text);
});

// Issue #20 : le journal d'essai. Un vrai passage à l'arrière-plan est impossible dans Playwright : la page annonce
// « hidden » puis « visible » comme le ferait le navigateur, et l'audio continue (ce que l'essai sur téléphone vérifie).
// Mutations qui doivent faire échouer ce test : la page de diagnostic n'appelle plus showTrace ; le rapport recopie
// le texte des énoncés ; l'écriture du départ n'est plus marquée ou plus reconnue (« départ non écrit ») ; l'audio
// ou les énoncés sauvegardés pendant l'absence ne sont plus comptés. Limite : le nombre exact de sauvegardes n'est pas
// comparé (le test unitaire du journal vérifie que l'écriture du départ n'y entre pas).
test("#20 : la page de diagnostic donne le journal d'essai du dernier enregistrement, sans le texte de la réunion", async ({ page }) => {
  // Arrange : un enregistrement qui reste à l'arrière-plan jusqu'à ce que le stockage garde, après le départ, une
  // tranche d'audio et un énoncé acquis pendant l'absence. On attend ce signal dans le stockage plutôt qu'un délai fixe :
  // une tranche part toutes les 5 s d'audio et la transcription sur CPU varie d'un navigateur à l'autre
  const turn = (state: "hidden" | "visible") => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  const storedAbsence = async () => {
    const trace = (await storedSessions(page)).flatMap((session) => session.pieces).flatMap((piece) => piece.trace ?? []);
    const left = trace.find((event) => event.kind === "hidden");
    if (!left) return { departure: false, slice: false, segment: false };
    const saves = trace.flatMap((event) => (event.kind === "save" ? [event] : []));
    const before = saves.filter((save) => save.t <= left.t && !save.departure).at(-1)?.saved ?? 0;
    const during = saves.filter((save) => save.t > left.t && !save.departure);
    return {
      departure: saves.some((save) => save.departure === true && save.t >= left.t),
      slice: during.some((save) => save.saved > before),
      segment: during.some((save) => save.segments > left.segments),
    };
  };
  await openReady(page, ISOLATED);
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await page.waitForTimeout(1000); // le départ tombe avant la parole (le faux micro commence après 1 s de silence)
  await turn("hidden");
  await expect.poll(storedAbsence, { timeout: 120_000, intervals: [500] }).toEqual({ departure: true, slice: true, segment: true });
  await turn("visible");
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  const text = await stopRecording(page);
  expect(text.length, "la séance doit avoir du texte, pour vérifier qu'il n'est pas dans le journal").toBeGreaterThan(20);

  const [session] = await storedSessions(page);
  const old = session.createdAt - 86400000;
  await putStoredSession(page, {
    ...session, id: "ancien", createdAt: old,
    pieces: [{ ...session.pieces[0], id: "avant", startedAt: old, backupState: "failed", trace: [{ t: old, kind: "start", heard: 0, segments: 0 }] }],
  });

  // Act
  await page.goto(`${ISOLATED}diagnostic.html`);

  // Assert : le résumé de l'absence (départ écrit, au moins une vraie tranche et un énoncé sauvegardés pendant), et
  // aucun mot de la séance
  const report = page.locator("#trace-report");
  await expect(report).toHaveValue(/Morceau 1 sur 1/);
  const value = await report.inputValue();
  const agent = await page.evaluate(() => navigator.userAgent);
  expect(value).not.toContain(agent);
  expect(value).not.toMatch(/segmentEnds|Données brutes|\d{2}\/\d{2}\/\d{4}/);
  const details = page.locator("#trace-details");
  await expect(details).not.toBeChecked();
  await details.check();
  const raw = await report.inputValue();
  expect(raw).toContain(agent);
  expect(raw).toContain("segmentEnds");
  expect(raw).toContain(String(session.pieces[0].startedAt));
  expect(raw).not.toContain(text);
  await page.locator("#trace-session").selectOption("1");
  await expect(details).not.toBeChecked();
  await expect(report).toHaveValue(/Aucun passage/);
  await expect(report).toHaveValue(/Aucune copie de secours enregistrée/);
  expect(await report.inputValue()).not.toContain(agent);
  await page.locator("#trace-session").selectOption("0");
  await expect(report).toHaveValue(value);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async (content: string) => { document.body.dataset.copied = content; } },
  }));
  await page.click("#copy-trace");
  await expect(page.locator("#copy-trace-feedback")).toHaveText("Journal copié");
  expect(await page.evaluate(() => document.body.dataset.copied)).toBe(value);
  await details.check();
  await expect(page.locator("#copy-trace-feedback")).toBeEmpty();
  await expect(page.locator("#copy-trace")).toHaveText("Copier le journal");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.click("#copy-trace");
  await expect(page.locator("#copy-trace-feedback")).toHaveText(/copier à la main/);
  expect(await report.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe(raw);
  // #27 : depuis la version 3 du journal, l'absence donne aussi son audio muet (zéros exacts)
  const absence = value.match(/Absence 1 à [\d:]+ : [\d,]+ s, audio non capté \S+ s, audio muet \(zéros exacts\) [\d,]+ s, départ écrit, (\d+) sauvegardes?, (\d+) énoncés? transcrits? et ([\d,]+) s d'audio sauvegardés pendant l'absence ; retard du texte au retour \S+ s/);
  expect(absence, `journal : ${value}`).not.toBeNull();
  const [saves, segments, audio] = [absence![1], absence![2], absence![3].replace(",", ".")].map(Number);
  expect(saves, `journal : ${value}`).toBeGreaterThanOrEqual(1);
  expect(segments, `journal : ${value}`).toBeGreaterThanOrEqual(1);
  expect(audio, `journal : ${value}`).toBeGreaterThan(0);
  expect(value).toMatch(/Événements : .*arrière-plan, .*premier plan/);
  // les mots de plus de 6 lettres, sans ponctuation ni casse : la référence en compte cinq, le texte transcrit au moins 3
  const normalize = (source: string) => source.normalize("NFC").toLocaleLowerCase("fr");
  const journal = normalize(value);
  const words = normalize(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 6);
  expect(words.length, `mots testés : ${words.join(", ")}`).toBeGreaterThanOrEqual(3);
  for (const word of words) expect(journal, `le journal recopie « ${word} »`).not.toContain(word);
});

// Relecture du 11 décembre : la page attendait la lecture du journal (toutes les séances du stockage) avant d'afficher
// l'environnement et de charger le moteur. Ici l'ouverture de la base des séances reste en attente jusqu'au signal du
// test. Mutations qui doivent faire échouer ce test : remettre « await showTrace() » dans boot ; (#23) le bouton de copie
// du journal actif pendant la lecture ; pas de message quand le stockage tarde.
test("#20 : la page de diagnostic charge le moteur sans attendre la lecture du journal d'essai", async ({ page }) => {
  // Arrange
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    Object.assign(window, { releaseJournal: () => release() });
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      if (name !== "oui-dire") return open.call(this, name, version);
      const held = {} as Record<string, unknown>;
      void gate.then(() => {
        const request = open.call(this, name, version);
        Object.defineProperty(held, "result", { get: () => request.result });
        Object.defineProperty(held, "error", { get: () => request.error });
        for (const event of ["upgradeneeded", "success", "error", "blocked"]) {
          request.addEventListener(event, (fired) => (held[`on${event}`] as ((fired: Event) => void) | undefined)?.(fired));
        }
      });
      return held as unknown as IDBOpenDBRequest;
    };
  });

  // Act
  await page.goto(`${ISOLATED}diagnostic.html`);

  // Assert : moteur prêt et environnement affiché pendant que le journal est encore en lecture, puis le journal
  await expect(page.getByRole("status")).toHaveText("Prêt pour la mesure", { timeout: 120_000 });
  await expect(page.locator("#diag-user-agent")).toHaveText(await page.evaluate(() => navigator.userAgent));
  const report = page.locator("#trace-report");
  const copyJournal = page.getByRole("button", { name: "Copier le journal" });
  await expect(report).toHaveValue(/^Lecture du journal…/);
  await expect(copyJournal).toBeDisabled();
  // #23 : au bout de 10 s, la page dit que le stockage ne répond pas, sans abandonner la lecture
  await expect(report).toHaveValue(/le stockage de l'app ne répond pas/, { timeout: 20_000 });
  await expect(copyJournal).toBeDisabled();
  await page.evaluate(() => (window as unknown as { releaseJournal: () => void }).releaseJournal());
  await expect(report).toHaveValue(/^Aucun enregistrement avec journal d'essai/);
  await expect(copyJournal).toBeEnabled();
});

test("une mesure en échec ne conserve pas les résultats de la précédente", async ({ page }) => {
  await page.goto(`${ISOLATED}diagnostic.html`);
  const run = page.getByRole("button", { name: "Lancer la mesure" });
  await run.click();
  await expect(page.getByRole("status")).toHaveText("Mesure terminée");
  await expect(page.locator("#diag-text")).not.toBeEmpty();
  await page.route("**/*.wav", (route) => route.abort());
  await run.click();
  await expect(page.getByRole("status")).toHaveText("La mesure a échoué");
  for (const field of ["clip", "time", "ratio", "text"]) await expect(page.locator("#diag-" + field)).toBeEmpty();
  await expect(page.locator("#diag-summary")).not.toHaveValue(/Texte transcrit|Temps de transcription/);
  await expect(run).toBeEnabled();
});

test("une fiche récente illisible est distinguée d’une absence de journal", async ({ page }) => {
  await openReady(page, ISOLATED);
  await putStoredSession(page, { schema: 1, id: "abimee", createdAt: 123, pieces: [{ segments: null }] });
  await page.goto(`${ISOLATED}diagnostic.html`);
  await expect(page.locator("#trace-report")).toHaveValue(/Journal illisible/);
});

for (const mode of ["illisible", "verrou global"]) {
  test(`le diagnostic distingue un journal ${mode} sans déduire une autre prise`, async ({ page }, testInfo) => {
    await openReady(page, ISOLATED);
    const now = Date.now();
    const trace = mode === "illisible" ? "invalide" : [{ kind: "start", t: now, heard: 0 }];
    await putStoredSession(page, {
      schema: 1, id: "trace", createdAt: now, language: "fr", speakers: false, speakerNames: {},
      pieces: [{ id: "a", startedAt: now, endedAt: now, state: "recording", savedSeconds: 0,
        audioDeleted: false, transcribedSeconds: 0, slices: 0, segments: [], trace }],
    });
    if (mode === "verrou global") await page.addInitScript(() => {
      Object.assign(navigator.locks, { query: async () => ({ held: [{ name: "oui-dire:enregistrement" }] }) });
    });
    await page.goto(ISOLATED + "diagnostic.html");
    await expect(page.locator("#trace-report")).toHaveValue(mode === "illisible" ? /journal illisible/i : /enregistrement inconnu/i, { timeout: 3000 });
    await page.screenshot({ path: testInfo.outputPath("journal.png"), fullPage: true });
  });
}
