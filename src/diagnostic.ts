// La page de diagnostic : l'état du moteur sur cet appareil, et le temps de transcription de l'extrait de
// référence embarqué. Elle sert aux mesures sur l'iPhone de référence (ticket #5).
import { decodeAudioFile, SAMPLE_RATE } from "./audio.ts";
import { APP_BASE, localModels, requestedThreads } from "./config.ts";
import { element } from "./dom.ts";
import { ensureIsolation } from "./isolation.ts";
import { recordingInProgress } from "./recorder.ts";
import { listSessions } from "./store.ts";
import { duration } from "./format.ts";
import { sessionSeconds, type Piece } from "./sessions.ts";
import { messageOf, piecesTraceReport, traceOf } from "./trace.ts";
import { loadModel, transcribeFile } from "./transcription.ts";
import type { Speech } from "./transcription.ts";

const REFERENCE_CLIP = `${APP_BASE}assets/reference/fr-courte.wav`;

const status = element<HTMLParagraphElement>("status");
const failure = element<HTMLParagraphElement>("failure");
const measure = element<HTMLButtonElement>("measure");
const summary = element<HTMLTextAreaElement>("diag-summary");
const copy = element<HTMLButtonElement>("copy");
const traceText = element<HTMLTextAreaElement>("trace-report");
const copyTrace = element<HTMLButtonElement>("copy-trace");

/** Les lignes du résumé, dans l'ordre d'affichage : libellé -> valeur. */
const facts = new Map<string, string>();

/** Libellé de l'échec dans le résumé : le ticket doit dire ce qui a échoué, pas seulement ce qui a été mesuré. */
const FAILURE = "Échec";

/** Pour chaque champ copiable, de quoi remettre le libellé de son bouton : un « copié » ne vaut que pour ce contenu (#23). */
const copyLabels = new Map<HTMLTextAreaElement, () => void>();

/** Change le contenu d'un champ copiable et remet son bouton de copie à l'état initial. */
function fill(field: HTMLTextAreaElement, value: string): void {
  field.value = value;
  copyLabels.get(field)?.();
}

