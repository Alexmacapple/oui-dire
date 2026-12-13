// L'app : l'accueil et sa liste de séances, l'écran d'enregistrement, l'écran d'une séance, les réglages.
// Une seule page ; l'écran affiché suit l'ancre de l'adresse (#seance/<id>, #reglages), sauf pendant un
// enregistrement, où l'écran d'enregistrement s'impose.
import { SAMPLE_RATE, UnsupportedAudioError } from "./audio.ts";
import { catchUp, markInterrupted } from "./catchup.ts";
import type { CatchUpProgress } from "./catchup.ts";
import { clock, dateParts, duration, fullDate, hour, space, spokenDuration } from "./format.ts";
import { onHold } from "./hold.ts";
import { IMPORT_AUDIO_DELETED, importFile } from "./import.ts";
import type { ImportStep } from "./import.ts";
import { APP_BASE, devHost, speakersEnabled } from "./config.ts";
import { detectPlatform, installGuide, installGuideEnabled, readyStatus, startScreen, tabUsed } from "./install.ts";
import { ensureIsolation } from "./isolation.ts";
import { chooseLanguage, chosenLanguage, LANGUAGES, languageName } from "./languages.ts";
import { BusyError, MicrophoneError, Recording, recordingInProgress, ScreenHold, StaleSessionError, stopOutcome } from "./recorder.ts";
import type { RecordingView, StopProgress } from "./recorder.ts";
import { audioBytes, backlogSeconds, hasAudio, resumeOffer, resumeRefusal, sessionBlocks, sessionBytes, sessionExcerpt, sessionSeconds, sessionSpeakers, sessionState, speakerName, speakerSamples, speakerSampleText, speakersControls } from "./sessions.ts";
import type { Session } from "./sessions.ts";
import { afterStop, copyText, plainText, shareText, shareTitle } from "./share.ts";
import { hideSpeakers, identifySpeakers, renameSpeaker, showSpeakers } from "./speakers.ts";
import type { SpeakersStep } from "./speakers.ts";
import { deleteAudio, deleteSession, getSession, listSessions, readBackup, readPieceAudio, wavFile } from "./store.ts";
import { reviewRanges } from "./review.ts";
import { loadModel, modelStatus } from "./transcription.ts";
import type { Speech } from "./transcription.ts";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`élément #${id} absent de la page`);
  return found as T;
}

type Route = { view: "home" } | { view: "session"; id: string } | { view: "settings" } | { view: "about" };
type ViewName = Route["view"] | "recording" | "first" | "install";

const VIEWS: Record<ViewName, HTMLElement> = {
  install: element("view-install"),
  first: element("view-first"),
  about: element("view-about"),
  home: element("view-home"),
  recording: element("view-recording"),
  session: element("view-session"),
  settings: element("view-settings"),
};

const status = element<HTMLParagraphElement>("status");
const failure = element<HTMLDivElement>("failure");
const announcer = element<HTMLParagraphElement>("announcer");
const record = element<HTMLButtonElement>("record");
const stop = element<HTMLButtonElement>("stop");
const stopAsk = element<HTMLButtonElement>("stop-ask");
const stopConfirm = element<HTMLDivElement>("stop-confirm");
const dockHint = element<HTMLParagraphElement>("dock-hint");
const audio = element<HTMLAudioElement>("player-audio");
const trackChoice = element<HTMLSelectElement>("audio-track");
const transcribeCopy = element<HTMLButtonElement>("backup-transcribe");
const position = element<HTMLInputElement>("player-position");
const wakeWarning = element<HTMLParagraphElement>("wake-warning");
// Pas de rôle alert (voir app/index.html) : si le navigateur refuse le Wake Lock, l'alerte reste affichée tout
// l'enregistrement, et #failure doit rester la seule alerte de la page. Le message est annoncé une fois, par l'annonceur poli.
const WAKE_WARNING = "L'écran n'est pas maintenu allumé\u00a0: s'il s'éteint, l'enregistrement s'arrête. Touchez l'écran de temps en temps, ou réglez Luminosité et affichage, Verrouillage automatique sur Jamais.";
wakeWarning.textContent = WAKE_WARNING;
const MICROPHONE_MUTED = "Le micro ne capte plus rien (appel, Siri ?) : l'enregistrement continue et reprendra le son dès qu'il revient.";
const mutedWarning = element<HTMLParagraphElement>("mic-muted-warning");
mutedWarning.textContent = MICROPHONE_MUTED;

const HINT_LOADING = "Disponible dès que le modèle est chargé.";
const HINT_DOWNLOADING = "Disponible dès la fin du téléchargement.";
const HINT_NO_MODEL = "Indisponible : le modèle n'est pas sur ce téléphone. Les séances restent lisibles.";
const HINT_MODEL_FAILED = "Indisponible : le modèle n'a pas pu être chargé. Les séances restent lisibles.";
/** posé une fois le modèle chargé : s'il manque ensuite, c'est que le navigateur l'a effacé */
const MODEL_READY_KEY = "oui-dire:modele-pret";
const HINT_READY = "Rien ne quitte ce téléphone.";
const HINT_RECORDING = "Un appui bref ne fait rien : maintenir une seconde.";
/** En dessous, un retard de transcription est le fonctionnement normal : on ne l'affiche pas. */
const LAG_SHOWN_FROM_SECONDS = 5;

let speech: Speech | null = null;
let recording: Recording | null = null;
let starting = false;
/** le modèle n'est pas sur l'appareil : l'écran de premier lancement s'impose jusqu'à la fin du téléchargement */
let firstLaunch = false;
/** onglet de téléphone neuf : l'écran d'installation s'impose, sans téléchargement, jusqu'à « Utiliser dans le
 * navigateur » (issue #17) */
let installFirst = false;
/** sur ordinateur : la ligne « pensée pour le téléphone », à l'accueil et au premier lancement */
let desktopNote = false;
/** onglet de téléphone déjà utilisé : le bandeau d'installation et de partage, aux mêmes endroits */
let installBanner = false;
const retry = element<HTMLButtonElement>("retry");
/** le modèle manque et n'a pas pu être téléchargé, mais des séances existent : elles restent lisibles, l'enregistrement
 * reste indisponible, et ce message d'échec reste affiché, avec « Réessayer », sur tous les écrans */
let modelFailure: string | null = null;
/** l'indice du quai qui va avec modelFailure */
let modelFailureHint = HINT_NO_MODEL;
/** l'échec de la fin d'une séance, à montrer sur l'écran de la séance : la navigation qui y mène efface l'alerte */
let stopFailure: string | null = null;
let stopping = false;
let shown: ViewName = "home";
let audioUrl: string | null = null;
/** la séance affichée par l'écran de séance : la reprise part d'elle, sans attendre le stockage, dans le geste */
let shownSession: Session | null = null;
/** la séance coupée depuis peu dont l'accueil propose la reprise (#28), et si cette reprise est déjà possible */
let offeredSession: Session | null = null;
let offerReady = false;
/** la séance qui vient d'être arrêtée dans cet onglet : son écran propose la copie ou rappelle le partage */
let justStopped: string | null = null;
/** les séances dont l'arriéré est en cours de transcription dans cet onglet, avec leur dernière progression */
const catchingUp = new Map<string, CatchUpProgress>();
/** les séances dont un autre onglet transcrit déjà l'arriéré : on ne s'en mêle pas */
const caughtUpElsewhere = new Set<string>();
/** les séances dont le rattrapage a échoué dans cet onglet, avec la cause : il n'est relancé que par l'utilisateur */
const catchUpFailed = new Map<string, string>();

function megabytes(bytes: number): string {
  return (bytes / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 0 });
}

/** le contenu de l'alerte affichée, pour ne pas la réécrire (et la faire réannoncer) quand il ne change pas */
let failureShown = "";

/** Affiche l'alerte générale : une phrase, suivie s'il y a lieu des étapes numérotées pour s'en sortir. */
function showFailure(message: string, steps: string[] = []): void {
  const key = JSON.stringify([message, steps]);
  if (!failure.hidden && key === failureShown) return; // l'enregistrement la redemande à chaque rafraîchissement
  failureShown = key;
  const list = document.createElement("ol");
  list.append(...steps.map((step) => {
    const item = document.createElement("li");
    item.textContent = step;
    return item;
  }));
  failure.replaceChildren(message, ...(steps.length > 0 ? [list] : []));
  if (modelFailure) failure.append(retry); // sans modèle, le moyen de le retélécharger reste sous la main
  failure.hidden = false;
}

function announce(message: string): void {
  announcer.textContent = message;
}

function icon(paths: string): SVGSVGElement {
  const holder = document.createElement("template");
  holder.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`; // tracés écrits ici, jamais des données
  return holder.content.firstElementChild as SVGSVGElement;
}

function span(className: string, text: string): HTMLSpanElement {
  const node = document.createElement("span");
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

/** Une modification de la séance par l'utilisateur : en cas d'échec du stockage, l'alerte le dit et rien ne change. */
async function savedOrNull(change: Promise<Session | null>): Promise<Session | null> {
  try {
    return await change;
  } catch (error) {
    showFailure(`La modification n'a pas pu être enregistrée : ${(error as Error).message}`);
    return null;
  }
}

