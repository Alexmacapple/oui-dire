// Le modèle de données des séances, sans stockage ni interface : types, état dérivé, texte, migration.
// Vocabulaire de la spec : une séance est faite de morceaux ; un morceau est un enregistrement continu entre
// un démarrage et une coupure ou un arrêt.
import type { TraceEvent } from "./trace.ts";

/** La version du format des séances stockées. Tout changement de format ajoute une migration ci-dessous. */
export const SCHEMA_VERSION = 1;

export type PieceState = "recording" | "done" | "interrupted";
export type SessionState = "recording" | "interrupted" | "done";

/** Un énoncé transcrit, en secondes depuis le début de son morceau. */
export type TextSegment = {
  start: number;
  end: number;
  text: string;
  /** le numéro du locuteur (1, 2…), une fois les voix distinguées pour la séance */
  speaker?: number;
};

export type Piece = {
  id: string;
  /** dates en millisecondes (Date.now()) ; endedAt est la dernière sauvegarde tant que le morceau n'est pas clos */
  startedAt: number;
  endedAt: number;
  state: PieceState;
  /** secondes d'audio sauvegardées, et nombre de tranches qui les portent */
  savedSeconds: number;
  slices: number;
  /** l'audio a été supprimé par l'utilisateur : le texte reste */
  audioDeleted: boolean;
  /** secondes d'audio dont la transcription est acquise : le reste est l'arriéré à rattraper */
  transcribedSeconds: number;
  segments: TextSegment[];
  /** le journal d'essai de l'arrière-plan (issue #20) : heures et compteurs, ni audio ni texte ; absent des anciens morceaux */
  trace?: TraceEvent[];
  /** Indépendant du nombre de fragments. Sans état, une ancienne copie reste vérifiable à l’écoute. */
  backupState?: "pending" | "failed" | "finalized";
  /** Copie facultative, dans le conteneur du navigateur. Les anciens morceaux n’en ont pas. */
  backup?: { type: string; count: number; bytes: number };
};

export type Session = {
  schema: number;
  id: string;
  createdAt: number;
  language: string;
  /** identification des locuteurs demandée pour cette séance, et les noms qu'on leur a donnés */
  speakers: boolean;
  speakerNames: Record<string, string>;
  /** le nom du fichier dont vient l'audio, pour une séance importée (absent pour un enregistrement) */
  importedFrom?: string;
  pieces: Piece[];
};

/** L'état d'une séance, dérivé de ses morceaux : en cours si l'un l'est, sinon interrompue si le dernier l'est. */
export function sessionState(session: Session): SessionState {
  if (session.pieces.some((piece) => piece.state === "recording")) return "recording";
  if (session.pieces.at(-1)?.state === "interrupted") return "interrupted";
  return "done";
}

/** Octets d'audio par seconde enregistrée : PCM 16 bits mono à 16 kHz (voir docs/adr/0001-format-audio.md). */
export const AUDIO_BYTES_PER_SECOND = 32_000;

export const pieceHasDirectAudio = (piece: Piece) => !piece.audioDeleted && piece.slices > 0;

/** La séance a-t-elle encore du son sur la piste directe ? */
export function hasDirectAudio(session: Session): boolean {
  return session.pieces.some(pieceHasDirectAudio);
}

/** Un conteneur finalisé peut contenir du silence. Seule la fin de l’écriture est attestée. */
export function backupWarning(piece: Partial<Pick<Piece, "backup" | "backupState" | "audioDeleted">>): string {
  if (piece.audioDeleted || piece.backupState === "finalized") return "";
  if (piece.backup && !piece.backupState) return "Ancienne copie de secours. Fin de l’enregistrement à vérifier à l’écoute.";
  if (!piece.backupState) return "";
  return piece.backup
    ? "Copie de secours incomplète. Une partie du son peut encore être écoutée. Vérifier aussi le direct."
    : "Aucune copie de secours enregistrée. Vérifier le direct.";
}

/** L'espace occupé par l'audio d'une séance, en octets. */
export function audioBytes(session: Session): number {
  return session.pieces.reduce((total, piece) => total + (piece.backup?.bytes ?? 0) + (pieceHasDirectAudio(piece) ? Math.round(piece.savedSeconds * AUDIO_BYTES_PER_SECOND) : 0), 0);
}

