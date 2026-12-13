// Issue #20 : le journal d'essai d'un morceau. Il dit, après coup, si l'enregistrement et la transcription ont continué
// pendant que l'app était à l'arrière-plan : des heures, des durées et des compteurs, jamais d'audio ni de texte.
// L'enregistreur (recorder.ts) le tient ; la page de diagnostic le résume et le copie pour le ticket.
//
// Chaque entrée porte l'heure (t, Date.now()) et l'audio déjà reçu du micro à cette heure (heard, en secondes) : la
// correspondance entre les deux date la parole. Les délais ne partent donc ni de la création du morceau (avant
// l'ouverture du micro) ni d'une horloge qui aurait couru pendant une capture suspendue.

import { backupWarning, type Piece } from "./sessions.ts";
import { clock } from "./format.ts";

/**
 * Ce qui arrive à la page ou au micro (événements du navigateur), le démarrage de la capture, ou son arrêt (stop :
 * noté à l'entrée de l'arrêt, avant le rattrapage ; ce qui est écrit ensuite n'est plus du direct).
 */
export type TraceKind = "silence" | "signal" | "flow" | "start" | "hidden" | "visible" | "freeze" | "resume" | "mute" | "unmute" | "ended" | "stalled" | "cut" | "stop" | "full";

/**
 * segments : énoncés acquis par le moteur à cette heure, sauvegardés ou non. muted (version 3) : l'audio reçu jusque-là
 * en suites de zéros exacts d'au moins MUTED_RUN_SECONDS, en secondes (#27).
 */
export type TraceMark = { t: number; kind: TraceKind; heard: number; segments: number; since?: number; version?: number; muted?: number };

/**
 * Une écriture réussie de la fiche (tranche d'audio, ou texte seul) : ce que le stockage garde alors du morceau.
 * departure : l'écriture tentée au départ en arrière-plan ; elle dit que le départ est stocké, pas que la capture a continué.
 * t : le départ de l'écriture ; committed : sa réussite, connue à partir de l'écriture suivante (#22).
 */
export type TraceSave = { t: number; kind: "save"; heard: number; saved: number; transcribed: number; segments: number; departure?: true; committed?: number; muted?: number };

export type TraceEvent = TraceMark | TraceSave;

/**
 * La version du journal, portée par le repère « start » : 2 sépare l'écriture du départ et note le repère d'arrêt ;
 * 3 note l'audio muet (muted, #27). Un journal sans version vient de la première livraison : ses chiffres mêlent le
 * rattrapage de l'arrêt et le direct.
 */
export const TRACE_VERSION = 3;

/** La première version du journal qui note l'audio muet. */
const MUTED_VERSION = 3;

/**
 * Issue #27 : Android rend le micro muet à une app passée à l'arrière-plan en livrant des échantillons nuls ; l'audio
 * reçu avance et rien ne manque à l'horloge. Une suite de zéros exacts d'au moins cette durée est comptée « muette ».
 * 3 s : au-delà des pauses entre phrases (1,8 s de zéros mesurées au premier plan avec une entrée numérique sans bruit),
 * bien en deçà du silence imposé mesuré sur émulateur : 24,6 s de zéros exacts reçus par la page pendant l'essai B1
 * (Chrome 133, Android 16), pour 24,8 s entre « silencing » et « unsilencing » dans logcat. Ce n'est qu'un indice : une
 * entrée sans aucun bruit, ou le traitement du navigateur, en produit aussi ; un vrai micro garde d'ordinaire un bruit
 * de fond (non vérifié).
 */
export const MUTED_RUN_SECONDS = 3;
export const SILENCE_ALERT_SECONDS = 5;

/**
 * Compte, au fil des paquets du micro, les échantillons des suites de zéros exacts d'au moins minRun échantillons : une
 * suite est comptée en entier dès qu'elle atteint le seuil, puis échantillon par échantillon. Une seule boucle sur le
 * paquet reçu, sans copie.
 */