function parseRoute(): Route {
  let hash: string;
  try {
    hash = decodeURIComponent(location.hash.slice(1));
  } catch {
    return { view: "home" }; // ancre abîmée (favori tronqué, « % » seul) : l'accueil plutôt qu'un démarrage bloqué
  }
  if (hash === "reglages") return { view: "settings" };
  if (hash === "a-propos") return { view: "about" };
  if (hash.startsWith("seance/")) return { view: "session", id: hash.slice("seance/".length) };
  return { view: "home" };
}

function navigate(hash: string): void {
  if (location.hash === hash || (hash === "#" && location.hash === "")) void renderRoute(true);
  else location.hash = hash;
}

/** Montre un écran et lui seul ; l'en-tête, le bandeau d'enregistrement et le quai suivent. */
function show(view: ViewName, title: string, focus: boolean): void {
  const changed = view !== shown;
  shown = view;
  for (const [name, section] of Object.entries(VIEWS)) section.hidden = name !== view;
  const live = view === "recording" && !stopping;
  element("recording-band").hidden = !live;
  element("app-header").hidden = live;
  element("nav-back").hidden = view === "home" || view === "recording" || view === "first" || view === "install";
  element("nav-settings").hidden = view !== "home";
  element("header-state").hidden = view !== "first" && view !== "install";
  element("desktop-note").hidden = !(desktopNote && (view === "home" || view === "first"));
  element("install-banner").hidden = !(installBanner && (view === "home" || view === "first"));
  element("dock").hidden = !(view === "home" || view === "first" || live);
  record.hidden = !(view === "home" || view === "first");
  stop.hidden = !live;
  stopAsk.hidden = !live;
  if (!live) {
    stopConfirm.hidden = true;
    stopAsk.setAttribute("aria-expanded", "false");
  }
  dockHint.textContent = live ? HINT_RECORDING : speech ? HINT_READY : modelFailure ? modelFailureHint : view === "first" ? HINT_DOWNLOADING : HINT_LOADING;
  document.title = `${title} - Ouï-dire`;
  if (view !== "session") releaseAudio();
  if (changed && focus) {
    window.scrollTo(0, 0);
    VIEWS[view].querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }
}

// --- Accueil ---

function sessionItem(session: Session): HTMLLIElement {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = `#seance/${encodeURIComponent(session.id)}`;
  const date = dateParts(session.createdAt);
  const block = span("session-date", "");
  block.append(span("session-date__day figures", date.day), span("session-date__month", date.shortMonth));
  const meta = span("session-meta", "");
  meta.append(span("", hour(session.createdAt)), span("figures", duration(sessionSeconds(session))), span("session-space", space(sessionBytes(session))));
  const state = sessionState(session);
  if (state !== "done") {
    const label = span("state state--interrupted", "");
    label.append(icon('<path d="M12 4 3 20h18L12 4zM12 10v5M12 17.5v.5"/>'), state === "interrupted" ? "Interrompue" : "En cours");
    meta.append(label);
  }
  const body = document.createElement("span");
  const empty = session.pieces.some((piece) => piece.backup) ? "Copie de secours à écouter." : "Aucune parole transcrite.";
  const excerpt = span("session-excerpt", sessionExcerpt(session) || (backlogSeconds(session) > 0 ? "Transcription à faire ou en cours." : empty));
  excerpt.lang = session.language;
  body.append(meta, excerpt);
  link.append(block, body);
  item.append(link);
  return item;
}

async function renderHome(focus: boolean): Promise<void> {
  const today = dateParts(Date.now());
  element("today-weekday").textContent = today.weekday;
  element("today-day").textContent = today.day;
  element("today-month").textContent = today.month;
  show("home", "Séances", focus);
  const { sessions, unreadable, damaged } = await listSessions();
  await markInterrupted(sessions);
  element("sessions-title").textContent = sessions.length === 0 ? "Aucune séance" : sessions.length === 1 ? "1 séance" : `${sessions.length} séances`;
  element("sessions").replaceChildren(...sessions.map(sessionItem));
  element("sessions-empty").hidden = sessions.length > 0;
  renderResumeOffer(sessions);
  const occupied = element("sessions-space");
  occupied.hidden = sessions.length === 0;
  occupied.textContent = `Espace occupé : ${space(sessions.reduce((total, session) => total + sessionBytes(session), 0))}`;
  element("storage-notice").hidden = await storagePersisted();
  const warning = element("sessions-unreadable");
  const newer = unreadable === 0 ? "" : unreadable === 1
    ? "1 séance a été enregistrée par une version plus récente de l'app et n'est pas affichée. Elle est conservée."
    : `${unreadable} séances ont été enregistrées par une version plus récente de l'app et ne sont pas affichées. Elles sont conservées.`;
  // une fiche abîmée n'est pas « d'une version plus récente » : phrase distincte, dans le même avis
  const broken = damaged === 0 ? "" : damaged === 1
    ? "1 séance est abîmée et ne peut pas être lue : elle n'est pas affichée. Elle est conservée."
    : `${damaged} séances sont abîmées et ne peuvent pas être lues : elles ne sont pas affichées. Elles sont conservées.`;
  warning.hidden = unreadable === 0 && damaged === 0;
  warning.textContent = [newer, broken].filter(Boolean).join(" ");
}

/**
 * #28 : une coupure récente (app relancée par le système, économiseur d'énergie d'Android) se reprend dès l'accueil,
 * en un geste, aux mêmes conditions que « Reprendre » dans la séance : moteur prêt, audio entièrement transcrit. Le
 * bloc paraît dès le premier rendu, bouton grisé, pour que rien ne bouge sous le doigt quand la reprise devient
 * possible ; ce moment est annoncé. Rendu sur place, sans reconstruire la liste ni déplacer le focus.
 */
function renderResumeOffer(sessions: Session[]): void {
  const offer = resumeOffer(sessions, Date.now());
  const ready = Boolean(offer?.ready && speech && offer.session.id !== identifying);
  offeredSession = offer?.session ?? null;
  element("resume-offer").hidden = !offer || offer.session.id === identifying;
  element<HTMLButtonElement>("resume-offer-button").disabled = !ready;
  if (offer) {
    const cutAt = `La séance de ${hour(offer.session.createdAt)} a été coupée à ${hour(offer.session.pieces.at(-1)!.endedAt)}. Ce qui a été enregistré est conservé.`;
    element("resume-offer-text").textContent = ready ? cutAt : `${cutAt} La reprise sera proposée dès que l'app sera prête et la fin de l'audio transcrite.`;
  }
  if (ready && !offerReady && shown === "home") announce("La reprise de l'enregistrement est possible depuis l'accueil.");
  offerReady = ready;
}

/** Le bloc de reprise seul, relu dans le stockage : le moteur vient d'être prêt, la liste n'a pas changé. */
async function refreshResumeOffer(): Promise<void> {
  try {
    renderResumeOffer((await listSessions()).sessions);
  } catch {
    // le stockage illisible a déjà été signalé par le rendu de l'accueil ; le bloc garde son état
  }
}

/** Le navigateur a-t-il garanti de ne pas effacer les données de l'app de lui-même ? Demandé une fois par ouverture. */
let persistence: Promise<boolean> | null = null;
function storagePersisted(): Promise<boolean> {
  persistence ??= (async () => {
    try {
      return (await navigator.storage.persisted()) || (await navigator.storage.persist());
    } catch {
      return false; // pas de gestion du stockage dans ce navigateur : rien n'est garanti
    }
  })();
  return persistence;
}

// --- Import d'un fichier ---

const importButton = element<HTMLButtonElement>("import");
const importInput = element<HTMLInputElement>("import-file");
const IMPORT_STEPS: Record<ImportStep, string> = {
  reading: "Lecture du fichier…",
  decoding: "Extraction du son…",
  saving: "Enregistrement du son sur ce téléphone…",
};
let importing = false;