/** L'espace occupé par une séance, en octets : son audio et sa fiche (le texte). */
export function sessionBytes(session: Session): number {
  return audioBytes(session) + new TextEncoder().encode(JSON.stringify(session)).length;
}

/** Retire l'audio d'une séance, sur place : le texte et les durées restent, la réécoute n'est plus possible. */
export function dropAudio(session: Session): void {
  for (const piece of session.pieces) {
    delete piece.backup;
    delete piece.backupState;
    piece.audioDeleted = true;
    piece.slices = 0;
  }
}

/** La durée enregistrée d'une séance, en secondes, tous morceaux confondus. */
export function sessionSeconds(session: Session): number {
  return session.pieces.reduce((total, piece) => total + piece.savedSeconds, 0);
}

/**
 * En dessous, un reste d'audio non transcrit n'est pas un arriéré : c'est l'arrondi d'une trame, et le modèle,
 * à qui l'on donnerait ces quelques centièmes de seconde, y inventerait une phrase (constaté : 63 ms de silence
 * rendus « On ne peut pas dire non plus. »). Un énoncé dure au moins un quart de seconde.
 */
export const NEGLIGIBLE_BACKLOG_SECONDS = 0.5;

/** Un morceau a-t-il de l'audio sauvegardé qui reste à transcrire ? */
export function pieceBacklogSeconds(piece: Piece): number {
  const late = piece.audioDeleted ? 0 : piece.savedSeconds - piece.transcribedSeconds;
  return late > NEGLIGIBLE_BACKLOG_SECONDS ? late : 0;
}

/** Les secondes d'audio sauvegardées qui ne sont pas encore transcrites. */
export function backlogSeconds(session: Session): number {
  return session.pieces.reduce((total, piece) => total + pieceBacklogSeconds(piece), 0);
}

const pieceText = (piece: Piece) => piece.segments.map((segment) => segment.text.trim()).filter(Boolean).join(" ");

