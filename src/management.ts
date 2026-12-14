// Une confirmation appartient à la séance et à la demande qui l'ont ouverte.
// Une réponse asynchrone ne peut ni remplacer une demande plus récente ni changer sa cible.
import { element } from "./dom.ts";
import { space, spokenDuration } from "./format.ts";
import { holdRecordingLock, recordingInProgress } from "./recorder.ts";
import { audioBytes, backlogSeconds, sessionBytes } from "./sessions.ts";
import type { Session } from "./sessions.ts";
import { deleteAudio, deleteSession, getSession } from "./store.ts";

type Deletion = "audio" | "session";
type Request = { id: string; kind: Deletion; state: "checking" | "ready" | "confirming"; pieces: Set<string> };

type Actions = {
  current: () => string | undefined;
  failure: (message: string) => void;
  removed: (id: string, kind: Deletion) => Promise<void>;
};

/** L'avertissement de la confirmation : l'audio qui reste à transcrire serait perdu avec l'audio supprimé. */
function renderDeletionWarning(session: Session, kind: Deletion): void {
  const late = Math.round(backlogSeconds(session));
  const warning = element("delete-warning");
  warning.hidden = !(kind === "audio" && late > 0);
  warning.textContent = `Attention : ${spokenDuration(late)} d'audio ne sont pas encore transcrites. Sans cet audio, leur texte ne pourra plus être obtenu.`;
}

export function createManagement(actions: Actions) {
  let pending: Request | null = null;

  function current(request: Request): boolean {
    return pending === request && actions.current() === request.id;
  }

  function close(): void {
    pending = null;
    element("delete-confirm").hidden = true;
    element("delete-audio").setAttribute("aria-expanded", "false");
    element("delete-session").setAttribute("aria-expanded", "false");
  }

  function updateLock(locked: boolean): void {
    element("manage-locked").hidden = !locked;
    element<HTMLButtonElement>("delete-audio").disabled = locked;
    element<HTMLButtonElement>("delete-session").disabled = locked;
    if (locked && pending?.state !== "confirming") close();
  }

  // Un rattrapage sur la même séance actualise l’avertissement sans perdre le focus.
  async function render(session: Session, keepDeletion = false): Promise<void> {
    if (keepDeletion && pending?.id === session.id) renderDeletionWarning(session, pending.kind);
    else close();
    const audio = audioBytes(session);
    element("session-space").textContent = audio > 0
      ? `Cette séance occupe ${space(sessionBytes(session))}, dont ${space(audio)} d'audio.`
      : `Cette séance occupe ${space(sessionBytes(session))}. Son audio ${session.pieces.some((piece) => piece.audioDeleted) ? "a été supprimé" : "n'a pas été conservé"} : il ne peut pas être réécouté.`;
    element<HTMLButtonElement>("delete-audio").hidden = audio === 0;
    const locked = await recordingInProgress();
    if (actions.current() === session.id) updateLock(locked);
  }

  async function ask(kind: Deletion): Promise<void> {
    const id = actions.current();
    if (!id) return;
    close();
    const request: Request = { id, kind, state: "checking", pieces: new Set() };
    pending = request;
    try {
      const session = await getSession(id);
      if (!current(request)) return;
      if (!session) throw new Error("Cette séance n’existe plus.");
      const locked = await recordingInProgress();
      if (!current(request)) return;
      if (locked) return updateLock(true);
      request.state = "ready";
      request.pieces = new Set(session.pieces.map((piece) => piece.id));
      const title = element("delete-confirm-title");
      title.textContent = kind === "audio"
        ? "Supprimer l'audio de cette séance ? Le texte est gardé, la réécoute ne sera plus possible."
        : "Supprimer cette séance, son texte et son audio ? Rien ne permettra de les retrouver.";
      if (session.pieces.some((piece) => piece.backup)) title.textContent += " La copie de secours sera aussi supprimée.";
      renderDeletionWarning(session, kind);
      element("delete-confirm").hidden = false;
      element(kind === "audio" ? "delete-audio" : "delete-session").setAttribute("aria-expanded", "true");
      title.focus();
    } catch (error) {
      if (!current(request)) return;
      close();
      actions.failure(`La séance n’a pas pu être vérifiée : ${(error as Error).message}`);
    }
  }

  async function confirm(): Promise<void> {
    const request = pending;
    if (!request || request.state !== "ready" || !current(request)) return;
    request.state = "confirming";
    const { id, kind } = request;
    let release: (() => void) | null = null;
    try {
      // Tenir le même verrou que la prise jusqu’à la fin de la transaction IndexedDB.
      release = await holdRecordingLock();
      if (!current(request)) return;
      if (!release) {
        close();
        return updateLock(true);
      }
      // Vérifier la cible dans la transaction de suppression, même sans Web Locks.
      let changed: Session | undefined;
      const allow = (stored: Session) => {
        if (!current(request)) return false;
        if (stored.pieces.every((piece) => request.pieces.has(piece.id))) return true;
        changed = stored;
        return false;
      };
      if (kind === "audio") {
        if (!await deleteAudio(id, allow)) throw new Error("Cette séance n’existe plus.");
      } else await deleteSession(id, allow);
      if (changed && current(request)) {
        request.pieces = new Set(changed.pieces.map((piece) => piece.id));
        request.state = "ready";
        const title = element("delete-confirm-title");
        title.textContent = "Un nouveau morceau a été ajouté. " + (kind === "audio"
          ? "Supprimer tout l’audio, y compris les copies de secours, et garder le texte ?"
          : "Supprimer toute la séance, son texte, son audio et ses copies de secours ?");
        renderDeletionWarning(changed, kind);
        title.focus();
        return;
      }
    } catch (error) {
      if (!current(request)) return;
      request.state = "ready";
      actions.failure(`La suppression a échoué : ${(error as Error).message}`);
      return;
    } finally {
      release?.();
    }
    if (!current(request)) return;
    close();
    try {
      await actions.removed(id, kind);
    } catch {
      actions.failure("Suppression effectuée. Rechargez la page pour actualiser la liste.");
    }
  }

  function cancel(): void {
    if (!pending || pending.state !== "ready") return;
    const origin = element(pending.kind === "audio" ? "delete-audio" : "delete-session");
    close();
    origin.focus();
  }

  element("delete-audio").addEventListener("click", () => void ask("audio"));
  element("delete-session").addEventListener("click", () => void ask("session"));
  element("delete-yes").addEventListener("click", () => void confirm());
  element("delete-no").addEventListener("click", cancel);
  element("delete-confirm").addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancel();
  });
  return { render, close };
}