async function importChosenFile(file: File, sourceLanguage?: string): Promise<void> {
  if (importing || recording || !speech) return;
  importing = true;
  importButton.disabled = true;
  failure.hidden = true;
  const state = element(sourceLanguage ? "backup-progress" : "import-status");
  try {
    const session = await importFile(file, sourceLanguage ?? chosenLanguage(), (step) => {
      state.textContent = `${file.name} : ${IMPORT_STEPS[step].toLowerCase()}`;
    });
    state.textContent = "";
    announce("Fichier importé. Transcription en cours.");
    navigate(`#seance/${encodeURIComponent(session.id)}`);
  } catch (error) {
    state.textContent = "";
    showFailure(error instanceof UnsupportedAudioError
      ? `« ${file.name} » n'a pas pu être lu : ce navigateur ne sait pas en extraire le son (${error.message}). Les formats habituels du téléphone fonctionnent : m4a, mp3, wav, mp4, mov.`
      : `L'import de « ${file.name} » a échoué : ${(error as Error).message}`);
    // audio supprimé pendant l'import (#26) : la séance existe encore, sans audio ni texte ; elle n'est pas ouverte
    // (rien à transcrire), l'accueil reste affiché avec l'alerte et sa liste est relue pour qu'on la voie et la supprime
    if ((error as Error | null)?.message === IMPORT_AUDIO_DELETED && shown === "home") void renderHome(false).catch(() => {});
  } finally {
    importing = false;
    importButton.disabled = false;
  }
}

importButton.addEventListener("click", () => importInput.click());
importInput.addEventListener("change", () => {
  const [file] = importInput.files ?? [];
  importInput.value = ""; // le même fichier peut être choisi deux fois de suite
  if (file) void importChosenFile(file);
});

// --- Séance ---

function releaseAudio(): void {
  audio.pause();
  if (audioUrl) {
    URL.revokeObjectURL(audioUrl);
    audioUrl = null;
    audio.removeAttribute("src");
    audio.load();
  }
}

/** Écrit le texte de la séance à l'écran. Rend vrai s'il y a du texte. */
function renderSessionText(session: Session): boolean {
  const paragraphs = sessionBlocks(session, speakersEnabled).map((block) => {
    const paragraph = document.createElement("p");
    if (block.kind === "break") {
      paragraph.className = "break";
      paragraph.textContent = `Coupure de ${hour(block.from)} à ${hour(block.to)}`;
    } else if (block.speaker === undefined) {
      paragraph.textContent = block.text;
      paragraph.lang = session.language;
    } else {
      const name = document.createElement("strong");
      name.className = "speaker";
      name.textContent = speakerName(session, block.speaker);
      const said = document.createElement("span");
      said.textContent = block.text;
      said.lang = session.language;
      paragraph.append(name, "\u00a0: ", said);
    }
    return paragraph;
  });
  element("session-text").replaceChildren(...paragraphs);
  const hasText = paragraphs.some((paragraph) => paragraph.className !== "break");
  element("session-text-empty").hidden = hasText || backlogSeconds(session) > 0;
  element<HTMLButtonElement>("share").hidden = !hasText;
  element<HTMLButtonElement>("copy").hidden = !hasText;
  return hasText;
}

// --- Locuteurs (derrière le drapeau : sans lui, la section reste masquée et rien d'autre n'en parle) ---

/** l'id de la séance dont les voix sont en cours d'identification dans cet onglet, et sa dernière étape */
let identifying: string | null = null;
let identifyingStep: SpeakersStep | null = null;

// la mention de WeSpeaker, page À propos, ne décrit la fonction que drapeau allumé
if (speakersEnabled) {
  element("credit-wespeaker").append(" Un modèle qui distingue les voix, pour l'identification des locuteurs, encore à l'essai ; il n'est téléchargé qu'à sa première utilisation.");
}

function renderSpeakersStep(): void {
  const step = identifyingStep;
  const bar = element<HTMLProgressElement>("speakers-progress");
  const label = element("speakers-progress-label");
  if (!step) {
    label.textContent = "Préparation";
    bar.max = 1;
    bar.value = 0;
  } else if (step.kind === "model") {
    label.textContent = `Modèle de voix : ${megabytes(step.got)} Mo sur ${megabytes(step.total)} Mo`;
    bar.max = Math.max(1, step.total);
    bar.value = step.got;
  } else {
    label.textContent = `Écoute des voix : ${step.done} énoncés sur ${step.total}`;
    bar.max = Math.max(1, step.total);
    bar.value = step.done;
  }
}

/** Le bouton qui avait le focus a disparu : le focus va au bouton qui l'a remplacé, sinon au message d'état. */
function refocusSpeakers(): void {
  const next = [element<HTMLButtonElement>("speakers-on"), element<HTMLButtonElement>("speakers-off")].find((button) => !button.hidden && !button.disabled);
  (next ?? element("speakers-status")).focus();
}

function renderSpeakers(session: Session): void {
  // pas de reprise pendant que les voix de cette séance sont écoutées : l'enregistreur réécrirait la fiche sans elles
  element<HTMLButtonElement>("resume").disabled = identifying === session.id;
  const section = element("speakers");
  section.hidden = !speakersEnabled;
  if (!speakersEnabled) return;
  const controls = speakersControls(session, speech !== null, identifying);
  element("speakers-hint").textContent = controls.hint;
  const on = element<HTMLButtonElement>("speakers-on");
  on.hidden = controls.identify === "hidden";
  on.disabled = controls.identify !== "enabled";
  element("speakers-off").hidden = !controls.names;
  element("speakers-show").hidden = !controls.show;
  element("speakers-work").hidden = !controls.working;
  if (controls.working) renderSpeakersStep();
  // sous chaque nom à donner, ce que dit cette voix : de quoi la reconnaître sans relire tout le texte
  const samples = new Map(speakerSamples(session).map((sample) => [sample.speaker, speakerSampleText(sample)]));
  const names = controls.names
    ? sessionSpeakers(session).map((speaker) => {
        const label = document.createElement("label");
        label.htmlFor = `speaker-name-${speaker}`;
        label.textContent = `Nom du locuteur ${speaker}`;
        const input = document.createElement("input");
        input.type = "text";
        input.id = `speaker-name-${speaker}`;
        input.maxLength = 40;
        input.autocomplete = "off";
        input.value = session.speakerNames[speaker] ?? "";
        input.placeholder = `Locuteur ${speaker}`;
        input.addEventListener("change", async () => {
          const renamed = await savedOrNull(renameSpeaker(session.id, speaker, input.value));
          if (!renamed || shownSession?.id !== renamed.id) return;
          shownSession = renamed;
          renderSessionText(renamed);
          element("speakers-status").textContent = `Le locuteur ${speaker} s'appelle maintenant « ${speakerName(renamed, speaker)} ».`;
        });
        const sample = document.createElement("p");
        sample.className = "speaker-sample";
        sample.id = `speaker-sample-${speaker}`;
        sample.lang = session.language;
        sample.textContent = samples.get(speaker) ?? "";
        input.setAttribute("aria-describedby", sample.id);
        return [label, input, sample];
      })
    : [];
  element("speakers-names").replaceChildren(...names.flat());
}

element("speakers-on").addEventListener("click", async () => {
  const session = shownSession;
  if (!session || !speech) return;
  const status = element("speakers-status");
  if (identifying) {
    // une seule identification à la fois : deux modèles de voix en mémoire ne tiendraient pas sur un téléphone
    if (identifying !== session.id) status.textContent = "Les voix d'une autre séance sont en cours d'identification. Réessayez quand elle sera finie.";
    return;
  }
  const on = element<HTMLButtonElement>("speakers-on");
  const hadFocus = document.activeElement === on;
  identifying = session.id;
  identifyingStep = null;
  renderSpeakers(session);
  status.textContent = "";
  const displayed = () => shownSession?.id === session.id;
  try {
    const labelled = await identifySpeakers(session.id, speech, (step) => {
      identifyingStep = step;
      if (displayed()) renderSpeakersStep();
    });
    identifying = null;
    if (labelled && displayed()) {
      shownSession = labelled;
      renderSessionText(labelled);
      renderSpeakers(labelled);
      const count = sessionSpeakers(labelled).length;
      status.textContent = count > 1 ? `${count} voix distinguées.` : "Une seule voix distinguée.";
      // le bouton touché a disparu ou s'est désactivé pendant le calcul : le focus ne doit pas se perdre
      if (hadFocus && (document.activeElement === on || document.activeElement === document.body)) refocusSpeakers();
      await renderManage(labelled);
    } else if (shownSession) {
      renderSpeakers(shownSession); // une autre séance est affichée : elle se redessine sans la barre de celle-ci
    }
  } catch (error) {
    identifying = null;
    if (shownSession) renderSpeakers(shownSession);
    if (hadFocus && displayed() && document.activeElement === document.body) refocusSpeakers();
    showFailure(`Les voix n'ont pas pu être distinguées : ${(error as Error).message ?? error}`);
  } finally {
    identifyingStep = null;
  }
});

element("speakers-off").addEventListener("click", async () => {
  if (!shownSession) return;
  const off = element("speakers-off");
  const hadFocus = document.activeElement === off;
  const plain = await savedOrNull(hideSpeakers(shownSession.id));
  if (!plain) return;
  shownSession = plain;
  renderSessionText(plain);
  renderSpeakers(plain);
  element("speakers-status").textContent = "Les locuteurs ne sont plus affichés.";
  if (hadFocus) refocusSpeakers();
});