/** Le début d'un texte, coupé à la fin d'un mot, suivi de « … » s'il a été coupé. */
function clip(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length).replace(/\s+\S*$/, "")}…`;
}

/** Le début du texte d'une séance, pour la liste. */
export function sessionExcerpt(session: Session, length = 160): string {
  return clip(session.pieces.map(pieceText).filter(Boolean).join(" "), length);
}

/** Ce qui se lit d'une séance, dans l'ordre : le texte de chaque morceau, et une coupure entre deux morceaux. */
export type SessionBlock = { kind: "text"; text: string; pieceId: string; speaker?: number } | { kind: "break"; from: number; to: number };

/** Le nom d'un locuteur : celui qu'on lui a donné, sinon « Locuteur 1 », « Locuteur 2 »… */
export function speakerName(session: Session, speaker: number): string {
  return session.speakerNames[speaker]?.trim() || `Locuteur ${speaker}`;
}

/** Les numéros des locuteurs d'une séance, dans l'ordre. */
export function sessionSpeakers(session: Session): number[] {
  const found = new Set<number>();
  for (const piece of session.pieces) for (const segment of piece.segments) if (segment.speaker !== undefined && segment.text.trim()) found.add(segment.speaker);
  return [...found].sort((a, b) => a - b);
}

/** Les morceaux dont les voix peuvent être écoutées : leur audio est gardé et ils ont du texte. */
export function speakerPieces(session: Session): Piece[] {
  return session.pieces.filter((piece) => pieceHasDirectAudio(piece) && piece.segments.length > 0);
}

/** Le nombre d'énoncés que l'identification écoutera : ceux des morceaux traités, pas ceux sans audio. */
export function speakerWork(session: Session): number {
  return speakerPieces(session).reduce((count, piece) => count + piece.segments.length, 0);
}

/** Les voix ont été distinguées, mais un énoncé écoutable n'a pas de locuteur (texte ajouté par une reprise). */
export function speakersMissing(session: Session): boolean {
  return session.speakers && speakerPieces(session).some((piece) => piece.segments.some((segment) => segment.text.trim() !== "" && segment.speaker === undefined));
}

/** Le locuteur trouvé pour chaque énoncé d'un morceau, dans l'ordre, avec le début de l'énoncé écouté. */
export type FoundSpeakers = Map<string, { start: number; speaker: number }[]>;

/**
 * Inscrit dans une fiche les locuteurs trouvés, sur place. Les morceaux traités perdent d'abord tous leurs anciens
 * numéros : aucun ne survit à une nouvelle identification. La fiche a pu changer pendant le calcul : un numéro ne
 * va qu'à l'énoncé pour lequel il a été trouvé.
 */
export function applySpeakers(stored: Session, found: FoundSpeakers): void {
  stored.speakers = true;
  for (const piece of stored.pieces) {
    const labels = found.get(piece.id);
    if (!labels) continue;
    piece.segments.forEach((segment, index) => {
      delete segment.speaker;
      if (labels[index]?.start === segment.start) segment.speaker = labels[index].speaker;
    });
  }
}

/** Ce que la section des locuteurs montre pour une séance. */
export type SpeakersControls = {
  hint: string;
  /** le bouton « Identifier les locuteurs » */
  identify: "hidden" | "disabled" | "enabled";
  /** les champs de renommage et « Ne plus afficher les locuteurs » */
  names: boolean;
  /** « Afficher les locuteurs » : des voix ont été trouvées puis masquées ; les réafficher ne demande pas l'audio */
  show: boolean;
  /** la barre de progression du calcul */
  working: boolean;
};

/**
 * ready : le moteur est chargé. identifying : l'id de la séance dont les voix sont en cours d'identification dans
 * cet onglet, ou null. Une identification qui tourne pour une autre séance ne change rien à celle-ci.
 */
export function speakersControls(session: Session, ready: boolean, identifying: string | null): SpeakersControls {
  const here = identifying === session.id;
  const recording = sessionState(session) === "recording";
  const late = backlogSeconds(session) > 0;
  const missing = speakersMissing(session);
  const shown = session.speakers;
  const possible = hasDirectAudio(session) && !late && ready && !recording && !here;
  const hidden = !shown && sessionSpeakers(session).length > 0;
  const hint = here
    ? "Écoute des voix en cours. La reprise de l'enregistrement attend la fin."
    : recording
      ? "Cette séance est en cours d'enregistrement dans un autre onglet ou une autre fenêtre de l'app : les locuteurs se règlent après l'arrêt."
      : shown && !missing
        ? "Chaque paragraphe du texte porte le nom de la voix qui le dit. Un nom donné ici le remplace partout, y compris dans le texte copié ou partagé."
        : !hasDirectAudio(session)
          ? hidden
            ? "L'audio de cette séance a été supprimé : les voix ne peuvent plus être distinguées de nouveau, mais celles déjà trouvées peuvent être réaffichées."
            : "L'audio de cette séance a été supprimé : les voix ne peuvent plus être distinguées."
          : late
            ? "Disponible quand tout l'audio de la séance sera transcrit."
            : missing
              ? "Une partie du texte, ajoutée depuis la dernière identification, n'a pas de locuteur. « Identifier les locuteurs » écoute de nouveau toute la séance : vérifiez ensuite les noms donnés."
              : "L'app peut distinguer les voix de cette séance et découper le texte en « Locuteur 1 », « Locuteur 2 »…, à renommer ensuite. Cela demande l'audio de la séance.";
  return {
    hint,
    identify: shown && !missing && !here ? "hidden" : possible ? "enabled" : "disabled",
    names: shown && !recording,
    show: hidden && !recording && !here,
    working: here,
  };
}

/** Ce que dit une voix, pour la reconnaître avant de la nommer : le début de son premier paragraphe et leur nombre. */
export type SpeakerSample = { speaker: number; excerpt: string; paragraphs: number };

/** Un extrait par locuteur de la séance, dans l'ordre des numéros. length borne l'extrait, en caractères. */
export function speakerSamples(session: Session, length = 80): SpeakerSample[] {
  const found = new Map<number, { first: string; paragraphs: number }>();
  for (const piece of session.pieces) {
    for (const { text, speaker } of pieceParagraphs(piece, true)) {
      if (speaker === undefined) continue;
      const seen = found.get(speaker);
      if (seen) seen.paragraphs++;
      else found.set(speaker, { first: text, paragraphs: 1 });
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([speaker, { first, paragraphs }]) => ({ speaker, excerpt: clip(first, length), paragraphs }));
}

/** La phrase qui décrit un extrait sous le champ du nom : « 2 paragraphes, dont : « Bonjour à tous. » ». */
export function speakerSampleText({ excerpt, paragraphs }: SpeakerSample): string {
  const count = paragraphs > 1 ? `${paragraphs} paragraphes, dont` : "1 paragraphe";
  return `${count}\u00a0: «\u00a0${excerpt}\u00a0»`;
}

/** Pourquoi la reprise d'une séance a été refusée, d'après sa fiche relue dans le stockage (null : supprimée). */
export function resumeRefusal(fresh: Session | null): string {
  if (!fresh) return "Cette séance n'existe plus sur ce téléphone : elle a été supprimée dans un autre onglet ou une autre fenêtre de l'app.";
  // l'enregistreur refuse aussi une séance interrompue qui garde de l'arriéré : il se transcrit d'abord (T-03)
  if (sessionState(fresh) === "interrupted" && backlogSeconds(fresh) > 0) {
    return "Il reste de l'audio à transcrire dans cette séance : la reprise de l'enregistrement sera proposée une fois sa transcription finie. Son écran vient d'être mis à jour.";
  }
  return "Cette séance a changé dans un autre onglet ou une autre fenêtre de l'app. Son écran vient d'être mis à jour.";
}

/** Une coupure plus ancienne n'est plus proposée à la reprise depuis l'accueil : la réunion est sans doute finie (#28). */
export const RESUME_OFFER_MINUTES = 30;

/**
 * La séance à proposer de reprendre dès l'accueil, en un geste (#28) : la dernière séance active, si elle a été
 * interrompue il y a au plus RESUME_OFFER_MINUTES. Sinon null. `ready` dit si sa reprise est déjà possible : il ne
 * doit plus rester d'audio à transcrire (T-03). Le moteur prêt reste à vérifier par l'appelant.
 */
export function resumeOffer(sessions: Session[], now: number): { session: Session; ready: boolean } | null {
  const lastActivity = (session: Session) => session.pieces.at(-1)?.endedAt ?? -Infinity;
  const latest = sessions.reduce<Session | null>((best, session) => (!best || lastActivity(session) > lastActivity(best) ? session : best), null);
  if (!latest || sessionState(latest) !== "interrupted" || now - lastActivity(latest) > RESUME_OFFER_MINUTES * 60_000) return null;
  return { session: latest, ready: backlogSeconds(latest) === 0 };
}

/** Un silence d'au moins cette durée entre deux énoncés ouvre un nouveau paragraphe. */
export const PARAGRAPH_PAUSE_SECONDS = 2;

/** Le texte d'un morceau en paragraphes : une heure de réunion ne se lit pas d'un seul bloc. */
function pieceParagraphs(piece: Piece, bySpeaker: boolean): { text: string; speaker?: number }[] {
  const paragraphs: { sentences: string[]; speaker?: number }[] = [];
  let previousEnd = -Infinity;
  for (const segment of piece.segments) {
    const text = segment.text.trim();
    if (!text) continue;
    const speaker = bySpeaker ? segment.speaker : undefined;
    // avec les locuteurs, un changement de voix ouvre aussi un paragraphe
    if (segment.start - previousEnd >= PARAGRAPH_PAUSE_SECONDS || paragraphs.length === 0 || speaker !== paragraphs.at(-1)!.speaker) paragraphs.push({ sentences: [], speaker });
    paragraphs.at(-1)!.sentences.push(text);
    previousEnd = segment.end;
  }
  return paragraphs.map(({ sentences, speaker }) => ({ text: sentences.join(" "), ...(speaker === undefined ? {} : { speaker }) }));
}

/** withSpeakers : chaque paragraphe porte son locuteur, si les voix de la séance ont été distinguées. */
export function sessionBlocks(session: Session, withSpeakers = false): SessionBlock[] {
  const blocks: SessionBlock[] = [];
  session.pieces.forEach((piece, index) => {
    if (index > 0) blocks.push({ kind: "break", from: session.pieces[index - 1].endedAt, to: piece.startedAt });
    for (const paragraph of pieceParagraphs(piece, withSpeakers && session.speakers)) blocks.push({ kind: "text", ...paragraph, pieceId: piece.id });
  });
  return blocks;
}

/** Le texte brut d'une séance : ses paragraphes, séparés par une ligne vide. describeBreak écrit le repère d'une coupure. */
export function sessionText(session: Session, describeBreak: (from: number, to: number) => string, withSpeakers = false): string {
  return sessionBlocks(session, withSpeakers)
    .map((block) => {
      if (block.kind === "break") return describeBreak(block.from, block.to);
      return block.speaker === undefined ? block.text : `${speakerName(session, block.speaker)}\u00a0: ${block.text}`;
    })
    .join("\n\n");
}

/** Une séance neuve, avec son premier morceau en cours d'enregistrement. */
export function newSession(id: string, pieceId: string, language: string, now: number): Session {
  return { schema: SCHEMA_VERSION, id, createdAt: now, language, speakers: false, speakerNames: {}, pieces: [newPiece(pieceId, now)] };
}

/** Une séance pour un fichier importé : un seul morceau, clos, dont l'audio reste à écrire puis à transcrire. */
export function importedSession(id: string, pieceId: string, language: string, now: number, fileName: string): Session {
  return { ...newSession(id, pieceId, language, now), importedFrom: fileName, pieces: [{ ...newPiece(pieceId, now), state: "done" }] };
}

export function newPiece(id: string, now: number): Piece {
  return { id, startedAt: now, endedAt: now, state: "recording", savedSeconds: 0, slices: 0, audioDeleted: false, transcribedSeconds: 0, segments: [] };
}

/** Le format 0 : celui du prototype de dictée, avant les morceaux. Jamais publié ; il sert à éprouver la migration. */
type SessionV0 = { schema: 0; id: string; createdAt: number; seconds: number; text: string; language?: string };

/** Les migrations, par version de départ : MIGRATIONS[n] transforme une séance au format n en format n + 1. */
const MIGRATIONS: Record<number, (stored: never) => unknown> = {
  0: (old: SessionV0): Session => ({
    schema: 1,
    id: old.id,
    createdAt: old.createdAt,
    language: old.language ?? "fr",
    speakers: false,
    speakerNames: {},
    pieces: [{
      id: `${old.id}-1`,
      startedAt: old.createdAt,
      endedAt: old.createdAt + old.seconds * 1000,
      state: "done",
      savedSeconds: old.seconds,
      slices: 0,
      audioDeleted: true, // le format 0 ne gardait pas l'audio
      transcribedSeconds: old.seconds,
      segments: old.text ? [{ start: 0, end: old.seconds, text: old.text }] : [],
    }],
  }),
};

/** Une séance stockée vient d'une version plus récente de l'app que celle qui tourne : on n'y touche pas. */
export class NewerSchemaError extends Error {
  constructor(found: number) {
    super(`séance au format ${found}, plus récent que le format ${SCHEMA_VERSION} de cette version de l'app`);
    this.name = "NewerSchemaError";
  }
}

/** Amène une séance stockée au format courant. `migrated` dit s'il faut la réécrire. */
export function migrate(stored: { schema?: number }): { session: Session; migrated: boolean } {
  let current: { schema?: number } = stored;
  const from = current.schema ?? 0;
  if (from > SCHEMA_VERSION) throw new NewerSchemaError(from);
  for (let version = from; version < SCHEMA_VERSION; version++) {
    const step = MIGRATIONS[version];
    if (!step) throw new Error(`aucune migration depuis le format ${version}`);
    current = step(current as never) as { schema?: number };
  }
  // Une fiche illisible reste en base. Les autres doivent rester consultables et exportables.
  const session = current as Session;
  if (!Array.isArray(session.pieces) || session.pieces.some((piece) =>
    !Array.isArray(piece?.segments) || piece.segments.some((segment) => typeof segment?.text !== "string"))) {
    throw new Error("Les morceaux de cette séance sont illisibles.");
  }
  return { session, migrated: from !== SCHEMA_VERSION };
}
