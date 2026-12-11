// Issue #20 : le journal d'essai d'un morceau. Il dit, après coup, si l'enregistrement et la transcription ont continué
// pendant que l'app était à l'arrière-plan : des heures, des durées et des compteurs, jamais d'audio ni de texte.
// L'enregistreur (recorder.ts) le tient ; la page de diagnostic le résume et le copie pour le ticket.
//
// Chaque entrée porte l'heure (t, Date.now()) et l'audio déjà reçu du micro à cette heure (heard, en secondes) : la
// correspondance entre les deux date la parole. Les délais ne partent donc ni de la création du morceau (avant
// l'ouverture du micro) ni d'une horloge qui aurait couru pendant une capture suspendue.

/** Ce qui arrive à la page ou au micro (événements du navigateur), ou le démarrage de la capture. */
export type TraceKind = "start" | "hidden" | "visible" | "freeze" | "resume" | "mute" | "unmute" | "ended" | "stalled" | "cut";

/** segments : énoncés acquis par le moteur à cette heure, sauvegardés ou non. */
export type TraceMark = { t: number; kind: TraceKind; heard: number; segments: number };

/** Une écriture réussie de la fiche (tranche d'audio, ou texte seul) : ce que le stockage garde alors du morceau. */
export type TraceSave = { t: number; kind: "save"; heard: number; saved: number; transcribed: number; segments: number };

export type TraceEvent = TraceMark | TraceSave;

/** Au-delà, le journal ne grandit plus : une écriture toutes les 5 s, cela fait près de 7 h. */
export const MAX_TRACE_EVENTS = 5000;

/** Un passage à l'arrière-plan, de « hidden » à « visible » (to : null si l'app n'est pas revenue avant la fin). */
export type Absence = {
  from: number;
  to: number | null;
  /** durée à l'horloge, et audio que le micro n'a pas livré pendant cette durée */
  seconds: number;
  missedAudio: number;
  /** écritures réussies pendant l'absence */
  saves: number;
  /** énoncés transcrits après le départ et sauvegardés avant le retour ; audio sauvegardé pendant l'absence */
  segmentsSaved: number;
  audioSaved: number;
  /** au retour, secondes d'audio reçu pas encore dans le texte sauvegardé ; null sans retour ou sans sauvegarde */
  lagAtReturn: number | null;
};

export type Delays = { count: number; median: number | null; p95: number | null };

export type TraceSummary = {
  absences: Absence[];
  /** délai parole -> texte sauvegardé, selon que l'énoncé est entré dans le stockage au premier plan ou à l'arrière-plan */
  present: Delays;
  away: Delays;
  /** énoncés qu'aucune écriture notée ne couvre (journal tronqué, ou app arrêtée avant d'écrire) */
  undated: number;
  /** du premier au dernier événement : durée à l'horloge moins audio reçu du micro */
  missedAudio: number;
  truncated: boolean;
};

/** Ce que le résumé lit d'un morceau (voir Piece dans sessions.ts). */
export type TracedPiece = { startedAt: number; state?: string; segments: { end: number }[]; trace?: TraceEvent[] };

const isSave = (event: TraceEvent): event is TraceSave => event.kind === "save";

/** Le centile p (rang le plus proche) de valeurs déjà triées. */
const percentile = (sorted: number[], p: number): number | null => (sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : null);

function delays(values: number[]): Delays {
  const sorted = [...values].sort((a, b) => a - b);
  return { count: sorted.length, median: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) };
}

/** L'heure à laquelle le micro avait livré `position` secondes d'audio, par interpolation entre les entrées ; null au-delà. */
function heardAt(trace: TraceEvent[], position: number): number | null {
  const index = trace.findIndex((event) => event.heard >= position);
  if (index < 0) return null;
  const next = trace[index];
  const previous = trace[index - 1];
  if (!previous || next.heard === previous.heard) return next.t;
  return previous.t + ((position - previous.heard) / (next.heard - previous.heard)) * (next.t - previous.t);
}

/** Le journal par ordre d'heure : une écriture partie avant un événement peut finir après lui. */
const ordered = (piece: TracedPiece): TraceEvent[] => [...(piece.trace ?? [])].sort((a, b) => a.t - b.t);

