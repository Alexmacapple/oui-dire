// Le modèle des séances : état dérivé des morceaux, texte, arriéré, migration de schéma.
import assert from "node:assert/strict";
import { test } from "node:test";
import { audioBytes, backupWarning, backlogSeconds, dropAudio, hasDirectAudio, importedSession, migrate, newPiece, newSession, NewerSchemaError, resumeOffer, resumeRefusal, RESUME_OFFER_MINUTES, SCHEMA_VERSION, sessionBlocks, sessionBytes, sessionExcerpt, sessionSeconds, sessionSpeakers, sessionState, sessionText, speakerName } from "../../src/sessions.ts";
import type { Piece, PieceState, Session } from "../../src/sessions.ts";

const T0 = Date.UTC(2026, 11, 9, 13, 2);

function piece(state: PieceState, overrides: Partial<Piece> = {}): Piece {
  return { ...newPiece("m", T0), state, ...overrides };
}

function session(...pieces: Piece[]): Session {
  return { ...newSession("s", "m", "fr", T0), pieces };
}

test("une séance neuve est au format courant, en cours, en français", () => {
  const fresh = newSession("s", "m", "fr", T0);
  assert.equal(fresh.schema, SCHEMA_VERSION);
  assert.equal(sessionState(fresh), "recording");
  assert.equal(fresh.speakers, false);
});

test("une séance est en cours dès qu'un de ses morceaux l'est", () => {
  assert.equal(sessionState(session(piece("interrupted"), piece("recording"))), "recording");
});

test("une séance est interrompue quand son dernier morceau l'est, et terminée sinon", () => {
  assert.equal(sessionState(session(piece("done"), piece("interrupted"))), "interrupted");
  assert.equal(sessionState(session(piece("interrupted"), piece("done"))), "done");
});

test("la durée d'une séance additionne l'audio sauvegardé de ses morceaux", () => {
  assert.equal(sessionSeconds(session(piece("interrupted", { savedSeconds: 600 }), piece("done", { savedSeconds: 125 }))), 725);
});

test("l'arriéré est l'audio sauvegardé pas encore transcrit, sauf si l'audio est supprimé", () => {
  const late = piece("interrupted", { savedSeconds: 60, transcribedSeconds: 45 });
  assert.equal(backlogSeconds(session(late)), 15);
  assert.equal(backlogSeconds(session({ ...late, audioDeleted: true })), 0);
});

test("un reste de quelques centièmes de seconde n'est pas un arriéré", () => {
  // le modèle inventerait une phrase sur un reste aussi court : il ne doit pas lui être donné
  assert.equal(backlogSeconds(session(piece("interrupted", { savedSeconds: 25.17, transcribedSeconds: 25.11 }))), 0);
  assert.equal(backlogSeconds(session(piece("interrupted", { savedSeconds: 25.17, transcribedSeconds: 24.5 }))), 25.17 - 24.5);
});

test("le texte d'une séance enchaîne ses morceaux avec un repère à chaque coupure", () => {
  const first = piece("interrupted", { id: "a", startedAt: T0, endedAt: T0 + 60_000, segments: [{ start: 0, end: 3, text: "Bonjour. " }, { start: 4, end: 6, text: "On commence." }] });
  const second = piece("done", { id: "b", startedAt: T0 + 360_000, endedAt: T0 + 400_000, segments: [{ start: 0, end: 2, text: "Je reprends." }] });
  assert.deepEqual(sessionBlocks(session(first, second)), [
    { kind: "text", text: "Bonjour. On commence.", pieceId: "a" },
    { kind: "break", from: T0 + 60_000, to: T0 + 360_000 },
    { kind: "text", text: "Je reprends.", pieceId: "b" },
  ]);
});

