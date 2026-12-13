// La politique de sécurité du contenu (CSP, balise meta de app/index.html et app/diagnostic.html) : une requête vers
// un hôte non autorisé est refusée par le navigateur lui-même, et l'app se charge et enregistre sans aucune violation
// (moteur WebAssembly, worker, worklet audio chargé depuis un blob, réécoute). De Hugging Face, seuls les dossiers des
// deux modèles sont permis (BP-01). Affichée dans le cadre d'un autre site, l'app ne démarre pas (BP-03).
// Mutations qui doivent faire échouer ce fichier : retirer la balise meta Content-Security-Policy de app/index.html ;
// y remettre « https://huggingface.co » seul dans connect-src ; dans src/config.ts, remplacer
// « window.top !== window.self » par « false ».
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectReady, ISOLATED, PLAIN, stopRecording, useFakeMic, fakeMicDone, startRecording } from "../support/app.ts";

type Violation = { directive: string; blocked: string };

/** Consigne, dès le chargement, chaque violation de la CSP dans window.cspViolations. */
async function watchViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: { directive: string; blocked: string }[] = [];
    (window as unknown as { cspViolations: typeof seen }).cspViolations = seen;
    document.addEventListener("securitypolicyviolation", (event) => seen.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
  });
}

const violations = (page: Page): Promise<Violation[]> => page.evaluate(() => (window as unknown as { cspViolations: Violation[] }).cspViolations);

test("B-002 : l'app se charge et enregistre sans violation de CSP ; un fetch vers un hôte non autorisé est refusé", async ({ page }) => {
  // Arrange
  await watchViolations(page);
  await page.goto(ISOLATED);
  await expectReady(page);
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toContain("connect-src 'self' https://huggingface.co/rjwittams/cohere-transcribe-2-nano-onnx-q4/resolve/ https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/ https://*.hf.co;");

  // l'enregistrement charge le worklet audio depuis un blob : la CSP doit le laisser passer
  await useFakeMic(page, "fr-courte.wav");
  await startRecording(page);
  await fakeMicDone(page);
  await page.waitForTimeout(1500);
  await stopRecording(page);
  expect(await violations(page), "aucune violation pendant le chargement et l'enregistrement").toEqual([]);

  // Act : une requête vers un hôte que la CSP n'autorise pas, puis vers Hugging Face hors des dossiers des modèles
  // (l'API d'envoi de jeux de données, par exemple)
  const outcome = await page.evaluate(() => fetch("https://exemple-non-autorise.invalid/fuite").then(() => "envoyée", () => "refusée"));
  const api = await page.evaluate(() => fetch("https://huggingface.co/api/datasets", { method: "POST", body: "{}" }).then(() => "envoyée", () => "refusée"));

  // Assert : refusées, et refusées par la CSP (pas seulement par l'absence de réseau)
  expect(outcome).toBe("refusée");
  expect(api).toBe("refusée");
  // (selon le navigateur, blockedURI donne l'URL entière ou la seule origine)
  await expect.poll(async () => (await violations(page)).map(({ directive, blocked }) => `${directive} ${new URL(blocked).hostname}`))
    .toEqual(["connect-src exemple-non-autorise.invalid", "connect-src huggingface.co"]);
});

test("B-002 : la page de diagnostic porte la même CSP que l'app", async ({ page }) => {
  await page.goto(ISOLATED);
  const app = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  await page.goto(`${ISOLATED}diagnostic.html`);
  expect(app).toBeTruthy();
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content")).toBe(app);
});

test("BP-03 : affichée dans le cadre d'un autre site, l'app ne démarre pas et propose de s'ouvrir directement", async ({ page }) => {
  // Arrange : une page d'un autre site (localhost n'est pas le même site que 127.0.0.1) qui affiche l'app dans une
  // iframe. Ce site est lui aussi en boucle locale : sous Chromium, la protection Local Network Access refuse à une
  // page publique, a fortiori non sécurisée (ancien site-tiers.invalid), d'encadrer 127.0.0.1, et l'iframe restait
  // vide (net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS) sans que l'app soit jamais chargée. En production, le site
  // tiers et GitHub Pages sont tous deux publics : même relation qu'ici. La page vient vraiment du serveur (un 404
  // suffit) pour que le navigateur lui attribue l'adresse de boucle locale, puis reçoit son contenu.
  const host = new URL("/site-tiers", PLAIN);
  host.hostname = "localhost";

  // Act
  await page.goto(host.href);
  await page.setContent(`<!doctype html><title>Tiers</title><iframe src="${ISOLATED}" width="390" height="700"></iframe>`);
  expect(new URL(page.url()).origin).toBe(host.origin);

  // Assert : un lien pour ouvrir l'app hors du cadre, et rien de l'app
  const frame = page.frameLocator("iframe");
  const link = frame.getByRole("link", { name: "Ouvrir Ouï-dire directement" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", ISOLATED);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(frame.getByRole("button", { name: "Démarrer l'enregistrement" })).toHaveCount(0);
});

// (à ranger dans tests/e2e/diagnostic.spec.ts, hors du périmètre de ce correctif)
test.describe("r1-z02-015 : diagnostic en échec", () => {
  // page.route doit voir les requêtes du modèle : sous WebKit, une requête servie par le service worker lui échappe
  test.use({ serviceWorkers: "block" });

  test("r1-z02-015 : l'échec du chargement du modèle entre dans le résumé à copier pour le ticket", async ({ page }) => {
    // Arrange : le modèle n'est pas sur l'appareil (contexte neuf) et ne peut pas être téléchargé
    await page.route((url) => url.pathname.includes("/models/") || url.hostname.endsWith("huggingface.co"), (route) => route.abort());

    // Act
    await page.goto(`${ISOLATED}diagnostic.html`);
    await expect(page.getByRole("status")).toHaveText("Le modèle n'a pas pu être chargé", { timeout: 60_000 });

    // Assert : le message affiché figure dans le résumé
    const message = await page.locator("#failure").innerText();
    expect(message).toMatch(/^Chargement impossible : /);
    await expect(page.locator("#diag-summary")).toHaveValue(new RegExp(`Échec : ${message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  });
});