element("speakers-show").addEventListener("click", async () => {
  if (!shownSession) return;
  const show = element("speakers-show");
  const hadFocus = document.activeElement === show;
  const labelled = await savedOrNull(showSpeakers(shownSession.id));
  if (!labelled) return;
  shownSession = labelled;
  renderSessionText(labelled);
  renderSpeakers(labelled);
  element("speakers-status").textContent = "Les locuteurs sont de nouveau affichés.";
  if (hadFocus) refocusSpeakers();
});

async function renderSession(id: string, focus: boolean): Promise<void> {
  const session = await getSession(id);
  if (!session) {
    // gardé pour le rendu de l'accueil : le changement d'ancre efface l'alerte affichée
    stopFailure = "Cette séance n'existe pas, ou plus, sur ce téléphone.";
    navigate("#");
    return;
  }
  await markInterrupted([session]);
  const sameSession = shownSession?.id === session.id;
  shownSession = session;
  const date = dateParts(session.createdAt);
  element("session-weekday").textContent = date.weekday;
  element("session-day").textContent = date.day;
  element("session-month").textContent = date.month;
  element("session-start").textContent = hour(session.createdAt);
  const seconds = sessionSeconds(session);
  element("session-duration").textContent = duration(seconds);
  element("session-language").textContent = languageName(session.language);
  element("session-source-label").hidden = element("session-source").hidden = !session.importedFrom;
  element("session-source").textContent = session.importedFrom ?? "";

  const state = sessionState(session);
  const last = session.pieces.at(-1);
  element("session-notice").hidden = state === "done" || !last;
  if (state === "interrupted" && last) {
    element("session-notice-text").textContent = `Séance interrompue à ${hour(last.endedAt)}. Tout ce qui a été enregistré jusque-là est conservé.`;
  } else if (state === "recording") {
    element("session-notice-text").textContent = "Cette séance est en cours d'enregistrement dans un autre onglet ou une autre fenêtre de l'app.";
  }
  // De l'audio sauvegardé pas encore transcrit (séance interrompue, fichier importé) : le transcrire d'abord.
  // Une séance interrompue ne propose de reprendre qu'ensuite ; une séance terminée ne se prolonge pas.
  const late = state !== "recording" && backlogSeconds(session) > 0;
  // L'autre onglet qui transcrivait a pu finir ou être fermé : chaque ouverture de l'écran par l'utilisateur
  // retente. Pas les rendus qui suivent un rattrapage (focus faux), sinon un verrou encore tenu ferait boucler.
  if (focus) caughtUpElsewhere.delete(session.id);
  if (late && speech && !catchUpFailed.has(session.id)) void runCatchUp(session);
  renderSessionCatchUp(session);
  element("resume").hidden = !(state === "interrupted" && !late && speech !== null);

  const hasText = renderSessionText(session);
  element("session-feedback").textContent = "";
  // juste après l'arrêt : la copie proposée pour une dictée courte, le rappel du partage pour une réunion
  let proposal = null;
  const atRisk = renderReview(session);
  const risk = atRisk.size > 0;
  if (justStopped === session.id && !risk) {
    proposal = afterStop(seconds, hasText, await storagePersisted());
  }
  element("after-stop").hidden = !proposal;
  element("after-stop-text").textContent = proposal?.message ?? "";

  element("session-risk").hidden = !risk || state === "recording";
  element("speakers-status").textContent = "";
  renderSpeakers(session);
  await renderManage(session, !focus && sameSession);
  const backups = state !== "recording" && session.pieces.some((piece) => piece.backup && !piece.audioDeleted);
  element("session-audio").hidden = !hasAudio(session) && !backups;
  element("backup-section").hidden = !backups;
  element("duration-label").textContent = backups ? "Durée du direct" : "Durée";
  trackChoice.replaceChildren();
  if (hasAudio(session)) trackChoice.add(new Option("Audio du direct", ""));
  if (backups) session.pieces.forEach((piece, i) => {
    if (!piece.backup || piece.audioDeleted) return;
    const suffix = session.pieces.length > 1 ? ` du morceau ${i + 1}` : "";
    trackChoice.add(new Option("Copie de secours" + suffix, piece.id));
    if (atRisk.has(piece.id)) trackChoice.value = piece.id;
  });
  selectTrack(session);
  show("session", `Séance du ${fullDate(session.createdAt)}`, focus);
  if (proposal) element(proposal.action).focus(); // l'action proposée est sous le doigt et sous le focus
}

/** Le direct enchaîne les morceaux conservés. Une copie, elle, commence au début de son seul morceau. */
function renderReview(session: Session): Set<string> {
  const list = element("review-list");
  list.replaceChildren();
  const ids = new Set<string>();
  let directOffset = 0;
  let playable = false;
  session.pieces.forEach((piece, index) => {
    const direct = !piece.audioDeleted && piece.slices > 0;
    for (const range of reviewRanges(piece)) {
      ids.add(piece.id);
      const item = document.createElement("li");
      const prefix = session.pieces.length > 1 ? `Morceau ${index + 1} · ` : "";
      const time = range.to === null ? `À partir de ${duration(range.from)}` : `${duration(range.from)} – ${duration(Math.ceil(range.to))}`;
      const reason = { mute: "Micro muet", silence: "Silence prolongé", gap: "Direct interrompu", away: "Passage en arrière-plan" }[range.reason];
      item.append(span("review-time figures", prefix + time), span("review-reason", reason));
      const listen = (label: string, track: string, seconds: number) => {
        playable = true;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button--quiet";
        button.textContent = label;
        button.setAttribute("aria-label", label + " · " + prefix + time);
        button.addEventListener("click", () => {
          if (loadingAudio || trackChoice.disabled || shownSession?.id !== session.id) return;
          if (trackChoice.value !== track) {
            trackChoice.value = track;
            selectTrack(session);
          }
          void playAudio(Math.max(0, seconds - 2));
          element("player-toggle").focus();
        });
        item.append(button);
      };
      if (direct) listen("Écouter le direct", "", directOffset + Math.min(range.direct, piece.savedSeconds));
      if (piece.backup && !piece.audioDeleted) listen("Écouter la copie", piece.id, range.from);
      list.append(item);
    }
    if (direct) directOffset += piece.savedSeconds;
  });
  element("review-hint").textContent = playable
    ? "Repères approximatifs depuis le début de la prise. La lecture commence un peu avant le passage."
    : "L’audio de ces passages n’est plus disponible. Vérifiez le texte avant de le partager.";
  return ids;
}

function selectTrack(session: Session): void {
  releaseAudio();
  audio.dataset.session = session.id;
  const copy = Boolean(trackChoice.value);
  const seconds = copy ? 0 : sessionSeconds(session);
  position.max = String(Math.floor(seconds));
  position.value = "0";
  position.disabled = copy;
  element("player-total").textContent = copy ? "—" : duration(seconds);
  element("backup-actions").hidden = !copy;
  transcribeCopy.disabled = !speech || importing;
  renderPlayer();
}

trackChoice.addEventListener("change", () => { if (shownSession) selectTrack(shownSession); });
transcribeCopy.addEventListener("click", async () => {
  const session = shownSession;
  const piece = session?.pieces.find((candidate) => candidate.id === trackChoice.value);
  if (!session || !piece?.backup || importing || recording || !speech) return;
  transcribeCopy.disabled = true;
  trackChoice.disabled = true;
  audio.pause();
  const progress = element("backup-progress");
  progress.textContent = "Lecture de la copie…";
  try {
    const blob = await readBackup(session.id, piece);
    if (shownSession?.id !== session.id || shown !== "session" || piece.id !== trackChoice.value) return;
    const file = new File([blob], trackChoice.selectedOptions[0].text, { type: blob.type });
    await importChosenFile(file, session.language);
  } catch {
    showFailure("La copie de secours est incomplète ou indisponible. L’original reste inchangé.");
  } finally {
    progress.textContent = "";
    transcribeCopy.disabled = false;
    trackChoice.disabled = false;
  }
});

async function copySession(): Promise<void> {
  if (!shownSession) return;
  const feedback = element("session-feedback");
  try {
    await copyText(plainText(shownSession, speakersEnabled));
    feedback.textContent = "Texte copié.";
  } catch (error) {
    feedback.textContent = "";
    showFailure(`La copie a échoué : ${(error as Error).message}`);
  }
}

async function shareSession(): Promise<void> {
  if (!shownSession) return;
  const feedback = element("session-feedback");
  try {
    const outcome = await shareText(shareTitle(shownSession), plainText(shownSession, speakersEnabled));
    feedback.textContent = outcome === "copied" ? "Le partage n'est pas disponible ici : le texte a été copié à la place." : outcome === "shared" ? "Texte partagé." : "";
  } catch (error) {
    feedback.textContent = "";
    showFailure(`Le partage a échoué : ${(error as Error).message}`);
  }
}

// --- Espace et suppression ---

type Deletion = "audio" | "session";
let pendingDeletion: Deletion | null = null;

