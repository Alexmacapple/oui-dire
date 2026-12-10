// La page de dictée : charge le modèle, écoute le micro, affiche le texte au fil de la parole.
import { ensureIsolation } from "./isolation.ts";
import { loadModel, transcribeStream } from "./transcription.ts";
import type { LiveSession, LiveUpdate, Speech } from "./transcription.ts";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`élément #${id} absent de la page`);
  return found as T;
}

const status = element<HTMLParagraphElement>("status");
const failure = element<HTMLParagraphElement>("failure");
const record = element<HTMLButtonElement>("record");
const finalText = element<HTMLSpanElement>("final-text");
const tentativeText = element<HTMLSpanElement>("tentative-text");

let speech: Speech | null = null;
let session: LiveSession | null = null;

function megabytes(bytes: number): string {
  return (bytes / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

function showFailure(message: string): void {
  failure.textContent = message;
  failure.hidden = false;
}

function showEngine(loaded: Speech): void {
  const { info } = loaded;
  element("engine-device").textContent = info.device === "wasm" ? "WebAssembly (CPU)" : info.device;
  element("engine-threads").textContent = String(info.threads);
  element("engine-isolated").textContent = info.isolated ? "oui" : "non";
  element("engine-source").textContent = info.source;
  element("engine").hidden = false;
}

function render(update: LiveUpdate): void {
  finalText.textContent = update.finals.map((segment) => segment.text).join(" ");
  tentativeText.textContent = update.tentative;
  if (update.error) showFailure(`La transcription a échoué : ${(update.error as Error).message}`);
}

async function start(loaded: Speech): Promise<void> {
  failure.hidden = true;
  finalText.textContent = "";
  tentativeText.textContent = "";
  const live = transcribeStream(loaded, { onUpdate: render });
  try {
    await live.start(); // dans le geste de l'utilisateur : iOS l'exige pour le micro
  } catch (error) {
    showFailure(`Le micro n'a pas pu démarrer : ${(error as Error).message}`);
    return;
  }
  session = live;
  record.textContent = "Arrêter";
  record.setAttribute("aria-pressed", "true");
  status.textContent = "Dictée en cours";
}

async function stop(live: LiveSession): Promise<void> {
  record.disabled = true;
  status.textContent = "Fin de la transcription…";
  await live.stop();
  session = null;
  record.disabled = false;
  record.textContent = "Démarrer la dictée";
  record.setAttribute("aria-pressed", "false");
  status.textContent = "Dictée terminée";
}

record.addEventListener("click", () => {
  if (session) void stop(session);
  else if (speech) void start(speech);
});

async function boot(): Promise<void> {
  // avant le modèle : si la page doit se recharger pour être isolée, autant ne rien avoir commencé
  if ((await ensureIsolation()) === "reloading") return;
  status.textContent = "Chargement du modèle…";
  try {
    speech = await loadModel((got, total) => {
      status.textContent = `Chargement du modèle : ${megabytes(got)} Mo sur ${megabytes(total)} Mo`;
    });
  } catch (error) {
    status.textContent = "Le modèle n'a pas pu être chargé";
    const reason = error as Error;
    showFailure(reason.name === "IntegrityError"
      ? `Un fichier du modèle a été refusé : il ne correspond pas au manifeste (${reason.message}).`
      : `Chargement impossible : ${reason.message}`);
    return;
  }
  showEngine(speech);
  status.textContent = "Prêt";
  record.disabled = false;
}

void boot();
