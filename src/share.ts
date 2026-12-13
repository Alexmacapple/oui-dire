// Sortir le texte d'une séance du téléphone, à la demande de l'utilisateur et par lui seul : copie dans le
// presse-papiers, ou feuille de partage du système (Mail, Notes, Messages…). Rien n'est envoyé par l'app.
import { fullDate, hour } from "./format.ts";
import { sessionText } from "./sessions.ts";
import type { Session } from "./sessions.ts";

/** En dessous de cette durée, une séance est une dictée courte : on propose de copier, pas de mettre en sécurité. */
export const SHORT_DICTATION_SECONDS = 60;

/** Le texte brut d'une séance : ses paragraphes séparés par une ligne vide, un repère entre crochets à chaque coupure. */
export function plainText(session: Session, withSpeakers = false): string {
  return sessionText(session, (from, to) => `[Coupure de ${hour(from)} à ${hour(to)}]`, withSpeakers);
}

/** Le titre donné à la feuille de partage (l'objet du courriel, le titre de la note). */
export function shareTitle(session: Session): string {
  return `Séance du ${fullDate(session.createdAt)}, ${hour(session.createdAt)}`;
}

export async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/**
 * Ouvre la feuille de partage du système avec le texte. Sans feuille de partage (ordinateur, navigateur ancien),
 * le texte est copié à la place. Rend ce qui s'est passé ; l'annulation par l'utilisateur n'est pas une erreur.
 */
export async function shareText(title: string, text: string): Promise<"shared" | "copied" | "cancelled"> {
  if (typeof navigator.share !== "function") {
    await copyText(text);
    return "copied";
  }
  try {
    await navigator.share({ title, text });
    return "shared";
  } catch (error) {
    if ((error as Error).name === "AbortError") return "cancelled";
    await copyText(text); // partage refusé par le système : le texte ne doit pas rester coincé
    return "copied";
  }
}

/** Ce que l'app dit à l'arrêt d'un enregistrement, et l'action qu'elle met en avant. */
export type AfterStop = { message: string; action: "copy" | "share" };

/**
 * Dictée courte : la copie est proposée tout de suite. Réunion : rappel de partager le texte pour le mettre en
 * sécurité, plus ferme si le navigateur n'a pas garanti la conservation des données (stockage non persistant).
 */
export function afterStop(seconds: number, hasText: boolean, persisted: boolean, review = false): AfterStop | null {
  if (!hasText) return null;
  if (seconds < SHORT_DICTATION_SECONDS) {
    return review ? null : { message: "Dictée terminée. Le texte est prêt à être copié.", action: "copy" };
  }
  const intro = review ? "Vérifier les passages signalés avant le partage." : "Séance terminée.";
  const reminder = persisted
    ? "Penser à partager le texte pour en garder une copie ailleurs."
    : "Partager le texte maintenant. Ce navigateur n'a pas garanti la conservation des données.";
  return { action: "share", message: `${intro} ${reminder}` };
}