test("un silence de deux secondes ouvre un nouveau paragraphe, un silence plus court non", () => {
  const spoken = piece("done", { id: "a", segments: [
    { start: 0, end: 3, text: "Premier point." },
    { start: 4.5, end: 6, text: "Il est court." },
    { start: 8, end: 10, text: "Deuxième point." },
  ] });
  assert.deepEqual(sessionBlocks(session(spoken)).map((block) => block.kind === "text" && block.text), ["Premier point. Il est court.", "Deuxième point."]);
});

test("le texte brut sépare les paragraphes d'une ligne vide et écrit le repère des coupures", () => {
  const first = piece("interrupted", { id: "a", endedAt: T0 + 1000, segments: [{ start: 0, end: 1, text: "Avant." }] });
  const second = piece("done", { id: "b", startedAt: T0 + 5000, segments: [{ start: 0, end: 1, text: "Après." }] });
  assert.equal(sessionText(session(first, second), (from, to) => `[coupure de ${(to - from) / 1000} s]`), "Avant.\n\n[coupure de 4 s]\n\nAprès.");
});

test("la coupure reste visible même si le premier morceau n'a pas de texte", () => {
  const blocks = sessionBlocks(session(piece("interrupted"), piece("done", { segments: [{ start: 0, end: 1, text: "Suite." }] })));
  assert.deepEqual(blocks.map((block) => block.kind), ["break", "text"]);
});

test("l'extrait coupe sur un mot entier et signale la coupe", () => {
  const long = session(piece("done", { segments: [{ start: 0, end: 9, text: "Premier point, le calendrier de la refonte du site." }] }));
  assert.equal(sessionExcerpt(long, 30), "Premier point, le calendrier…");
  assert.equal(sessionExcerpt(long, 200), "Premier point, le calendrier de la refonte du site.");
});

test("une séance au format courant n'est pas réécrite", () => {
  const current = session(piece("done"));
  const { session: same, migrated } = migrate(current);
  assert.equal(migrated, false);
  assert.deepEqual(same, current);
});

test("une séance au format 0 est migrée sans perdre son texte ni sa durée", () => {
  const { session: migratedSession, migrated } = migrate({ schema: 0, id: "ancienne", createdAt: T0, seconds: 41, text: "Rappeler l'imprimeur." } as { schema: number });
  assert.equal(migrated, true);
  assert.equal(migratedSession.schema, SCHEMA_VERSION);
  assert.equal(sessionState(migratedSession), "done");
  assert.equal(sessionSeconds(migratedSession), 41);
  assert.equal(sessionExcerpt(migratedSession), "Rappeler l'imprimeur.");
  assert.equal(backlogSeconds(migratedSession), 0);
});

test("une séance d'un format plus récent que l'app est refusée, pas abîmée", () => {
  assert.throws(() => migrate({ schema: SCHEMA_VERSION + 1 }), NewerSchemaError);
});

test("l'espace d'une séance est celui de son audio, à 32 ko par seconde, plus sa fiche", () => {
  const recorded = session(piece("done", { savedSeconds: 60, slices: 12, segments: [{ start: 0, end: 2, text: "Bonjour." }] }));
  assert.equal(audioBytes(recorded), 1_920_000);
  const record = sessionBytes(recorded) - audioBytes(recorded);
  assert.ok(record > 100 && record < 2000, `la fiche pèse ${record} octets`);
  assert.equal(hasDirectAudio(recorded), true);
});

test("retirer l'audio garde le texte et la durée, et ne compte plus d'audio", () => {
  const recorded = session(piece("interrupted", { savedSeconds: 60, slices: 12, segments: [{ start: 0, end: 2, text: "Bonjour." }] }), piece("done", { savedSeconds: 30, slices: 6 }));
  dropAudio(recorded);
  assert.equal(audioBytes(recorded), 0);
  assert.equal(hasDirectAudio(recorded), false);
  assert.equal(sessionSeconds(recorded), 90);
  assert.equal(recorded.pieces[0].segments[0].text, "Bonjour.");
  assert.deepEqual(recorded.pieces.map((each) => [each.audioDeleted, each.slices]), [[true, 0], [true, 0]]);
  assert.equal(backlogSeconds(recorded), 0, "sans audio, plus rien à rattraper");
});