function closeDeletion(): void {
  pendingDeletion = null;
  element("delete-confirm").hidden = true;
  element("delete-audio").setAttribute("aria-expanded", "false");
  element("delete-session").setAttribute("aria-expanded", "false");
}

/** L'avertissement de la confirmation : l'audio qui reste à transcrire serait perdu avec l'audio supprimé. */
function renderDeletionWarning(session: Session, kind: Deletion): void {
  const late = Math.round(backlogSeconds(session));
  const warning = element("delete-warning");
  warning.hidden = !(kind === "audio" && late > 0);
  warning.textContent = `Attention : ${spokenDuration(late)} d'audio ne sont pas encore transcrites. Sans cet audio, leur texte ne pourra plus être obtenu.`;
}

/**
 * Aucune suppression pendant un enregistrement, où qu'il tourne : dans cet onglet ou dans un autre.
 * keepDeletion : un rendu de la même séance qui ne vient pas de l'utilisateur (fin d'un rattrapage) laisse ouverte la
 * confirmation en cours, et le focus dessus, en mettant son avertissement à jour (r1-z03-006).
 */
async function renderManage(session: Session, keepDeletion = false): Promise<void> {
  if (keepDeletion && pendingDeletion) renderDeletionWarning(session, pendingDeletion);
  else closeDeletion();
  const audio = audioBytes(session);
  element("session-space").textContent = audio > 0
    ? `Cette séance occupe ${space(sessionBytes(session))}, dont ${space(audio)} d'audio.`
    : `Cette séance occupe ${space(sessionBytes(session))}. Son audio ${session.pieces.some((piece) => piece.audioDeleted) ? "a été supprimé" : "n'a pas été conservé"} : il ne peut pas être réécouté.`;
  const locked = await recordingInProgress();
  element("manage-locked").hidden = !locked;
  element<HTMLButtonElement>("delete-audio").hidden = audio === 0;
  element<HTMLButtonElement>("delete-audio").disabled = locked;
  element<HTMLButtonElement>("delete-session").disabled = locked;
  if (locked) closeDeletion();
}

async function askDeletion(kind: Deletion): Promise<void> {
  const session = shownSession && (await getSession(shownSession.id));
  if (!session) return;
  if (await recordingInProgress()) {
    await renderManage(session); // un enregistrement a démarré depuis l'affichage : les actions se ferment
    return;
  }
  pendingDeletion = kind;
  const title = element("delete-confirm-title");
  title.textContent = kind === "audio"
    ? "Supprimer l'audio de cette séance ? Le texte est gardé, la réécoute ne sera plus possible."
    : "Supprimer cette séance, son texte et son audio ? Rien ne permettra de les retrouver.";
  if (session.pieces.some((piece) => piece.backup)) title.textContent += " La copie de secours sera aussi supprimée.";
  renderDeletionWarning(session, kind);
  element("delete-confirm").hidden = false;
  element("delete-audio").setAttribute("aria-expanded", String(kind === "audio"));
  element("delete-session").setAttribute("aria-expanded", String(kind === "session"));
  title.focus();
}

async function confirmDeletion(): Promise<void> {
  const kind = pendingDeletion;
  const session = shownSession;
  if (!kind || !session) return;
  pendingDeletion = null; // un second appui sur « Oui, supprimer » ne lance pas une seconde suppression
  try {
    if (await recordingInProgress()) {
      await renderManage(session);
      return;
    }
    if (kind === "audio") {
      await deleteAudio(session.id);
      announce("Audio supprimé. Le texte est gardé.");
      await renderSession(session.id, false);
      element("manage-title").scrollIntoView({ block: "nearest" });
    } else {
      await deleteSession(session.id);
      shownSession = null;
      announce("Séance supprimée.");
      navigate("#");
    }
  } catch (error) {
    pendingDeletion = kind; // la confirmation reste ouverte : un nouvel essai reste possible
    showFailure(`La suppression a échoué : ${(error as Error).message}`);
  }
}

element("delete-audio").addEventListener("click", () => void askDeletion("audio"));
element("delete-session").addEventListener("click", () => void askDeletion("session"));
element("delete-yes").addEventListener("click", () => void confirmDeletion());
element("delete-no").addEventListener("click", () => {
  const origin = element(pendingDeletion === "audio" ? "delete-audio" : "delete-session");
  closeDeletion();
  origin.focus();
});

element("copy").addEventListener("click", () => void copySession());
element("share").addEventListener("click", () => void shareSession());

function renderSessionCatchUp(session: Session): void {
  const progress = catchingUp.get(session.id);
  const elsewhere = caughtUpElsewhere.has(session.id);
  const failed = progress ? undefined : catchUpFailed.get(session.id);
  element("session-catch-up").hidden = !progress && !elsewhere && failed === undefined;
  element("session-catch-up-title").textContent = session.importedFrom ? "Transcription du fichier" : "Transcription de l'audio sauvegardé";
  const bar = element<HTMLProgressElement>("session-catch-up-progress");
  bar.hidden = !progress;
  element("catch-up-retry").hidden = failed === undefined || !speech;
  if (failed !== undefined) {
    // une sortie à chaque fois (T-02) : rouvrir l'app relance un moteur neuf ; une nouvelle séance enregistre tout de suite
    const after = sessionState(session) === "interrupted"
      ? " La reprise de l'enregistrement sera proposée une fois cet audio transcrit ; pour enregistrer tout de suite, démarrez une nouvelle séance depuis l'accueil."
      : "";
    element("session-catch-up-text").textContent = `La transcription de l'audio sauvegardé a échoué : ${failed}. L'audio est conservé. Touchez «\u00a0Réessayer le rattrapage\u00a0» pour relancer ; si l'échec se répète, fermez complètement l'app, puis rouvrez-la.${after}`;
    return;
  }
  if (!progress) {
    element("session-catch-up-text").textContent = "L'audio de cette séance est en cours de transcription dans un autre onglet ou une autre fenêtre de l'app.";
    return;
  }
  bar.max = Math.max(progress.totalSeconds, 0.001);
  bar.value = Math.min(progress.doneSeconds, progress.totalSeconds);
  const left = Math.ceil(progress.totalSeconds - progress.doneSeconds);
  const after = sessionState(session) === "interrupted" ? " La reprise sera proposée ensuite." : " Le texte s'affiche au fur et à mesure ; l'app peut rester ouverte sur un autre écran.";
  element("session-catch-up-text").textContent = `Il reste ${spokenDuration(left)} d'audio à transcrire.${after}`;
}

/**
 * Tant qu'un enregistrement démarre ou tourne dans cet onglet, le moteur sert le direct : un rattrapage commencé
 * avant attend sa fin (r1-z03-002). Rend undefined si le moteur est libre.
 */
function engineBusy(): Promise<void> | undefined {
  if (!recording && !starting) return undefined;
  return (async () => {
    while (recording || starting) await new Promise((resolve) => setTimeout(resolve, 1000));
  })();
}

/** Transcrit l'arriéré d'une séance interrompue, en montrant la progression si son écran est affiché. */
async function runCatchUp(session: Session): Promise<void> {
  if (!speech || recording || catchingUp.has(session.id) || caughtUpElsewhere.has(session.id) || catchUpFailed.has(session.id)) return;
  const displayed = () => shown === "session" && shownSession?.id === session.id;
  catchingUp.set(session.id, { doneSeconds: 0, totalSeconds: backlogSeconds(session) });
  try {
    const mine = await catchUp(speech, session, (progress) => {
      catchingUp.set(session.id, progress);
      if (!displayed()) return;
      renderSessionCatchUp(session);
      renderSessionText(session); // le texte acquis se lit sans attendre la fin
    }, engineBusy);
    if (!mine) caughtUpElsewhere.add(session.id);
  } catch (error) {
    // pas de relance automatique : le rendu qui suit montre l'échec et le bouton « Réessayer le rattrapage »
    catchUpFailed.set(session.id, (error as Error).message || "erreur inconnue");
    announce("L'audio sauvegardé n'a pas pu être transcrit. Il est conservé.");
  } finally {
    catchingUp.delete(session.id);
  }
  if (displayed() || shown === "home") void renderRoute(false); // le texte complété, puis la reprise proposée
}

/** À l'ouverture de l'app : les séances interrompues retrouvent le texte de leur audio pas encore transcrit. */
async function catchUpInterrupted(): Promise<void> {
  let sessions: Session[];
  try {
    ({ sessions } = await listSessions());
    await markInterrupted(sessions);
  } catch (error) {
    showFailure(`Les séances interrompues n'ont pas pu être relues : ${(error as Error).message}. Leur audio est conservé.`);
    return;
  }
  for (const session of sessions) {
    if (sessionState(session) !== "recording" && backlogSeconds(session) > 0) await runCatchUp(session);
  }
}