function writeSummary(): void {
  fill(summary, [...facts].map(([name, text]) => `${name} : ${text}`).join("\n"));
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

const measurement = {
  "diag-clip": "Durée de l'extrait",
  "diag-time": "Temps de transcription",
  "diag-ratio": "Rapport temps de transcription / durée de parole",
  "diag-text": "Texte transcrit",
};

async function run(speech: Speech): Promise<void> {
  measure.disabled = true;
  failure.hidden = true;
  for (const [id, label] of Object.entries(measurement)) {
    element(id).textContent = "";
    facts.delete(label);
  }
  facts.delete(FAILURE); // une nouvelle mesure efface l'échec précédent, à l'écran comme dans le résumé
  writeSummary();
  status.textContent = "Mesure en cours…";
  try {
    const clip = await fetch(REFERENCE_CLIP, { signal: AbortSignal.timeout(30_000) });
    if (!clip.ok) throw new Error(`extrait de référence introuvable (HTTP ${clip.status})`);
    const audio = await decodeAudioFile(await clip.arrayBuffer());
    const speechSeconds = audio.length / SAMPLE_RATE;
    const started = performance.now();
    const segments = await transcribeFile(speech, audio);
    const seconds = (performance.now() - started) / 1000;
    show("diag-clip", measurement["diag-clip"], `${decimal(speechSeconds)} s`);
    show("diag-time", measurement["diag-time"], `${decimal(seconds)} s`);
    show("diag-ratio", measurement["diag-ratio"], decimal(seconds / speechSeconds));
    show("diag-text", measurement["diag-text"], segments.map((segment) => segment.text).join(" "));
    status.textContent = "Mesure terminée";
  } catch (error) {
    status.textContent = "La mesure a échoué";
    showFailure(`Mesure impossible : ${(error as Error).message}`);
  }
  measure.disabled = false;
}

/** La dernière heure notée dans le journal d'un morceau (0 sans journal). */
const lastNoted = (piece: Piece): number => traceOf(piece).reduce((last, event) =>
  Number.isFinite(event?.t) && event.t <= 8.64e15 ? Math.max(last, event.t) : last, 0);

/** Issue #20 : le journal d'essai de la séance qui a le morceau enregistré le plus récemment (une séance reprise
 * compte à sa reprise, pas à sa création), morceau par morceau. Il ne dépend pas du moteur : il s'affiche même si le
 * modèle ne se charge pas, et la page ne l'attend pas : elle charge le moteur pendant la lecture du stockage. */
/** Au-delà, la lecture du stockage est dite lente, sans être abandonnée (#23). */
const TRACE_PATIENCE_MS = 10_000;

/** Le verrou global ne désigne aucune séance et peut aussi protéger une suppression. */
async function recordingElsewhere(): Promise<false | null> {
  if (!("locks" in navigator)) return null;
  return await recordingInProgress().catch(() => true) ? null : false;
}

async function showTrace(): Promise<void> {
  // le bouton ne copie qu'un journal lu : pas le texte d'attente
  copyTrace.disabled = true;
  fill(traceText, "Lecture du journal…");
  const slow = setTimeout(() => fill(traceText, "Lecture du journal… : le stockage de l'app ne répond pas encore. Fermez les autres onglets ou fenêtres de l'app ; la lecture continue."), TRACE_PATIENCE_MS);
  try {
    // lecture seule : une séance à migrer n'est pas réécrite depuis cette page
    const { sessions, unreadable, damaged } = await listSessions({ persist: false });
    const journals = sessions.map((session) => ({
      createdAt: session.createdAt,
      latest: session.pieces.reduce((last, piece) => Math.max(last, lastNoted(piece)), 0),
      seconds: sessionSeconds(session),
      // Le sélecteur n’a besoin ni des mots ni des noms de locuteurs.
      pieces: session.pieces.map(({ startedAt, state, backup, backupState, segments, trace }) => ({
        startedAt, state, backup, backupState, segments: segments.map(({ end }) => ({ end })), trace,
      })),
    })).filter((journal) => journal.latest > 0).sort((a, b) => b.latest - a.latest);
    if (!journals.length && (damaged || unreadable || sessions.some((session) =>
      session.pieces.some(({ trace }) => trace != null && (!Array.isArray(trace) || trace.length > 0))))) {
      fill(traceText, "Journal illisible : certaines séances sont abîmées ou proviennent d’une version plus récente.");
      return;
    }
    if (!journals.length) {
      fill(traceText, "Aucun enregistrement avec journal d'essai sur cet appareil. Enregistrez avec cette version de l'app, puis revenez ici.");
      return;
    }
    const selector = element<HTMLSelectElement>("trace-session");
    const details = element<HTMLInputElement>("trace-details");
    const recording = await recordingElsewhere();
    const date = (timestamp: number) => new Date(timestamp).toLocaleString("fr-FR");
    journals.forEach(({ latest, seconds }, index) => {
      selector.add(new Option(`${index + 1}. ${date(latest)} · ${duration(seconds)}`, String(index)));
    });
    function render(): void {
      const journal = journals[selector.selectedIndex];
      const header = details.checked
        ? `Journal d’essai Ouï-dire, séance créée le ${date(journal.createdAt)}, dernier enregistrement le ${date(journal.latest)}, ${navigator.userAgent}`
        : "Journal d’essai Ouï-dire, temps relatifs au début de chaque morceau";
      const lines = piecesTraceReport(journal.pieces, { recordingElsewhere: recording, compact: !details.checked });
      fill(traceText, [header, ...lines].join("\n"));
    }
    function selectSession(): void {
      details.checked = false;
      render();
    }
    selector.addEventListener("change", selectSession);
    details.addEventListener("change", render);
    selector.selectedIndex = 0;
    selectSession();
    element("trace-options").hidden = false;
  } catch (error) {
    fill(traceText, `Journal illisible : ${messageOf(error)}`);
  } finally {
    clearTimeout(slow);
    copyTrace.disabled = false;
  }
}

async function boot(): Promise<void> {
  if ((await ensureIsolation()) === "reloading") return;
  void showTrace(); // sans l'attendre : ses erreurs s'affichent dans le champ du journal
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

/** Copie le texte du champ ; presse-papiers refusé : le texte est sélectionné, prêt à être copié à la main. */
function copyField(button: HTMLButtonElement, field: HTMLTextAreaElement, done: string): void {
  const label = button.textContent;
  const feedback = element(`${button.id}-feedback`);
  copyLabels.set(field, () => {
    button.textContent = label;
    feedback.textContent = "";
  });
  button.addEventListener("click", async () => {
    const copied = field.value;
    try {
      await navigator.clipboard.writeText(copied);
      // le champ a changé pendant la copie : « copié » ne vaudrait que pour l'ancien contenu
      if (field.value === copied) button.textContent = feedback.textContent = done;
    } catch {
      if (field.value !== copied) return;
      field.select();
      button.textContent = feedback.textContent = "Sélectionné : copier à la main";
    }
  });
}

copyField(copy, summary, "Résultats copiés");
copyField(copyTrace, traceText, "Journal copié");

void boot();
