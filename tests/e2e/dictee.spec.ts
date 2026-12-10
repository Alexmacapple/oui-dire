// Ticket #2 : dictée locale de bout en bout sur le moteur CPU.
import { expect, test } from "@playwright/test";
import { expectNoOffsiteRequests, fakeMicDone, forbidOffsiteRequests, ISOLATED, MAX_WER, openReady, PLAIN, references, useFakeMic } from "../support/app.ts";
import { wer } from "../support/wer.ts";

const AUDIO = "fr-une-voix.wav";

// Le service worker est bloqué dans tout ce fichier, pour deux raisons :
// - ces tests mesurent le réseau, et l'interception de Playwright est aveugle dans WebKit quand un service
//   worker contrôle la page (voir expectNoOffsiteRequests) ;
// - sans en-têtes du serveur, c'est lui qui isole la page : le cas « sans isolation » est celui où il manque.
// L'isolation par le service worker a ses propres tests : tests/e2e/isolation.spec.ts.
test.use({ serviceWorkers: "block" });

const CASES = [
  { name: "avec isolation cross-origin, à plusieurs fils", origin: ISOLATED, isolated: "oui", multithread: true },
  { name: "sans isolation cross-origin, à un seul fil", origin: PLAIN, isolated: "non", multithread: false },
];

for (const { name, origin, isolated, multithread } of CASES) {
  test(`la dictée transcrit le français ${name}`, async ({ page, context }, testInfo) => {
    // Arrange : aucune requête hors du serveur local, et un piège sur navigator.gpu
    const offsite = await forbidOffsiteRequests(context);
    const requested: string[] = [];
    page.on("request", (request) => requested.push(request.url()));
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "gpu", {
        configurable: true,
        get() {
          (window as unknown as { gpuTouched: boolean }).gpuTouched = true;
          return undefined;
        },
      });
    });
    await openReady(page, origin);
    await useFakeMic(page, AUDIO);

    // Act : dicter le fichier de référence
    await page.getByRole("button", { name: "Démarrer la dictée" }).click();
    await expect(page.locator("#status, #failure:not([hidden])").last(), "la dictée doit démarrer sans message d'erreur").toHaveText("Dictée en cours");
    // le texte apparaît au fil de la parole, avant la fin du fichier
    await expect(page.locator("#transcript")).toHaveText(/\p{L}{3,}/u, { timeout: 30_000 });
    const micStillPlaying = await page.evaluate(() => Promise.race([window.fakeMicDone!.then(() => false), Promise.resolve(true)]));
    await fakeMicDone(page);
    await page.waitForTimeout(1500); // le silence de fin du fichier clôt le dernier énoncé
    await page.getByRole("button", { name: "Arrêter" }).click();
    await expect(page.getByRole("status")).toHaveText("Dictée terminée", { timeout: 60_000 });

    // Assert : le texte, le moteur, le réseau
    const text = await page.locator("#final-text").innerText();
    const rate = wer(references[AUDIO].text, text);
    const threads = Number(await page.locator("#engine-threads").innerText());
    testInfo.annotations.push({ type: "WER", description: `${(rate * 100).toFixed(1)} %` });
    console.log(`[${testInfo.project.name}] ${name} : WER ${(rate * 100).toFixed(1)} %, ${threads} fil(s)\n  texte : ${text}`);
    expect(micStillPlaying, "du texte devait apparaître avant la fin de l'audio").toBe(true);
    expect(rate, `texte transcrit : ${text}`).toBeLessThanOrEqual(MAX_WER);

    await expect(page.locator("#engine-device")).toHaveText("WebAssembly (CPU)");
    await expect(page.locator("#engine-isolated")).toHaveText(isolated);
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(multithread);
    if (multithread) expect(threads).toBeGreaterThan(1);
    else expect(threads).toBe(1);

    expect(await page.evaluate(() => (window as unknown as { gpuTouched?: boolean }).gpuTouched ?? false), "navigator.gpu ne doit jamais être lu").toBe(false);
    expect(requested.filter((url) => /webgpu|jsep|asyncify|jspi/i.test(url)), "aucun fichier WebGPU ne doit être demandé").toEqual([]);
    expect(requested.some((url) => url.endsWith("vendor/ort/ort-wasm-simd-threaded.wasm")), "le module WebAssembly vient du site").toBe(true);
    expect(requested.filter((url) => url.includes("/models/nano-q4/")).length, "le modèle vient du miroir local").toBe(6);
    await expectNoOffsiteRequests(page, offsite);
  });
}

test("un fichier du modèle altéré est refusé", async ({ page }) => {
  // Arrange : le miroir sert align.onnx avec un octet changé, à taille égale
  await page.route("**/models/nano-q4/align.onnx", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    body[body.length >> 1] ^= 0xff;
    await route.fulfill({ response, body });
  });

  // Act
  await page.goto(ISOLATED);

  // Assert : le modèle n'est pas chargé et la dictée reste indisponible
  await expect(page.getByRole("alert")).toContainText("ne correspond pas au manifeste", { timeout: 120_000 });
  await expect(page.getByRole("alert")).toContainText("align.onnx");
  await expect(page.getByRole("status")).toHaveText("Le modèle n'a pas pu être chargé");
  await expect(page.getByRole("button", { name: "Démarrer la dictée" })).toBeDisabled();
});
