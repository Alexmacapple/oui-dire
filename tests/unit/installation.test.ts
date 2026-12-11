// Issue #17 : quel écran montrer au démarrage selon l'appareil, l'installation et ce que l'onglet contient déjà
// (src/install.ts). Mutations qui doivent faire échouer ces tests : voir le commentaire de chaque test.
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectPlatform, installGuide, installGuideEnabled, readyStatus, startScreen, tabUsed } from "../../src/install.ts";
import type { InstallContext } from "../../src/install.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const context = (overrides: Partial<InstallContext> = {}): InstallContext => ({
  platform: "ios",
  installed: false,
  tabUsed: false,
  guideEnabled: true,
  ...overrides,
});

// mutation : detectPlatform rend toujours "desktop", ou ne teste plus maxTouchPoints pour le Mac
test("#17 : iPhone, iPad (qui se dit Mac mais a un écran tactile) et Android sont reconnus ; un ordinateur, même tactile, reste un ordinateur", () => {
  assert.equal(detectPlatform(IPHONE, 5), "ios");
  assert.equal(detectPlatform(IPAD_AS_MAC, 5), "ios");
  assert.equal(detectPlatform(ANDROID, 5), "android");
  assert.equal(detectPlatform(IPAD_AS_MAC, 0), "desktop");
  assert.equal(detectPlatform(WINDOWS, 10), "desktop");
});

// mutation : startScreen rend { screen: "app" } pour un onglet mobile neuf
test("#17 D1 : onglet de téléphone, app non installée, rien de stocké : l'écran d'installation d'abord", () => {
  assert.deepEqual(startScreen(context({ platform: "ios" })), { screen: "install", banner: false, desktopNote: false });
  assert.deepEqual(startScreen(context({ platform: "android" })), { screen: "install", banner: false, desktopNote: false });
});

// mutation : retirer le test de installed dans startScreen
test("#17 : lancée depuis l'écran d'accueil, l'app s'ouvre comme avant, sans écran ni bandeau", () => {
  assert.deepEqual(startScreen(context({ installed: true })), { screen: "app", banner: false, desktopNote: false });
  assert.deepEqual(startScreen(context({ installed: true, tabUsed: true })), { screen: "app", banner: false, desktopNote: false });
});

// mutation : traiter "desktop" comme un téléphone, ou ne plus poser desktopNote
test("#17 D3 : sur ordinateur, pas d'écran d'installation, mais la ligne « pensée pour le téléphone »", () => {
  assert.deepEqual(startScreen(context({ platform: "desktop" })), { screen: "app", banner: false, desktopNote: true });
  assert.deepEqual(startScreen(context({ platform: "desktop", tabUsed: true })), { screen: "app", banner: false, desktopNote: true });
});

// mutation : faire passer tabUsed après le test de l'écran d'installation, ou ne plus poser banner
test("#17 D4 : onglet déjà utilisé : accès direct, avec le bandeau d'installation et de partage", () => {
  assert.deepEqual(startScreen(context({ platform: "ios", tabUsed: true })), { screen: "app", banner: true, desktopNote: false });
  assert.deepEqual(startScreen(context({ platform: "android", tabUsed: true })), { screen: "app", banner: true, desktopNote: false });
});

// mutation : ignorer guideEnabled dans startScreen
test("#17 : guide coupé (poste de développement sans ?installation=1) : comportement d'avant, ni écran, ni bandeau, ni ligne", () => {
  for (const platform of ["ios", "android", "desktop"] as const) {
    assert.deepEqual(startScreen(context({ platform, guideEnabled: false })), { screen: "app", banner: false, desktopNote: false });
    assert.deepEqual(startScreen(context({ platform, guideEnabled: false, tabUsed: true })), { screen: "app", banner: false, desktopNote: false });
  }
});

// mutation : installGuide ignore promptAvailable, ou rend un guide Android sur iPhone
test("#17 D2 : iPhone : étapes de Safari ; Android : le bouton si Chrome propose l'installation, sinon les étapes écrites", () => {
  assert.equal(installGuide("ios", false), "ios");
  assert.equal(installGuide("ios", true), "ios");
  assert.equal(installGuide("android", true), "android-button");
  assert.equal(installGuide("android", false), "android-steps");
});

// mutation : tabUsed ne regarde plus que les séances, ou que le modèle complet
test("#17 D4 : l'onglet est « utilisé » s'il contient des séances, tout ou partie du modèle, ou l'a déjà chargé", () => {
  const empty = { sessions: 0, missingBytes: 307_800_000, totalBytes: 307_800_000, modelWasReady: false };
  assert.equal(tabUsed(empty), false);
  assert.equal(tabUsed({ ...empty, sessions: 1 }), true);
  assert.equal(tabUsed({ ...empty, missingBytes: 0 }), true);
  assert.equal(tabUsed({ ...empty, missingBytes: 200_000_000 }), true, "un téléchargement commencé dans l'onglet");
  assert.equal(tabUsed({ ...empty, modelWasReady: true }), true, "le modèle chargé un jour puis effacé par le navigateur");
  assert.equal(tabUsed({ ...empty, missingBytes: 0, totalBytes: 0 }), false, "état du modèle illisible : rien de prouvé");
});

// mutation : installGuideEnabled lit ?installation hors du poste de développement, ou rend devHost
test("#17 : sur le site publié, le guide est toujours actif : aucun paramètre d'adresse ne le coupe", () => {
  assert.equal(installGuideEnabled(false, ""), true);
  assert.equal(installGuideEnabled(false, "?installation=0"), true);
  assert.equal(installGuideEnabled(false, "?installation=1"), true);
});

test("#17 : sur le poste de développement, le guide est coupé par défaut (tests existants) et allumé par ?installation=1", () => {
  assert.equal(installGuideEnabled(true, ""), false);
  assert.equal(installGuideEnabled(true, "?installation=0"), false);
  assert.equal(installGuideEnabled(true, "?installation=1"), true);
  assert.equal(installGuideEnabled(true, "?models=hub&installation=1"), true);
});

// Issue #19 : « Prête, hors connexion » seulement si l'app ET le modèle restent disponibles sans réseau.
// mutation : readyStatus ne regarde plus que le service worker, ou traite un état illisible comme conservé
test("#19 : modèle non conservé, l'app prête ne promet pas de s'ouvrir hors connexion", () => {
  assert.equal(readyStatus(true, false), "Prête pour cette séance. Connexion nécessaire au prochain démarrage.");
  assert.equal(readyStatus(false, false), "Prête pour cette séance. Connexion nécessaire au prochain démarrage.");
});

test("#19 : app et modèle disponibles sans réseau, « Prête, hors connexion »", () => {
  assert.equal(readyStatus(true, true), "Prête, hors connexion.");
});

test("#19 : sans service worker, ou si l'état du modèle est illisible, rien n'est promis", () => {
  assert.equal(readyStatus(false, true), "Prête.");
  assert.equal(readyStatus(true, null), "Prête.");
  assert.equal(readyStatus(false, null), "Prête.");
});