test("un morceau sans tranche sauvegardée n'a pas d'audio", () => {
  assert.equal(hasDirectAudio(session(piece("done", { savedSeconds: 0, slices: 0 }))), false);
});

test("une séance importée est close, garde le nom du fichier, et tout son audio reste à transcrire", () => {
  const imported = importedSession("s", "s-1", "fr", 1000, "reunion.m4a");
  imported.pieces[0].savedSeconds = 90;
  imported.pieces[0].slices = 3;
  assert.equal(sessionState(imported), "done");
  assert.equal(imported.importedFrom, "reunion.m4a");
  assert.equal(backlogSeconds(imported), 90);
  assert.equal(imported.schema, SCHEMA_VERSION);
});

// Locuteurs (ticket #13)

const twoVoices = () => {
  const spoken = piece("done", {
    segments: [
      { start: 0, end: 4, text: "Bonjour à tous.", speaker: 1 },
      { start: 4.2, end: 8, text: "On commence.", speaker: 1 },
      { start: 8.3, end: 12, text: "Bonjour.", speaker: 2 },
      { start: 12.1, end: 15, text: "Premier point.", speaker: 1 },
    ],
  });
  return { ...session(spoken), speakers: true };
};

test("avec les locuteurs, un changement de voix ouvre un paragraphe qui porte son locuteur", () => {
  assert.deepEqual(
    sessionBlocks(twoVoices(), true).map((block) => block.kind === "text" && [block.speaker, block.text]),
    [[1, "Bonjour à tous. On commence."], [2, "Bonjour."], [1, "Premier point."]],
  );
});

test("sans demande, ou sur une séance où les voix ne sont pas distinguées, le texte ne porte aucun locuteur", () => {
  const blocks = [...sessionBlocks(twoVoices()), ...sessionBlocks({ ...twoVoices(), speakers: false }, true)];
  assert.deepEqual(blocks.map((block) => block.kind === "text" && [block.speaker, block.text]), [
    [undefined, "Bonjour à tous. On commence. Bonjour. Premier point."],
    [undefined, "Bonjour à tous. On commence. Bonjour. Premier point."],
  ]);
});

test("le texte brut nomme chaque locuteur, par son numéro puis par le nom qu'on lui donne", () => {
  const spoken = twoVoices();
  const noBreak = () => "";
  assert.equal(sessionText(spoken, noBreak, true), "Locuteur 1\u00a0: Bonjour à tous. On commence.\n\nLocuteur 2\u00a0: Bonjour.\n\nLocuteur 1\u00a0: Premier point.");
  spoken.speakerNames[1] = "Alex";
  assert.equal(sessionText(spoken, noBreak, true), "Alex\u00a0: Bonjour à tous. On commence.\n\nLocuteur 2\u00a0: Bonjour.\n\nAlex\u00a0: Premier point.");
  assert.equal(sessionText(spoken, noBreak), "Bonjour à tous. On commence. Bonjour. Premier point.");
  assert.equal(speakerName(spoken, 2), "Locuteur 2");
  assert.deepEqual(sessionSpeakers(spoken), [1, 2]);
});