export class ZeroRuns {
  /** échantillons muets comptés jusqu'ici */
  samples = 0;
  private run = 0;
  /** Durée en échantillons de la plage muette à la réécoute, après conversion par toPcm16. */
  private pcmRun = 0;
  get current(): number {
    return this.run;
  }
  private readonly minRun: number;
  constructor(minRun: number) {
    this.minRun = minRun;
  }
  /** Nombre d’échantillons depuis le début du silence relisible si le seuil est franchi dans ce paquet. */
  add(pcm: Float32Array, alertAt = Infinity): number {
    let crossing = 0;
    const min = this.minRun;
    let run = this.run;
    let pcmRun = this.pcmRun;
    let samples = this.samples;
    for (let i = 0; i < pcm.length; i++) {
      // Un résidu inférieur à une unité PCM disparaît du fichier. Il ne déclenche jamais l’alerte.
      pcmRun = Math.abs(pcm[i]) * 0x7fff < 1 ? pcmRun + 1 : 0;
      if (pcm[i] !== 0) run = 0;
      else if (++run > min) samples++;
      else if (run === min) samples += min;
      if (run === alertAt) crossing = pcmRun + pcm.length - i - 1;
    }
    this.run = run;
    this.pcmRun = pcmRun;
    this.samples = samples;
    return crossing;
  }
}

/** Au-delà, le journal ne grandit plus : une écriture toutes les 5 s, cela fait près de 7 h. */
export const MAX_TRACE_EVENTS = 5000;

/**
 * Les repères ordinaires s'arrêtent trois places avant le plafond (#21) : restent l'entrée de l'écriture en route (une
 * écriture à la fois), le repère « journal plein » et le repère d'arrêt. Ainsi une écriture réussie garde son entrée,
 * l'arrêt est toujours noté et le journal ne dépasse jamais MAX_TRACE_EVENTS.
 */
export const TRACE_NOTE_LIMIT = MAX_TRACE_EVENTS - 3;

/**
 * Un passage à l'arrière-plan, de « hidden » jusqu'au retour (« visible »), jusqu'à l'arrêt s'il vient avant le retour,
 * sinon jusqu'à la dernière entrée du journal : l'app a pu être arrêtée par le système, la durée est alors un minimum.
 */
export type Absence = {
  from: number;
  /** le retour ou l'arrêt ; null sans l'un ni l'autre */
  to: number | null;
  until: "return" | "stop" | "none";
  /** durée à l'horloge (un minimum si until vaut none), et audio que le micro n'a pas livré pendant cette durée
   * (inconnu si until vaut none : on ne sait pas jusqu'où l'absence a duré) */
  seconds: number;
  missedAudio: number | null;
  /** l'écriture tentée au départ a réussi */
  departureSaved: boolean;
  /** écritures réussies pendant l'absence, hors écriture du départ */
  saves: number;
  /** énoncés transcrits après le départ et sauvegardés avant le retour (jusqu'à l'arrêt : acquis avant l'arrêt et écrits
   * par lui) ; audio sauvegardé pendant l'absence */
  segmentsSaved: number;
  audioSaved: number;
  /** au retour, secondes d'audio reçu pas encore dans le texte sauvegardé ; null sans retour ou sans sauvegarde */
  lagAtReturn: number | null;
  /** audio reçu pendant l'absence en suites de zéros exacts (#27), une suite est comptée en entier dès qu'elle atteint le
   * seuil, si bien qu'une suite commencée jusqu'à 3 s avant le départ est comptée dans l'absence ; null si le journal ne
   * le mesure pas */
  mutedAudio: number | null;
};

export type Delays = { count: number; median: number | null; p95: number | null };

export type TraceSummary = {
  absences: Absence[];
  /** délai parole -> texte sauvegardé, selon que l'énoncé est entré dans le stockage au premier plan ou à l'arrière-plan */
  present: Delays;
  away: Delays;
  /** énoncés qu'aucune écriture notée ne couvre (journal tronqué, app arrêtée avant d'écrire), ou dont la fin de parole
   * tombe entre deux entrées où l'horloge et l'audio reçu divergent (capture suspendue ou audio livré d'un coup) */
  undated: number;
  /** énoncés transcrits par le rattrapage de l'arrêt : ni du direct ni de l'arrière-plan, sans délai */
  atStop: number;
  /** énoncés transcrits en direct mais écrits seulement par l'arrêt : sans délai (l'arrêt n'est pas une écriture du direct) */
  savedAtStop: number;
  /** journal de la première livraison (sans version) : rattrapage et écriture du départ n'y sont pas distingués */
  legacy: boolean;
  /** le journal note l'audio muet (version 3 ou plus) ; sinon les deux chiffres suivants sont null */
  mutedMeasured: boolean;
  /** audio muet du morceau, jusqu'à l'arrêt ; et la part hors des absences (premier plan) */
  mutedAudio: number | null;
  foregroundMuted: number | null;
  /** du premier événement à l'arrêt (sinon au dernier événement) : durée à l'horloge moins audio reçu du micro */
  missedAudio: number;
  truncated: boolean;
};

