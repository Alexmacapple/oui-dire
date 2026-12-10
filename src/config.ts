// Réglages de l'app lus côté page : où sont ses ressources, d'où vient le modèle, combien de fils demander.
import type { Manifest } from "./engine/modelstore.ts";

/** L'URL de base de l'app (le dossier qui contient index.html), quel que soit le chemin où elle est servie. */
export const APP_BASE = new URL("../", import.meta.url).href;

/** Le contenu de assets/model.json : le modèle épinglé et son manifeste. */
export type ModelDescription = Manifest & { id: string; repo: string; revision: string };

const params = new URLSearchParams(location.search);
const devHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";

/** Bascule reprise d'Earshot : sur le poste de développement, le modèle vient d'un miroir local (models/),
 * ailleurs de Hugging Face. ?models=hub ou ?models=local force l'un ou l'autre. */
export const localModels = params.has("models") ? params.get("models") === "local" : devHost;

/** L'URL du dossier des fichiers du modèle. */
export function modelDir(model: ModelDescription): string {
  return localModels
    ? `${APP_BASE}models/${model.id}/`
    : `https://huggingface.co/${model.repo}/resolve/${model.revision}/`;
}

const SPEAKERS_KEY = "oui-dire:locuteurs";
if (params.has("locuteurs") && typeof localStorage !== "undefined") {
  if (params.get("locuteurs") === "1") localStorage.setItem(SPEAKERS_KEY, "1");
  else localStorage.removeItem(SPEAKERS_KEY);
}

/** Le drapeau de l'identification des locuteurs : éteint, la fonction ne laisse aucune trace dans l'interface.
 * ?locuteurs=1 l'allume sur cet appareil et il le reste ; ?locuteurs=0 l'éteint. */
export const speakersEnabled = typeof localStorage !== "undefined" && localStorage.getItem(SPEAKERS_KEY) === "1";

/** Fils d'exécution demandés au moteur. Sans isolation cross-origin, le moteur n'en utilise qu'un quoi qu'on demande.
 * Par défaut la moitié des cœurs, quatre au plus (le choix d'ONNX Runtime) ; ?threads=N force une valeur. */
export function requestedThreads(): number {
  const forced = Number(params.get("threads"));
  if (Number.isInteger(forced) && forced > 0) return forced;
  return Math.min(4, Math.ceil((navigator.hardwareConcurrency || 1) / 2));
}