test("T-03 : une reprise refusée parce qu'il reste de l'audio à transcrire le dit, sans parler d'un autre onglet", () => {
  const late = session(piece("interrupted", { savedSeconds: 60, transcribedSeconds: 20, slices: 12 }));
  assert.match(resumeRefusal(late), /reste de l'audio à transcrire/);
  assert.doesNotMatch(resumeRefusal(late), /onglet/);
  // la séance a vraiment changé ailleurs : finie, reprise ou supprimée
  assert.match(resumeRefusal(session(piece("done"))), /autre onglet/);
  assert.match(resumeRefusal(session(piece("recording"))), /autre onglet/);
  assert.match(resumeRefusal(null), /n'existe plus/);
});

// #28 : une coupure récente se reprend dès l'accueil, en un geste
const MINUTE = 60_000;
const cut = (id: string, endedAt: number, overrides: Partial<Piece> = {}): Session =>
  ({ ...newSession(id, "m", "fr", endedAt - 10 * MINUTE), pieces: [piece("interrupted", { endedAt, savedSeconds: 600, transcribedSeconds: 600, slices: 120, ...overrides })] });

test("#28 : l'accueil propose de reprendre la dernière séance active, interrompue depuis peu", () => {
  const recent = cut("recente", T0);
  assert.deepEqual(resumeOffer([recent], T0 + 2 * MINUTE), { session: recent, ready: true });
  // la plus récemment active, pas la première de la liste ni la plus récemment créée
  const older = cut("ancienne", T0 - 5 * MINUTE);
  assert.equal(resumeOffer([older, recent], T0 + MINUTE)?.session.id, "recente");
  const createdLaterEndedBefore = { ...cut("creee-apres", T0 - 3 * MINUTE), createdAt: T0 - MINUTE };
  assert.equal(resumeOffer([recent, createdLaterEndedBefore], T0 + MINUTE)?.session.id, "recente");
  // l'audio supprimé ne laisse rien à transcrire : la reprise est possible, comme dans la séance (#26)
  assert.equal(resumeOffer([cut("sans-audio", T0, { transcribedSeconds: 0, audioDeleted: true })], T0 + MINUTE)?.ready, true);
});

test("#28 : avec de l'audio encore à transcrire, la séance est annoncée mais sa reprise attend (T-03)", () => {
  const late = cut("en-retard", T0, { transcribedSeconds: 590 });
  assert.deepEqual(resumeOffer([late], T0 + MINUTE), { session: late, ready: false });
});

test("#28 : pas de reprise proposée à l'accueil après RESUME_OFFER_MINUTES", () => {
  const recent = cut("recente", T0);
  assert.equal(resumeOffer([recent], T0 + RESUME_OFFER_MINUTES * MINUTE)?.session.id, "recente");
  assert.equal(resumeOffer([recent], T0 + RESUME_OFFER_MINUTES * MINUTE + 1), null);
});

test("#28 : pas de reprise proposée à l'accueil si la dernière séance active est terminée ou en cours", () => {
  const recent = cut("recente", T0);
  const finished = { ...cut("finie", T0 + MINUTE), pieces: [piece("done", { endedAt: T0 + MINUTE })] };
  // une séance finie plus récente l'emporte : l'ancienne coupure n'est plus la dernière activité
  assert.equal(resumeOffer([recent, finished], T0 + 2 * MINUTE), null);
  const elsewhere = { ...cut("ailleurs", T0 + MINUTE), pieces: [piece("recording", { endedAt: T0 + MINUTE })] };
  assert.equal(resumeOffer([recent, elsewhere], T0 + 2 * MINUTE), null);
  assert.equal(resumeOffer([], T0), null);
});

test("les anciennes copies restent accessibles sans promesse de finalisation", () => {
  const saved = piece("done", { backup: { count: 1, bytes: 42, type: "audio/mp4" } });
  assert.match(backupWarning(saved), /Ancienne copie/);
  assert.match(backupWarning({ ...saved, backupState: "pending" }), /incomplète/);
  assert.match(backupWarning({ ...saved, backupState: "failed" }), /incomplète/);
  assert.equal(backupWarning({ ...saved, backupState: "finalized" }), "");
  assert.equal(backupWarning({ ...saved, audioDeleted: true }), "");
});

test("une fiche au format courant avec un morceau illisible est isolée dès la lecture", () => {
  for (const pieces of [null, [null], [{ segments: null }], [{ segments: [null] }]]) {
    const record = { ...session(piece("done")), pieces };
    assert.throws(() => migrate(record));
  }
});
