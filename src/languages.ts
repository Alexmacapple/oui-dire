// Les langues que le modèle Cohere Transcribe sait transcrire, et celle que l'utilisateur a choisie.
// La liste des quatorze langues est celle que documente Earshot pour ce modèle
// (docs/research/translation-models.md au commit 1fae56383b5d5eb9ac553cd78278004aaefd6445).
import { DEFAULT_LANGUAGE } from "./transcription.ts";

/** Code de langue du modèle vers son nom en français, dans l'ordre alphabétique des noms. */
export const LANGUAGES: Record<string, string> = {
  de: "Allemand",
  en: "Anglais",
  ar: "Arabe",
  zh: "Chinois",
  ko: "Coréen",
  es: "Espagnol",
  fr: "Français",
  el: "Grec",
  it: "Italien",
  ja: "Japonais",
  nl: "Néerlandais",
  pl: "Polonais",
  pt: "Portugais",
  vi: "Vietnamien",
};

const STORAGE_KEY = "oui-dire:langue";

/** La langue des prochaines séances : le français tant qu'on n'en a pas choisi une autre. */
export function chosenLanguage(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && stored in LANGUAGES ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE; // stockage refusé (navigation privée stricte) : on reste au français
  }
}

export function chooseLanguage(code: string): void {
  if (!(code in LANGUAGES)) throw new Error(`langue inconnue du modèle : ${code}`);
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // le choix ne sera pas retenu au prochain lancement ; rien d'autre à faire
  }
}

export function languageName(code: string): string {
  return LANGUAGES[code] ?? code;
}