export function summarizeTrace(piece: TracedPiece): TraceSummary {
  const trace = ordered(piece);
  const saves = trace.filter(isSave);
  const lastSaveBefore = (t: number): TraceSave | undefined => saves.findLast((save) => save.t <= t);

  const absences: Absence[] = [];
  let left: TraceMark | null = null;
  const close = (back: TraceEvent | null) => {
    if (!left) return;
    const start = left;
    const end = back ?? trace.at(-1)!;
    const during = saves.filter((save) => save.t > start.t && save.t <= end.t);
    const before = lastSaveBefore(start.t);
    const last = during.at(-1);
    const seconds = Math.max(0, end.t - start.t) / 1000;
    const atReturn = back ? lastSaveBefore(back.t) : undefined;
    absences.push({
      from: start.t,
      to: back?.t ?? null,
      seconds,
      missedAudio: Math.max(0, seconds - (end.heard - start.heard)),
      saves: during.length,
      // un énoncé acquis avant le départ mais écrit après ne prouve pas que la transcription a continué
      segmentsSaved: last ? Math.max(0, last.segments - start.segments) : 0,
      audioSaved: last ? last.saved - (before?.saved ?? 0) : 0,
      lagAtReturn: back && atReturn ? back.heard - atReturn.transcribed : null,
    });
    left = null;
  };
  for (const event of trace) {
    if (event.kind === "hidden" && !left) left = event as TraceMark;
    else if (event.kind === "visible") close(event);
  }
  close(null);

  // un énoncé est sauvegardé à la première écriture qui le compte ; son délai court depuis la fin de sa parole
  const present: number[] = [];
  const away: number[] = [];
  let undated = 0;
  piece.segments.forEach((segment, index) => {
    const save = saves.find((candidate) => candidate.segments > index);
    const spoken = heardAt(trace, segment.end);
    if (!save || spoken === null) {
      undated++;
      return;
    }
    const hidden = absences.some((absence) => save.t > absence.from && (absence.to === null || save.t <= absence.to));
    (hidden ? away : present).push((save.t - spoken) / 1000);
  });

  const first = trace[0];
  const final = trace.at(-1);
  return {
    absences,
    present: delays(present),
    away: delays(away),
    undated,
    missedAudio: first && final ? Math.max(0, (final.t - first.t) / 1000 - (final.heard - first.heard)) : 0,
    truncated: trace.length >= MAX_TRACE_EVENTS,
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
  cut: "morceau clos",
};

const STATE_LINES: Record<string, string> = {
  recording: "Morceau resté « en cours » : l'app a été fermée ou arrêtée par le système sans arrêt demandé ; le journal s'arrête à la dernière écriture",
  interrupted: "Morceau interrompu sans arrêt demandé (micro coupé, plus d'audio ou sauvegarde impossible)",
};

const seconds = (value: number | null): string => (value === null ? "inconnu" : `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`);
/** Un compte accordé : 0 et 1 au singulier, comme en français. */
const count = (value: number, one: string, many: string): string => `${value} ${value > 1 ? many : one}`;
const clockTime = (t: number): string => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const delayLine = (label: string, value: Delays): string =>
  value.count ? `${label} : médiane ${seconds(value.median)}, 95e centile ${seconds(value.p95)} (${count(value.count, "énoncé", "énoncés")})` : `${label} : aucun énoncé`;

/** Le journal en clair, à coller dans le ticket : le résumé, les événements, puis les données brutes. */
export function traceReport(piece: TracedPiece): string[] {
  const summary = summarizeTrace(piece);
  const trace = ordered(piece);
  const lines = [`Morceau commencé à ${clockTime(piece.startedAt)}, audio non capté ${seconds(summary.missedAudio)}`];
  if (piece.state && STATE_LINES[piece.state]) lines.push(STATE_LINES[piece.state]);
  if (summary.truncated) lines.push(`Journal tronqué à ${MAX_TRACE_EVENTS} entrées : la suite du morceau n'est pas notée`);
  if (!summary.absences.length) lines.push("Aucun passage à l'arrière-plan");
  summary.absences.forEach((absence, index) => {
    const back = absence.to === null ? "pas de retour avant la fin du journal" : `retard du texte au retour ${seconds(absence.lagAtReturn)}`;
    lines.push(`Absence ${index + 1} à ${clockTime(absence.from)} : ${seconds(absence.seconds)}, audio non capté ${seconds(absence.missedAudio)}, ${count(absence.saves, "sauvegarde", "sauvegardes")}, ${count(absence.segmentsSaved, "énoncé transcrit", "énoncés transcrits")} et ${seconds(absence.audioSaved)} d'audio sauvegardés pendant l'absence ; ${back}`);
  });
  lines.push(delayLine("Délai parole -> texte sauvegardé, premier plan", summary.present));
  lines.push(delayLine("Délai parole -> texte sauvegardé, arrière-plan", summary.away));
  if (summary.undated) lines.push(`Énoncés non datés : ${summary.undated}`);
  const events = trace.filter((event) => !isSave(event));
  lines.push(`Événements : ${events.length ? events.map((event) => `${clockTime(event.t)} ${KIND_LABELS[event.kind as TraceKind]}`).join(", ") : "aucun"}`);
  lines.push(`Données brutes : ${JSON.stringify({ startedAt: piece.startedAt, state: piece.state, segmentEnds: piece.segments.map((segment) => segment.end), trace })}`);
  return lines;
}
