// La page de diagnostic : l'état du moteur sur cet appareil, et le temps de transcription de l'extrait de
// référence embarqué. Elle sert aux mesures sur l'iPhone de référence (ticket #5).
import { decodeAudioFile, SAMPLE_RATE } from "./audio.ts";
import { APP_BASE, localModels, requestedThreads } from "./config.ts";
import { ensureIsolation } from "./isolation.ts";
import { loadModel, transcribeFile } from "./transcription.ts";
import type { Speech } from "./transcription.ts";

const REFERENCE_CLIP = `${APP_BASE}assets/reference/fr-courte.wav`;

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`élément #${id} absent de la page`);
  return found as T;
}

const status = element<HTMLParagraphElement>("status");
const failure = element<HTMLParagraphElement>("failure");
const measure = element<HTMLButtonElement>("measure");
const summary = element<HTMLTextAreaElement>("diag-summary");
const copy = element<HTMLButtonElement>("copy");

/** Les lignes du résumé, dans l'ordre d'affichage : libellé -> valeur. */
const facts = new Map<string, string>();

/** Libellé de l'échec dans le résumé : le ticket doit dire ce qui a échoué, pas seulement ce qui a été mesuré. */
const FAILURE = "Échec";

function writeSummary(): void {
  summary.value = [...facts].map(([name, text]) => `${name} : ${text}`).join("\n");
}

function show(id: string, label: string, value: string): void {
  element(id).textContent = value;
  facts.set(label, value);
  writeSummary();
}

const decimal = (value: number, digits = 2) => value.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const yesNo = (value: boolean) => (value ? "oui" : "non");

function showFailure(message: string): void {
  failure.textContent = message;
  failure.hidden = false;
  facts.set(FAILURE, message);
  writeSummary();
}

function showEnvironment(): void {
  show("diag-user-agent", "Agent utilisateur", navigator.userAgent);
  show("diag-cores", "Cœurs annoncés (hardwareConcurrency)", String(navigator.hardwareConcurrency ?? "inconnu"));
  show("diag-isolated", "crossOriginIsolated", yesNo(crossOriginIsolated));
  show("diag-service-worker", "Service worker actif", yesNo(!!navigator.serviceWorker?.controller));
  show("diag-standalone", "Lancée depuis l'écran d'accueil", yesNo(matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true));
  show("diag-wake-lock", "Screen Wake Lock disponible", yesNo("wakeLock" in navigator));
}

function showEngine(speech: Speech): void {
  const { info } = speech;
  show("diag-engine", "Moteur", info.device === "wasm" ? "WebAssembly (CPU)" : info.device);
  show("diag-threads", "Fils utilisés", String(info.threads));
  show("diag-threads-requested", "Fils demandés", String(requestedThreads()));
  show("diag-where", "Le modèle tourne dans", speech.where === "worker" ? "un worker" : "la page");
  show("diag-source", "Origine du modèle", `${info.source} (${localModels ? "miroir local" : "Hugging Face"})`);
  show("diag-load", "Obtention des fichiers du modèle", `${decimal(info.loadMs / 1000)} s`);
  show("diag-init", "Création des sessions", `${decimal(info.initMs / 1000)} s`);
}

async function run(speech: Speech): Promise<void> {
  measure.disabled = true;
  failure.hidden = true;
  facts.delete(FAILURE); // une nouvelle mesure efface l'échec précédent, à l'écran comme dans le résumé
  writeSummary();
  status.textContent = "Mesure en cours…";
  try {
    const clip = await fetch(REFERENCE_CLIP);
    if (!clip.ok) throw new Error(`extrait de référence introuvable (HTTP ${clip.status})`);
    const audio = await decodeAudioFile(await clip.arrayBuffer());
    const speechSeconds = audio.length / SAMPLE_RATE;
    const started = performance.now();
    const segments = await transcribeFile(speech, audio);
    const seconds = (performance.now() - started) / 1000;
    show("diag-clip", "Durée de l'extrait", `${decimal(speechSeconds)} s`);
    show("diag-time", "Temps de transcription", `${decimal(seconds)} s`);
    show("diag-ratio", "Rapport temps de transcription / durée de parole", decimal(seconds / speechSeconds));
    show("diag-text", "Texte transcrit", segments.map((segment) => segment.text).join(" "));
    status.textContent = "Mesure terminée";
  } catch (error) {
    status.textContent = "La mesure a échoué";
    showFailure(`Mesure impossible : ${(error as Error).message}`);
  }
  measure.disabled = false;
}

async function boot(): Promise<void> {
  if ((await ensureIsolation()) === "reloading") return;
  showEnvironment();
  status.textContent = "Chargement du modèle…";
  let speech: Speech;
  try {
    speech = await loadModel((got, total) => {
      status.textContent = `Chargement du modèle : ${Math.round(got / 1e6)} Mo sur ${Math.round(total / 1e6)} Mo`;
    });
  } catch (error) {
    status.textContent = "Le modèle n'a pas pu être chargé";
    showFailure(`Chargement impossible : ${(error as Error).message}`);
    return;
  }
  showEngine(speech);
  status.textContent = "Prêt pour la mesure";
  measure.disabled = false;
  measure.addEventListener("click", () => void run(speech));
}

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(summary.value);
    copy.textContent = "Résultats copiés";
  } catch {
    summary.select(); // presse-papiers refusé : le texte est sélectionné, prêt à être copié à la main
    copy.textContent = "Sélectionné : copier à la main";
  }
});

void boot();
