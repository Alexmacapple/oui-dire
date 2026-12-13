// Issue #17 : guider l'ajout de l'app à l'écran d'accueil. Logique pure, sans DOM : quel écran montrer au
// démarrage, et quel guide d'installation, selon l'appareil, l'installation et ce que l'onglet contient déjà.
// Le câblage (événements, affichage) est dans main.ts.

/** iPhone ou iPad, Android, ou tout le reste, traité comme un ordinateur. */
export type Platform = "ios" | "android" | "desktop";

export type InstallContext = {
  platform: Platform;
  /** l'app tourne ajoutée à l'écran d'accueil (display-mode standalone, ou navigator.standalone d'iOS) */
  installed: boolean;
  /** l'onglet contient déjà des séances ou le modèle (voir tabUsed) */
  tabUsed: boolean;
  /** le guide est actif : toujours sur le site publié (voir installGuideEnabled) */
  guideEnabled: boolean;
};

/**
 * - install : l'écran « Ajouter à l'écran d'accueil », sans téléchargement du modèle ;
 * - app : l'app comme avant, avec, s'il y a lieu, le bandeau (onglet déjà utilisé) ou la ligne de l'ordinateur.
 */
export type StartScreen = { screen: "install" | "app"; banner: boolean; desktopNote: boolean };

/** Les étapes de Safari, le bouton d'installation de Chrome, ou les étapes écrites d'Android. */
export type Guide = "ios" | "android-button" | "android-steps";

/** Ce que le stockage de l'onglet contient déjà. */
export type StoredTraces = { sessions: number; missingBytes: number; totalBytes: number; modelWasReady: boolean };

/**
 * L'appareil, d'après le navigateur. L'iPad se présente comme un Mac depuis iPadOS 13 : seul son écran tactile le
 * trahit (aucun Mac n'en a). Un ordinateur tactile (Windows) reste un ordinateur : l'app y est utilisable telle quelle.
 */
export function detectPlatform(userAgent: string, maxTouchPoints: number): Platform {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "desktop";
}

/** L'écran du démarrage. Rien ne bloque l'onglet qui contient déjà quelque chose : rien n'y est caché ni perdu. */
export function startScreen({ platform, installed, tabUsed, guideEnabled }: InstallContext): StartScreen {
  if (!guideEnabled) return { screen: "app", banner: false, desktopNote: false };
  if (platform === "desktop") return { screen: "app", banner: false, desktopNote: true };
  if (installed) return { screen: "app", banner: false, desktopNote: false };
  if (tabUsed) return { screen: "app", banner: true, desktopNote: false };
  return { screen: "install", banner: false, desktopNote: false };
}

/** iOS n'a aucune API d'installation : toujours les étapes. Android : le bouton seulement si Chrome l'a proposé. */
export function installGuide(platform: "ios" | "android", promptAvailable: boolean): Guide {
  if (platform === "ios") return "ios";
  return promptAvailable ? "android-button" : "android-steps";
}

/** L'onglet a servi : des séances, tout ou partie du modèle, ou un modèle chargé un jour (effacé depuis). Un état du
 * modèle illisible (totalBytes nul) ne prouve rien. */
export function tabUsed({ sessions, missingBytes, totalBytes, modelWasReady }: StoredTraces): boolean {
  return sessions > 0 || modelWasReady || (totalBytes > 0 && missingBytes < totalBytes);
}

/**
 * Le guide est toujours actif sur le site publié : aucun paramètre d'adresse ne le coupe. Sur le poste de
 * développement (et dans les tests), il est coupé par défaut, pour que la suite existante ouvre l'app comme avant,
 * et ?installation=1 l'allume (tests/e2e/installation.spec.ts).
 */
export function installGuideEnabled(devHost: boolean, search: string): boolean {
  if (!devHost) return true;
  return new URLSearchParams(search).get("installation") === "1";
}

/** Issue #19 : le message de l'app prête. « Hors connexion » exige deux preuves distinctes : le service worker
 * a vérifié la présence des fichiers de l'app et le modèle est resté sur l'appareil (null : état illisible,
 * qui ne prouve rien). Un modèle non conservé sert cette séance, mais il faudra le retélécharger. */
export function readyStatus(cacheReady: boolean, modelKept: boolean | null): string {
  if (modelKept === false) return "Prête pour cette séance. Connexion nécessaire au prochain démarrage.";
  return cacheReady && modelKept ? "Prête, hors connexion." : "Prête.";
}

// Ce témoin facultatif aide à distinguer une première ouverture d’une éviction du modèle.
// Les séances et le modèle disposent de leur propre stockage.
const MODEL_READY_KEY = "oui-dire:modele-pret";

export function modelWasReady(): boolean {
  try {
    return localStorage.getItem(MODEL_READY_KEY) !== null;
  } catch {
    return false;
  }
}

export function rememberModel(): void {
  try {
    localStorage.setItem(MODEL_READY_KEY, "1");
  } catch { /* Le modèle chargé reste utilisable même sans témoin. */ }
}