function renderPlayer(): void {
  const playing = !audio.paused && !audio.ended;
  element("player-label").textContent = playing ? "Pause" : "Lire";
  element("player-icon").setAttribute("d", playing ? "M7 4h4v16H7zM13 4h4v16h-4z" : "M7 4l13 8-13 8z");
  // Certains enregistrements compressés n’annoncent pas leur durée avant la fin de la lecture.
  if (trackChoice.value && audioUrl && Number.isFinite(audio.duration) && audio.duration > 0) {
    position.max = String(Math.floor(audio.duration));
    element("player-total").textContent = duration(audio.duration);
    position.disabled = false;
  }
  const current = Math.floor(audio.currentTime || Number(position.value));
  position.value = String(current);
  element("player-current").textContent = duration(current);
  position.setAttribute("aria-valuetext", `${spokenDuration(current)} sur ${spokenDuration(Number(position.max))}`);
}

/** L'audio d'une séance n'est lu dans le stockage qu'à la première demande de lecture : une heure pèse 115 Mo. */
/** Rend false si, pendant la lecture du stockage, l'écran a changé : l'audio n'est alors ni posé ni lu. */
async function loadAudio(sessionId: string): Promise<boolean> {
  const selected = trackChoice.value;
  const session = await getSession(sessionId);
  if (!session) return false;
  let blob: Blob;
  if (selected) {
    const piece = session.pieces.find((candidate) => candidate.id === selected);
    if (!piece?.backup || piece.audioDeleted) throw new Error("Copie indisponible");
    blob = await readBackup(session.id, piece);
  } else {
    const parts: Int16Array[] = [];
    for (const piece of session.pieces) {
      if (!piece.audioDeleted) parts.push(await readPieceAudio(session.id, piece.id));
    }
    blob = wavFile(parts, SAMPLE_RATE);
  }
  if (shown !== "session" || audio.dataset.session !== sessionId || selected !== trackChoice.value || audioUrl) return false;
  audioUrl = URL.createObjectURL(blob);
  audio.src = audioUrl;
  audio.currentTime = Number(position.value);
  return true;
}

/** vrai pendant la lecture de l'audio dans le stockage : un second appui n'en lance pas une autre */
let loadingAudio = false;

async function playAudio(at?: number): Promise<void> {
  if (loadingAudio) return;
  try {
    if (!audioUrl && audio.dataset.session) {
      element("player-label").textContent = "Chargement…";
      loadingAudio = true;
      const loaded = await loadAudio(audio.dataset.session).finally(() => (loadingAudio = false));
      if (!loaded) return; // l'utilisateur est passé à un autre écran : rien ne part
    }
    if (at !== undefined) {
      audio.currentTime = at;
      await audio.play();
    } else if (audio.paused) await audio.play();
    else audio.pause();
  } catch (error) {
    showFailure(`L'audio n'a pas pu être lu : ${(error as Error).message}`);
  } finally {
    renderPlayer();
  }
}
element("player-toggle").addEventListener("click", () => void playAudio());
position.addEventListener("input", () => {
  if (audioUrl) audio.currentTime = Number(position.value);
  else renderPlayer();
});
for (const type of ["play", "pause", "ended", "timeupdate", "durationchange"] as const) audio.addEventListener(type, renderPlayer);

// --- Réglages ---

const language = element<HTMLSelectElement>("language");
language.replaceChildren(...Object.entries(LANGUAGES).map(([code, name]) => new Option(name, code)));
language.addEventListener("change", () => chooseLanguage(language.value));

function renderSettings(focus: boolean): void {
  language.value = chosenLanguage();
  show("settings", "Réglages", focus);
}

// --- Enregistrement ---

let clockShown = -1;
/** verrou d'écran demandé mais pas encore tenu ni refusé (la demande est asynchrone) */
let screenPending = false;
/** annonce de démarrage dite avant l'issue du verrou d'écran : un refus tardif s'y ajoute au lieu de l'écraser */
let startAnnounced: string | null = null;
/** le dernier échec affiché pour le compte de l'enregistreur : son alerte disparaît quand il redevient null */
let recorderFailure: string | null = null;

function renderRecording(view: RecordingView): void {
  const seconds = Math.floor(view.seconds);
  if (seconds !== clockShown) {
    clockShown = seconds;
    const face = element("clock");
    face.textContent = clock(seconds);
    face.setAttribute("aria-label", `Durée enregistrée : ${spokenDuration(seconds)}`);
    const saved = view.savedAt === null ? "pas encore sauvegardé" : `sauvegardé il y a ${Math.max(0, Math.round((Date.now() - view.savedAt) / 1000))} s`;
    const source = view.backup ? "Direct " : "";
    element("clock-caption").textContent = `${view.screenHeld ? "Écran maintenu allumé" : "L'écran peut s'éteindre"} · ${source}${saved}`;
  }
  const late = Math.round(view.lagSeconds);
  element("lag").hidden = stopping || late < LAG_SHOWN_FROM_SECONDS;
  element("lag-text").textContent = `Transcription en retard de ${late} s`;
  const lost = !stopping && view.screenLost;
  // au démarrage, startRecording l'annonce ; un refus arrivé juste après s'ajoute à son annonce
  if (lost && wakeWarning.hidden && recording) announce(startAnnounced ? `${startAnnounced} ${WAKE_WARNING}` : WAKE_WARNING);
  wakeWarning.hidden = !lost;
  screenPending = !view.screenHeld && !view.screenLost;
  if (!screenPending) startAnnounced = null;
  const silent = !!view.silent && !view.microphoneMuted && !stopping;
  const warning = element("signal-warning");
  if (silent && warning.hidden) announce(warning.textContent ?? "");
  warning.hidden = !silent;
  element("record-risk").hidden = !view.risk || stopping || silent || view.microphoneMuted;
  const backupStatus = element("backup-status");
  const frozen = view.directStalled && view.backup === "saving";
  const message = view.backup === "failed" ? "La copie de secours a échoué. Vérifiez le direct."
    : frozen ? "Le direct ne reçoit plus de son. Vérifiez la copie de secours après l’arrêt."
    : view.backup === "saving" ? "Copie de secours en cours"
    : view.backup ? "Démarrage de la copie de secours…" : "";
  backupStatus.hidden = stopping || !message;
  if (backupStatus.textContent !== message) backupStatus.textContent = message;
  const muted = !stopping && view.microphoneMuted && !frozen;
  if (muted && mutedWarning.hidden && recording) announce(MICROPHONE_MUTED); // une fois, par l'annonceur poli
  mutedWarning.hidden = !muted;
  element("final-text").textContent = view.text;
  element("tentative-text").textContent = view.tentative;
  if (view.failure) {
    showFailure(view.failure);
    recorderFailure = view.failure;
  } else if (recorderFailure !== null) {
    // l'échec est levé (écriture refusée puis rattrapée) : retirer l'alerte qu'il avait posée, pas une autre
    if (!failure.hidden && failureShown === JSON.stringify([recorderFailure, []])) {
      failure.hidden = true;
      if (recording && !stopping) announce("La sauvegarde a repris.");
    }
    recorderFailure = null;
  }
  // morceau déjà clos « interrompu » (micro coupé, plus de place) : l'écran d'enregistrement n'a plus lieu d'être
  if (view.interrupted && recording && !stopping) queueMicrotask(() => void stopRecording());
}

function renderCatchUp({ remainingSeconds, totalSeconds }: StopProgress): void {
  const bar = element<HTMLProgressElement>("catch-up-progress");
  bar.max = Math.max(totalSeconds, 0.001);
  bar.value = Math.max(0, totalSeconds - remainingSeconds);
  const left = Math.ceil(remainingSeconds);
  element("catch-up-text").textContent = left > 0 ? `Il reste ${left} s d'audio à transcrire. L'enregistrement est arrêté et sauvegardé.` : "Dernier passage en cours. L'enregistrement est arrêté et sauvegardé.";
}

/** L'app tourne-t-elle ajoutée à l'écran d'accueil, hors de l'onglet de Safari ? */
function standalone(): boolean {
  return matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

// --- Installation sur l'écran d'accueil (issue #17) ---

/** L'événement de Chrome qui permet d'ouvrir sa fenêtre d'installation ; absent des types du DOM. */
type InstallPromptEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const platform = detectPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0);
const backupEnabled = element<HTMLInputElement>("backup-enabled");
element("backup-setting").hidden = typeof MediaRecorder === "undefined";
element("backup-ios").hidden = platform !== "ios";
element("backup-android").hidden = platform !== "android";
if (platform === "ios") element("install-heading").textContent = "Vous pouvez continuer dans cet onglet.";
const backupKey = "oui-dire:secours";
try {
  backupEnabled.checked = !element("backup-setting").hidden && localStorage.getItem(backupKey) === "1";
} catch { /* réglage limité à cette page */ }
backupEnabled.addEventListener("change", () => {
  try {
    localStorage.setItem(backupKey, backupEnabled.checked ? "1" : "0");
  } catch {
    showFailure("Ce réglage s’applique seulement jusqu’à la fermeture de cette page.");
  }
});
/** l'événement gardé pour le bouton « Installer Ouï-dire » ; il ne sert qu'une fois */
let installPrompt: InstallPromptEvent | null = null;
/** l'installation vient d'être acceptée dans cet onglet */
let installedHere = false;
/** se résout au choix « Utiliser dans le navigateur » */
let chooseBrowser: (() => void) | null = null;

