// Tests de bout en bout de Ouï-dire, en local, dans WebKit (proche de Safari) et Chromium (proche d'Android).
// Le site doit être construit (npm run build) et le miroir du modèle présent (npm run fetch-model) :
// la commande « npm test » fait les deux avant de lancer la suite.
import { defineConfig, devices } from "@playwright/test";
import { ISOLATED } from "./scripts/ports.ts";

export default defineConfig({
  testDir: "tests/e2e",
  // La transcription sur CPU est lourde : un test à la fois, pour que les durées restent comparables.
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  webServer: {
    command: "node scripts/serve.mjs",
    url: ISOLATED,
    reuseExistingServer: true,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Pixel 7"],
        // le faux micro joue un fichier par un AudioContext créé hors d'un geste de l'utilisateur
        launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
      },
    },
    { name: "webkit", use: { ...devices["iPhone 12 Pro Max"] } },
  ],
});
