// Captures « avant correction » du ticket #14 : WebKit en largeur iPhone 12 Pro Max, sur des ports à part
// (8891 et 8892) pour ne pas gêner la suite de tests. Lancement :
//   npx playwright test -c tests/captures/playwright.config.ts
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  workers: 1,
  fullyParallel: false,
  timeout: 400_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  outputDir: "../../test-results/captures",
  webServer: {
    command: "OUI_DIRE_PORT_ISOLE=8891 OUI_DIRE_PORT_SIMPLE=8892 node scripts/serve.mjs",
    url: "http://127.0.0.1:8891/oui-dire/",
    reuseExistingServer: true,
    cwd: "../..",
  },
  projects: [{ name: "webkit-iphone", use: { ...devices["iPhone 12 Pro Max"] } }],
});