/** Montre le guide qui va avec l'appareil : étapes de Safari, bouton d'installation, ou étapes de Chrome. */
function renderInstallGuide(): void {
  const guide = platform === "desktop" || installedHere ? null : installGuide(platform, installPrompt !== null);
  element("install-safari").hidden = guide !== "ios";
  element("install-ios").hidden = guide !== "ios";
  element("install-button").hidden = guide !== "android-button";
  element("install-android").hidden = guide !== "android-steps";
  if (installedHere) element("install-done").textContent = "Ouï-dire est installée : l'ouvrir depuis son icône, sur l'écran d'accueil.";
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault(); // le bouton de l'app remplace la proposition de Chrome
  installPrompt = event as InstallPromptEvent;
  renderInstallGuide();
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installedHere = true;
  renderInstallGuide();
});

element("install-button").addEventListener("click", async () => {
  const event = installPrompt;
  if (!event) return;
  installPrompt = null;
  try {
    await event.prompt();
    if ((await event.userChoice).outcome === "accepted") installedHere = true;
  } catch {
    // fenêtre refusée par Chrome : les étapes écrites prennent le relais
  }
  renderInstallGuide(); // refusée : les étapes écrites, puisque l'événement ne resservira pas
  // le bouton vient de disparaître : le focus va à ce qui le remplace
  element(installedHere ? "install-done" : "install-android").focus();
});

element("install-browser").addEventListener("click", () => chooseBrowser?.());

const AGAIN = "Revenez ici et touchez de nouveau «\u00a0Démarrer l'enregistrement\u00a0».";

/** Ce qu'il faut dire, et faire, quand le micro ne démarre pas : la cause, puis les étapes. */
function microphoneAdvice(error: MicrophoneError): { message: string; steps: string[] } {
  const cause = (error.cause as Error | undefined)?.name;
  if (cause === "NotAllowedError" || cause === "SecurityError") {
    const message = "L'accès au micro a été refusé : sans lui, l'app ne peut rien enregistrer. Pour l'autoriser\u00a0:";
    // l'app ajoutée à l'écran d'accueil n'a pas de barre d'adresse : le réglage passe par celui de l'iPhone
    const steps = standalone()
      ? ["Ouvrez les Réglages de l'iPhone.", "Touchez Apps, puis Safari, puis Micro.", "Choisissez «\u00a0Autoriser\u00a0».", AGAIN]
      : ["Dans Safari, touchez le bouton à gauche de l'adresse.", "Touchez «\u00a0Réglages du site web\u00a0».", "Touchez Micro, puis «\u00a0Autoriser\u00a0».", AGAIN];
    return { message, steps };
  }
  if (cause === "NotFoundError") return { message: "Aucun micro n'a été trouvé sur cet appareil.", steps: [] };
  if (cause === "NotReadableError") return { message: "Le micro est occupé par une autre app ou un appel. Fermez-la, puis touchez de nouveau «\u00a0Démarrer l'enregistrement\u00a0».", steps: [] };
  return { message: `Le micro n'a pas pu démarrer\u00a0: ${error.message}`, steps: [] };
}

async function startRecording(resumed?: Session): Promise<void> {
  if (!speech || recording || starting) return;
  if (resumed && resumed.id === identifying) return; // ses voix sont en cours d'identification : la reprise attend
  starting = true;
  failure.hidden = true;
  wakeWarning.hidden = true;
  mutedWarning.hidden = true;
  clockShown = -1;
  try {
    recording = await Recording.start(speech, {
      backup: backupEnabled.checked,
      playAndRecord: new URLSearchParams(location.search).get("sessionAudio") === "1",
      session: resumed, language: chosenLanguage(), onView: renderRecording,
    });
  } catch (error) {
    if (error instanceof BusyError) showFailure("Un enregistrement est déjà en cours dans un autre onglet ou une autre fenêtre de l'app. Arrêtez-le avant d'en démarrer un ici.");
    else if (error instanceof MicrophoneError) {
      const { message, steps } = microphoneAdvice(error);
      showFailure(message, steps);
    }
    else if (error instanceof StaleSessionError) {
      // la vue affichée était périmée : relire la séance, pour que l'écran (et « Reprendre ») dise où elle en est,
      // et dire la vraie raison du refus : changée ailleurs, ou de l'audio encore à transcrire (T-03)
      showFailure(resumeRefusal(resumed ? await getSession(resumed.id).catch(() => null) : null));
      if (shown === "session" || shown === "home") void renderRoute(false);
    }
    else showFailure(`L'enregistrement n'a pas pu démarrer : ${(error as Error).message}`);
    return;
  } finally {
    starting = false;
  }
  const { session } = recording;
  element("recording-title").textContent = `Séance du ${fullDate(session.createdAt)}, ${hour(session.createdAt)}`;
  element("transcript").lang = session.language;
  element("catch-up").hidden = true;
  show("recording", "Enregistrement en cours", true);
  // les alertes déjà affichées pendant le démarrage n'ont pas été annoncées (recording valait encore null) : les dire ici
  const warnings = [wakeWarning.hidden ? "" : WAKE_WARNING, mutedWarning.hidden ? "" : MICROPHONE_MUTED].filter(Boolean);
  const started = ["Enregistrement démarré.", ...warnings].join(" ");
  announce(started);
  startAnnounced = screenPending ? started : null;
}

async function stopRecording(): Promise<void> {
  const current = recording;
  if (!current || stopping) return;
  stopping = true;
  element("catch-up").hidden = false;
  show("recording", "Fin de la transcription", false);
  announce("Enregistrement arrêté. Fin de la transcription en cours.");
  let error: unknown;
  try {
    await current.stop(renderCatchUp);
  } catch (rejection) {
    error = rejection ?? new Error("échec");
  } finally {
    recording = null;
    stopping = false;
  }
  // la décision est dans stopOutcome (testée) : message, page, séance terminée ou non ; une séance supprimée ailleurs
  // renvoie à l'accueil avec son message tel quel (#25)
  const outcome = stopOutcome(current.view(), current.session.id, error);
  stopFailure = outcome.failure ?? (current.view().backup === "failed" ? "La copie de secours est absente ou incomplète. Vérifiez l’audio du direct." : null);
  if (outcome.finished && !current.view().risk) {
    announce("Séance terminée et sauvegardée.");
    justStopped = current.session.id; // la proposition « terminée et sauvegardée » ne vaut que si c'est vrai
  } else {
    justStopped = null; // interrompue ou en échec : le message reste sous les yeux, avec la reprise s'il y a lieu
    if (error !== undefined && outcome.failure) showFailure(outcome.failure);
  }
  navigate(outcome.route);
}

record.addEventListener("click", () => void startRecording());
element("catch-up-retry").addEventListener("click", () => {
  const session = shownSession;
  if (!session) return;
  catchUpFailed.delete(session.id);
  void runCatchUp(session);
  renderSessionCatchUp(session);
  element("session-catch-up-title").focus(); // le bouton disparaît : le focus reste dans le bloc du rattrapage
});
element("resume").addEventListener("click", () => {
  if (shownSession && sessionState(shownSession) === "interrupted" && shownSession.id !== identifying) void startRecording(shownSession);
});
element("resume-offer-button").addEventListener("click", () => {
  const session = offeredSession;
  if (!session || session.id === identifying) return;
  // le délai vaut au moment du geste : un accueil resté affiché longtemps ne reprend plus une coupure ancienne
  if (!resumeOffer([session], Date.now())?.ready) {
    void refreshResumeOffer();
    return;
  }
  void startRecording(session);
});
onHold(stop, () => void stopRecording());
stopAsk.addEventListener("click", () => {
  stopConfirm.hidden = false;
  stopAsk.setAttribute("aria-expanded", "true");
  element("stop-yes").focus();
});
element("stop-yes").addEventListener("click", () => void stopRecording());
element("stop-no").addEventListener("click", () => {
  stopConfirm.hidden = true;
  stopAsk.setAttribute("aria-expanded", "false");
  stopAsk.focus();
});

// --- Démarrage ---

element("retry").addEventListener("click", () => location.reload());