/** Ce que le résumé lit d'un morceau (voir Piece dans sessions.ts). */
export type TracedPiece = Pick<Piece, "backup" | "backupState" | "startedAt" | "trace"> & {
  state?: string;
  segments: { end: number }[];
};

const isSave = (event: TraceEvent): event is TraceSave => event.kind === "save";

/** Le centile p (rang le plus proche) de valeurs déjà triées. */
const percentile = (sorted: number[], p: number): number | null => (sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : null);

function delays(values: number[]): Delays {
  const sorted = [...values].sort((a, b) => a - b);
  return { count: sorted.length, median: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

/** Au-delà de cet écart entre l'horloge et l'audio reçu, deux entrées ne se relient plus par interpolation. */
const GAP_SECONDS = 1;

/**
 * L'heure à laquelle le micro avait livré `position` secondes d'audio, par interpolation entre les entrées ; null
 * au-delà, ou si l'horloge et l'audio reçu divergent entre les deux entrées (capture suspendue sans événement, ou audio
 * livré d'un coup au réveil) : l'heure de la parole y est inconnue.
 */
function heardAt(trace: TraceEvent[], position: number): number | null {
  const index = trace.findIndex((event) => event.heard >= position);
  if (index < 0) return null;
  const next = trace[index];
  const previous = trace[index - 1];
  if (!previous || next.heard === previous.heard) return next.t;
  if (Math.abs((next.t - previous.t) / 1000 - (next.heard - previous.heard)) > GAP_SECONDS) return null;
  return previous.t + ((position - previous.heard) / (next.heard - previous.heard)) * (next.t - previous.t);
}

/** Le journal par ordre d'heure : une écriture partie avant un événement peut finir après lui. */
/** Un journal stocké abîmé (pas un tableau) est lu comme absent. */
export const traceOf = (piece: TracedPiece): TraceEvent[] => (Array.isArray(piece.trace) ? piece.trace : []);

const ordered = (piece: TracedPiece): TraceEvent[] => [...traceOf(piece)].sort((a, b) => a.t - b.t);

/** Une perte de plus d’une seconde, une absence non close ou des zéros mesurés justifient une vérification. */
export function needsReview(missed: number | null, muted: number | null): boolean {
  return missed === null || missed > 1 || (muted ?? 0) > 0;
}

// La validation est connue à l’écriture suivante. Les anciens journaux ne donnent que le début.
const savedAt = (save: TraceSave): number => save.committed ?? save.t;

export function summarizeTrace(piece: TracedPiece): TraceSummary {
  const trace = ordered(piece);
  const saves = trace.filter(isSave);
  const lastSaveBefore = (t: number): TraceSave | undefined => saves.findLast((save) => savedAt(save) <= t);
  // l'arrêt clôt la capture : ce qui est écrit ensuite vient du rattrapage, jamais du direct
  const stop = trace.find((event) => event.kind === "stop");
  const start = trace.find((event) => event.kind === "start");
  const mutedMeasured = !!start && "version" in start && (start.version ?? 0) >= MUTED_VERSION;
  const mutedOf = (event: TraceEvent): number => event.muted ?? 0;

  const absences: Absence[] = [];
  let left: TraceMark | null = null;
  const close = (back: TraceEvent | null) => {
    if (!left) return;
    const start = left;
    left = null;
    if (stop && stop.t <= start.t) return; // parti pendant le rattrapage : la capture était déjà finie
    const until = back && (!stop || back.t <= stop.t) ? "return" : stop ? "stop" : "none";
    const end = until === "return" ? back! : until === "stop" ? stop! : trace.at(-1)!;
    const during = saves.filter((save) => !save.departure && save.t > start.t && savedAt(save) <= end.t);
    // l'écriture du départ part après les écritures en route : elle peut finir après un retour rapide, jamais après
    // le départ suivant
    const next = trace.find((event) => event.kind === "hidden" && event.t > start.t);
    const departed = saves.some((save) => save.departure === true && save.t >= start.t && (!next || save.t < next.t));
    // Le départ peut écrire la fin d’une tranche antérieure, puis sa fiche seule.
    // Les deux portent le même cumul. Ne créditer que les incréments des écritures ordinaires.
    const before = saves.findLast((save) => save.t <= start.t ||
      (save.departure && save.t >= start.t && save.t <= end.t && (!next || save.t < next.t)));
    const last = during.at(-1);
    // jusqu'à l'arrêt : les énoncés acquis en direct avant lui sont écrits par lui, s'il a pu écrire
    const acquired = until === "stop" && saves.some((save) => save.t > end.t && save.segments >= end.segments) ? end.segments : (last?.segments ?? start.segments);
    const seconds = Math.max(0, end.t - start.t) / 1000;
    const atReturn = until === "return" ? lastSaveBefore(end.t) : undefined;
    absences.push({
      from: start.t,
      to: until === "none" ? null : end.t,
      until,
      seconds,
      missedAudio: until === "none" ? null : Math.max(0, seconds - (end.heard - start.heard)),
      departureSaved: departed,
      saves: during.length,
      // un énoncé acquis avant le départ mais écrit après ne prouve pas que la transcription a continué
      segmentsSaved: Math.max(0, acquired - start.segments),
      audioSaved: last ? Math.max(0, last.saved - (before?.saved ?? 0)) : 0,
      lagAtReturn: atReturn ? end.heard - atReturn.transcribed : null,
      mutedAudio: mutedMeasured ? Math.max(0, mutedOf(end) - mutedOf(start)) : null,
    });
  };
  for (const event of trace) {
    if (event.kind === "hidden" && !left) left = event as TraceMark;
    else if (event.kind === "visible") close(event);
  }
  close(null);

  // un énoncé est sauvegardé à la première écriture qui le compte ; son délai court depuis la fin de sa parole ;
  // ceux que le moteur n'avait pas encore acquis à l'arrêt viennent du rattrapage
  const present: number[] = [];
  const away: number[] = [];
  let undated = 0;
  let atStop = 0;
  let savedAtStop = 0;
  piece.segments.forEach((segment, index) => {
    if (stop && index >= stop.segments) {
      atStop++;
      return;
    }
    const save = saves.find((candidate) => candidate.segments > index);
    if (stop && save && save.t > stop.t) {
      savedAtStop++;
      return;
    }
    const spoken = heardAt(trace, segment.end);
    if (!save || spoken === null) {
      undated++;
      return;
    }
    const hidden = absences.some((absence) => save.t > absence.from && (absence.to === null || savedAt(save) <= absence.to) && !save.departure);
    // jusqu'à la réussite de l'écriture quand elle est connue (#22) : un stockage lent allonge le délai
    (hidden ? away : present).push((savedAt(save) - spoken) / 1000);
  });

  const first = trace[0];
  const final = stop ?? trace.at(-1);
  const mutedAudio = mutedMeasured && first && final ? Math.max(0, mutedOf(final) - mutedOf(first)) : null;
  const mutedAway = absences.reduce((sum, absence) => sum + (absence.mutedAudio ?? 0), 0);
  return {
    absences,
    present: delays(present),
    away: delays(away),
    undated,
    atStop,
    savedAtStop,
    legacy: trace.length > 0 && !trace.some((event) => event.kind === "start" && "version" in event && event.version !== undefined),
    mutedMeasured,
    mutedAudio,
    foregroundMuted: mutedAudio === null ? null : Math.max(0, mutedAudio - mutedAway),
    missedAudio: first && final ? Math.max(0, (final.t - first.t) / 1000 - (final.heard - first.heard)) : 0,
    // le repère « journal plein » le dit ; un journal plus ancien, sans ce repère, est tronqué s'il atteint le plafond
    truncated: trace.some((event) => event.kind === "full") || trace.length >= MAX_TRACE_EVENTS,
  };
}

const KIND_LABELS: Record<TraceKind, string> = {
  start: "début de la capture",
  hidden: "arrière-plan",
  visible: "premier plan",
  freeze: "page gelée",
  resume: "page relancée",
  mute: "micro muet",
  unmute: "micro revenu",
  ended: "micro coupé",
  stalled: "plus d'audio",
  flow: "audio reçu à nouveau",
  silence: "silence numérique prolongé",
  signal: "retour du signal",
  cut: "morceau clos",
  stop: "arrêt",
  full: "journal plein",
};

const STATE_LINES: Record<string, string> = {
  recording: "Morceau resté « en cours » : l'app a été fermée ou arrêtée par le système sans arrêt demandé ; le journal s'arrête à la dernière écriture",
  interrupted: "Morceau interrompu sans arrêt demandé (micro coupé, plus d'audio ou sauvegarde impossible)",
};

const KILLED_LINE = "Morceau clos à la réouverture : l'app a été arrêtée par le système pendant l'enregistrement, sans arrêt demandé ; le journal s'arrête à la dernière écriture";

const seconds = (value: number | null): string => (value === null ? "inconnu" : `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`);
/** Un compte accordé : 0 et 1 au singulier, comme en français. */
const count = (value: number, one: string, many: string): string => `${value} ${value > 1 ? many : one}`;
const clockTime = (t: number): string => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const delayLine = (label: string, value: Delays): string =>
  value.count ? `${label} : médiane ${seconds(value.median)}, 95e centile ${seconds(value.p95)} (${count(value.count, "énoncé", "énoncés")})` : `${label} : aucun énoncé`;

/** Le journal en clair, à coller dans le ticket : le résumé, les événements, puis les données brutes. */
/**
 * recordingElsewhere : un onglet ou une fenêtre de l'app tient le verrou d'enregistrement (#23). Le verrou ne dit pas
 * quelle séance : la page lit la séance au journal le plus récent, et seul son dernier morceau peut être en cours.
 */
export type ReportOptions = { compact?: boolean; recordingElsewhere?: boolean | null };

const MUTED_UNMEASURED = "Journal d'une version qui ne mesure pas l'audio muet : une absence où le système a livré du silence (micro rendu muet par Android) y passe pour captée ; compter les repères";
const MUTED_HINT = `Audio muet : suites d'au moins ${MUTED_RUN_SECONDS} s d'échantillons exactement nuls. C'est un indice d'un micro rendu muet par le système, pas une preuve : une entrée sans aucun bruit en produit aussi. Compter les repères avant toute conclusion`;

const ELSEWHERE_LINE = "Morceau en cours d'enregistrement dans un autre onglet ou une autre fenêtre de l'app : le journal s'arrête à la dernière écriture";

export function traceReport(piece: TracedPiece, options: ReportOptions = {}): string[] {
  const summary = summarizeTrace(piece);
  const trace = ordered(piece);
  const muted = summary.mutedAudio === null ? "audio muet non mesuré" : `audio muet (zéros exacts) ${seconds(summary.mutedAudio)}`;
  const time = (t: number) => options.compact ? clock((t - piece.startedAt) / 1000) : clockTime(t);
  const lines = [`${options.compact ? "Direct" : "Morceau commencé à " + time(piece.startedAt)}, audio non capté ${seconds(summary.missedAudio)}, ${muted}`];
  if (piece.backup) lines.push(`Copie de secours : ${piece.backup.count} fragments, ${piece.backup.bytes} octets. Les durées et les silences mesurés concernent le direct. Vérifier la copie à l’écoute.`);
  const warning = piece.state === "recording" ? "" : backupWarning(piece);
  if (warning) lines.push(warning);
  if (!summary.mutedMeasured) lines.push(MUTED_UNMEASURED);
  else if (summary.mutedAudio) lines.push(MUTED_HINT);
  if (summary.legacy) lines.push("Journal d'une version antérieure de l'app : le rattrapage de l'arrêt et l'écriture du départ n'y sont pas distingués, ses chiffres peuvent les compter comme du direct");
  // interrompu sans repère d'arrêt : l'arrêt n'a pas tourné, c'est la réouverture qui a clos le morceau
  // un journal plein qui l'a noté garde une place pour l'arrêt (#21) : seul un journal tronqué plus ancien a pu le perdre
  const full = trace.find((event) => event.kind === "full");
  const killed = piece.state === "interrupted" && !summary.legacy && (!summary.truncated || !!full) && !trace.some((event) => event.kind === "stop");
  if (killed) lines.push(KILLED_LINE);
  else if (piece.state === "recording" && options.recordingElsewhere === null) lines.push("État de l’enregistrement inconnu : le journal s’arrête à la dernière écriture.");
  else if (piece.state === "recording" && options.recordingElsewhere) lines.push(ELSEWHERE_LINE);
  else if (piece.state && STATE_LINES[piece.state]) lines.push(STATE_LINES[piece.state]);
  if (full) lines.push(`Journal plein à ${time(full.t)} : la suite des événements n'est pas notée ; les écritures en route et l'arrêt le sont`);
  else if (summary.truncated) lines.push(`Journal tronqué à ${MAX_TRACE_EVENTS} entrées : la suite du morceau n'est pas notée`);
  if (summary.absences.some((a) => trace.some((e) => isSave(e) && !e.departure &&
      e.committed === undefined && e.t > a.from && (a.to === null || e.t <= a.to)))) {
    lines.push("Heure de validation inconnue pour certaines écritures. Leur attribution à l’absence est estimée.");
  }
  if (!summary.absences.length) lines.push("Aucun passage à l'arrière-plan");
  summary.absences.forEach((absence, index) => {
    const duration = absence.until === "none" ? `durée inconnue (au moins ${seconds(absence.seconds)})` : absence.until === "stop" ? `${seconds(absence.seconds)} jusqu'à l'arrêt` : seconds(absence.seconds);
    const back = {
      return: `retard du texte au retour ${seconds(absence.lagAtReturn)}`,
      stop: "arrêt avant le retour : le rattrapage de l'arrêt n'est pas compté",
      none: "ni retour ni arrêt notés : l'app a pu être arrêtée par le système",
    }[absence.until];
    const mute = absence.mutedAudio === null ? "audio muet non mesuré" : `audio muet (zéros exacts) ${seconds(absence.mutedAudio)}`;
    // l'audio muet est reçu et sauvegardé comme le reste : sans cette réserve, l'absence passerait pour captée
    const doubt = absence.mutedAudio ? ` ; capture non prouvée : ${seconds(absence.mutedAudio)} d'audio muet, la parole de cette durée a pu être perdue` : "";
    lines.push(`Absence ${index + 1} à ${time(absence.from)} : ${duration}, audio non capté ${seconds(absence.missedAudio)}, ${mute}, ${absence.departureSaved ? "départ écrit" : "départ non écrit"}, ${count(absence.saves, "sauvegarde", "sauvegardes")}, ${count(absence.segmentsSaved, "énoncé transcrit", "énoncés transcrits")} et ${seconds(absence.audioSaved)} d'audio sauvegardés pendant l'absence ; ${back}${doubt}`);
  });
  if (summary.foregroundMuted !== null) lines.push(`Premier plan : audio muet (zéros exacts) ${seconds(summary.foregroundMuted)}${summary.foregroundMuted ? " (indice seulement : une entrée sans bruit en produit aussi)" : ""}`);
  lines.push(delayLine("Délai parole -> texte sauvegardé, premier plan", summary.present));
  lines.push(delayLine("Délai parole -> texte sauvegardé, arrière-plan", summary.away));
  if (summary.savedAtStop) lines.push(`Énoncés transcrits en direct mais écrits seulement à l'arrêt : ${summary.savedAtStop} (sans délai)`);
  if (summary.atStop) lines.push(`Énoncés transcrits au rattrapage de l'arrêt : ${summary.atStop} (ni direct ni arrière-plan)`);
  if (summary.undated) lines.push(`Énoncés non datés : ${summary.undated} (journal incomplet, ou capture suspendue ou reprise d'un coup autour de leur fin)`);
  const events = trace.filter((event) => !isSave(event));
  lines.push(`Événements : ${events.length ? events.map((event) => `${time(event.t)} ${KIND_LABELS[event.kind as TraceKind]}`).join(", ") : "aucun"}`);
  if (!options.compact) lines.push(`Données brutes : ${JSON.stringify({ startedAt: piece.startedAt, state: piece.state, segmentEnds: piece.segments.map((segment) => segment.end), trace })}`);
  return lines;
}

// depuis #22, le repère de début part avec l'écriture initiale : seul un morceau d'une version antérieure en est privé
const UNTRACED = "sans journal d'essai (enregistré par une version antérieure de l'app)";

/** Le message d'une erreur quelconque, même null ou sans message (certaines erreurs d'IndexedDB). */
export const messageOf = (error: unknown): string => (error as Error | null)?.message ?? String(error);

/**
 * Les morceaux d'une séance, chacun sous son titre : son rang dans la séance, qu'il ait un journal ou non. Un journal
 * illisible est dit tel quel, sans empêcher de lire les autres morceaux (#23).
 */
export function piecesTraceReport(pieces: TracedPiece[], options: ReportOptions = {}): string[] {
  return pieces.flatMap((piece, index) => {
    const title = `Morceau ${index + 1} sur ${pieces.length}`;
    // un journal stocké qui n'est pas une liste est abîmé, pas absent
    if (piece.trace != null && !Array.isArray(piece.trace)) return [`${title} : journal illisible (format inattendu)`];
    if (!traceOf(piece).length) return [`${title} : ${UNTRACED}`];
    // seul le dernier morceau peut être en cours ailleurs : un enregistrement ne reprend qu'en ajoutant un morceau
    const own = index === pieces.length - 1 ? options : { ...options, recordingElsewhere: false };
    try {
      return [title, ...traceReport(piece, own)];
    } catch (error) {
      return [`${title} : journal illisible (${messageOf(error)})`];
    }
  });
}
