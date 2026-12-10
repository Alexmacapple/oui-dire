// Ticket #6 : le manifeste et les icônes qui permettent l'ajout à l'écran d'accueil.
import { expect, test } from "@playwright/test";
import { ISOLATED } from "../support/app.ts";

test.use({ serviceWorkers: "block" });

test("le manifeste décrit Ouï-dire en app autonome, avec des icônes qui existent aux bonnes tailles", async ({ page }) => {
  await page.goto(ISOLATED);

  // la page déclare le manifeste et l'icône d'iOS
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(manifestUrl).not.toBeNull();
  const manifest = await page.evaluate(async (href) => (await fetch(href)).json(), manifestUrl!);
  expect(manifest.name).toBe("Ouï-dire");
  expect(manifest.short_name).toBe("Ouï-dire");
  expect(manifest.display).toBe("standalone");
  expect(manifest.lang).toBe("fr");
  expect(new URL(manifest.start_url, new URL(manifestUrl!, ISOLATED)).href).toBe(ISOLATED);
  expect(new URL(manifest.scope, new URL(manifestUrl!, ISOLATED)).href).toBe(ISOLATED);

  // chaque icône déclarée existe, en PNG, à la taille annoncée
  const sizes = async (src: string) => page.evaluate(async (url) => {
    const response = await fetch(url);
    const bitmap = await createImageBitmap(await response.blob());
    return { type: response.headers.get("content-type"), size: `${bitmap.width}x${bitmap.height}` };
  }, src);
  const declared: { src: string; sizes: string; type: string; purpose?: string }[] = manifest.icons;
  for (const icon of declared) {
    expect(await sizes(new URL(icon.src, new URL(manifestUrl!, ISOLATED)).href), icon.src).toEqual({ type: "image/png", size: icon.sizes });
  }
  expect(declared.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(declared.some((icon) => icon.purpose === "maskable"), "une icône masquable pour Android").toBe(true);

  const touchIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect(touchIcon).not.toBeNull();
  expect(await sizes(new URL(touchIcon!, ISOLATED).href)).toEqual({ type: "image/png", size: "180x180" });
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#0f4a38");
});