async function renderRoute(focus: boolean): Promise<void> {
  if (recording) return; // l'écran d'enregistrement ne se quitte que par l'arrêt
  if (installFirst) {
    show("install", "Ajouter à l'écran d'accueil", focus); // rien n'est téléchargé tant que ce choix n'est pas fait
    return;
  }
  if (firstLaunch) {
    show("first", "Première ouverture", focus); // nulle part où aller tant que le modèle n'est pas là
    return;
  }
  // ce que la navigation vient d'effacer et qui doit rester sous les yeux
  if (stopFailure) showFailure(stopFailure);
  else if (modelFailure) showFailure(modelFailure);
  stopFailure = null;
  const route = parseRoute();
  try {
    if (route.view === "session") await renderSession(route.id, focus);
    else if (route.view === "settings") renderSettings(focus);
    else if (route.view === "about") show("about", "À propos", focus);
    else await renderHome(focus);
  } catch (error) {
    showFailure(`Les séances n'ont pas pu être lues : ${(error as Error).message}`);
  }
}

window.addEventListener("hashchange", () => {
  if (!recording) failure.hidden = true;
  const route = parseRoute();
  if (route.view !== "session" || route.id !== justStopped) justStopped = null; // la proposition ne vaut qu'à l'arrêt
  void renderRoute(true);
});

/** Dit, pendant le téléchargement du premier lancement, si l'écran est maintenu allumé, ou ce qu'il faut faire. */
function renderFirstAwake(hold: ScreenHold | null): void {
  const note = element("first-awake");
  if (!hold || (!hold.held && !hold.lost)) return; // la demande est en cours : rien à dire encore
  note.hidden = false;
  note.textContent = hold.held
    ? "L'écran est maintenu allumé jusqu'à la fin du téléchargement."
    : "L'écran n'a pas pu être maintenu allumé : gardez-le allumé et l'app ouverte jusqu'à la fin du téléchargement.";
}

async function boot(): Promise<void> {
  // avant le modèle : si la page doit se recharger pour être isolée, autant ne rien avoir commencé
  if ((await ensureIsolation()) === "reloading") return;
  // Le modèle est-il sur l'appareil ? Sinon c'est une première ouverture, ou le navigateur a effacé des données.
  const { missingBytes, totalBytes } = await modelStatus().catch(() => ({ missingBytes: 0, totalBytes: 0 }));
  firstLaunch = missingBytes > 0;
  if (firstLaunch) {
    const hadModel = localStorage.getItem(MODEL_READY_KEY) !== null || (await listSessions().catch(() => ({ sessions: [] }))).sessions.length > 0;
    element("first-cleared").hidden = !hadModel;
    element("first-size").textContent = `${megabytes(missingBytes)} Mo`;
    element<HTMLProgressElement>("download").max = totalBytes;
  }
  // Issue #17 : dans un onglet de téléphone neuf, guider l'installation avant tout téléchargement.
  const guideEnabled = installGuideEnabled(devHost, location.search);
  let used = false;
  if (guideEnabled) {
    const listed = await listSessions().catch(() => null); // base illisible : ne rien bloquer
    used = listed === null || tabUsed({ sessions: listed.sessions.length, missingBytes, totalBytes, modelWasReady: localStorage.getItem(MODEL_READY_KEY) !== null });
  }
  const start = startScreen({ platform, installed: standalone(), tabUsed: used, guideEnabled });
  desktopNote = start.desktopNote;
  installBanner = start.banner;
  const address = element<HTMLAnchorElement>("desktop-address");
  address.href = address.textContent = APP_BASE;
  if (start.banner) element("install-guide-banner").append(element("install-guide"));
  renderInstallGuide();
  if (start.screen === "install") {
    installFirst = true;
    await renderRoute(false);
    await new Promise<void>((resolve) => (chooseBrowser = resolve));
    chooseBrowser = null;
    installFirst = false;
  }
  await renderRoute(start.screen === "install"); // les séances se lisent sans attendre le modèle
  status.textContent = "Chargement du modèle…";
  // au premier lancement, des centaines de mégaoctets : un écran qui s'éteint suspend la page et le téléchargement
  const awake = firstLaunch ? new ScreenHold(() => renderFirstAwake(awake)) : null;
  awake?.start();
  try {
    speech = await loadModel((got, total) => {
      status.textContent = `Chargement du modèle : ${megabytes(got)} Mo sur ${megabytes(total)} Mo`;
      if (!firstLaunch) return;
      element("download-label").textContent = `Modèle : ${megabytes(got)} Mo sur ${megabytes(total)} Mo`;
      const bar = element<HTMLProgressElement>("download");
      bar.max = total;
      bar.value = got;
      element("download-caption").textContent = `${Math.floor((got / total) * 100)} % téléchargés.`;
    });
  } catch (error) {
    status.textContent = "Le modèle n'a pas pu être chargé.";
    const reason = error as Error;
    const message = reason.name === "IntegrityError"
      ? `Un fichier du modèle a été refusé : il ne correspond pas au manifeste (${reason.message}).`
      : reason.name === "QuotaExceededError"
        ? "Le modèle n'a pas pu être enregistré : il n'y a plus assez de place sur ce téléphone. Libérez environ 400 Mo, puis réessayez."
        : firstLaunch
          ? `Le téléchargement du modèle s'est interrompu (${reason.message}). Vérifiez la connexion, puis réessayez : ce qui est déjà téléchargé est gardé.`
          : `Chargement impossible : ${reason.message}`;
    element("download-caption").textContent = "Téléchargement interrompu.";
    retry.hidden = !firstLaunch;
    await awake?.stop();
    element("first-awake").hidden = true;
    // Le modèle manque (effacé, jamais conservé) et le réseau fait défaut : les séances déjà enregistrées sont
    // intactes et doivent rester lisibles, copiables, partageables. Sans séance, l'écran de premier lancement reste.
    if (firstLaunch && (await listSessions().catch(() => ({ sessions: [] }))).sessions.length > 0) {
      modelFailure = message;
      firstLaunch = false;
      await renderRoute(true); // l'accueil, l'alerte et « Réessayer » ; le bouton d'enregistrement reste désactivé
    } else if (!firstLaunch) {
      // le modèle est sur l'appareil mais ne se charge pas : l'alerte et « Réessayer » restent à chaque écran
      modelFailure = message;
      modelFailureHint = HINT_MODEL_FAILED;
      retry.textContent = "Recharger l'app"; // rien à télécharger : le bouton recharge la page (r1-z03-013)
      retry.hidden = false;
      await renderRoute(false);
    } else {
      showFailure(message);
    }
    return;
  }
  await awake?.stop();
  localStorage.setItem(MODEL_READY_KEY, "1");
  // le modèle a servi, mais est-il resté sur l'appareil ? Sinon il faudra le retélécharger : le dire (null : illisible)
  const modelKept = await modelStatus().then(({ missingBytes }) => missingBytes === 0, () => null);
  element("model-notice").hidden = modelKept !== false;
  if (firstLaunch) {
    firstLaunch = false;
    announce("Téléchargement terminé. L'app est prête.");
    await renderRoute(true);
  }
  // l'état du moteur, pour le diagnostic et les tests ; il n'est pas affiché ici (voir diagnostic.html)
  const { info } = speech;
  Object.assign(document.documentElement.dataset, {
    engineDevice: info.device,
    engineThreads: String(info.threads),
    engineIsolated: info.isolated ? "oui" : "non",
    engineSource: info.source,
  });
  // poignée de mise au point et de test : le moteur chargé, exposé seulement sur le poste de développement
  if (devHost) Object.assign(globalThis, { ouiDire: { speech } });
  status.textContent = readyStatus(Boolean(navigator.serviceWorker?.controller), modelKept);
  record.disabled = false;
  importButton.disabled = false;
  if (!recording) dockHint.textContent = HINT_READY;
  if (shown === "session") await renderRoute(false); // la reprise et le rattrapage attendaient le moteur
  else if (shown === "home") await refreshResumeOffer(); // la reprise proposée à l'accueil aussi (#28)
  void catchUpInterrupted();
}

/** La phrase dite quand une nouvelle version de l'app est installée et attend (P-03). */
const UPDATE_READY = "Une mise à jour est prête\u00a0: fermez et rouvrez l'app pour l'installer.";

/**
 * Une nouvelle version installée attend la fermeture de l'app (app/sw.js, pas de skipWaiting en mise à jour) :
 * le dire dans une ligne discrète, jamais recharger. Recharger couperait un enregistrement, et ne suffirait pas :
 * la page rechargée reste servie par l'ancienne version tant qu'une page de l'app est ouverte.
 */
async function watchUpdate(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.ready.catch(() => null);
  if (!registration) return;
  const notice = element("update-notice");
  // seulement une version qui en remplacera une autre : à la première installation, rien n'attend
  const check = () => {
    if (registration.waiting && navigator.serviceWorker.controller && notice.textContent !== UPDATE_READY) notice.textContent = UPDATE_READY;
  };
  check();
  // une installation déjà en cours à l'ouverture (le navigateur vérifie sw.js en chargeant la page) ou à venir
  registration.installing?.addEventListener("statechange", check);
  registration.addEventListener("updatefound", () => registration.installing?.addEventListener("statechange", check));
}

void boot();
void watchUpdate();
