// Réglages de l'app lus côté page : où sont ses ressources, d'où vient le modèle, combien de fils demander.
import type { Manifest } from "./engine/modelstore.ts";

/** L'URL de base de l'app (le dossier qui contient index.html), quel que soit le chemin où elle est servie. */
export const APP_BASE = new URL("../", import.meta.url).href;

/** L'app est affichée dans le cadre (iframe) d'un autre site : elle ne démarre pas. */
export class FramedError extends Error {
  constructor() {
    super("Ouï-dire ne démarre pas dans le cadre d'un autre site");
    this.name = "FramedError";
  }
}

// Garde contre l'affichage dans le cadre d'un autre site (leurre posé par-dessus pour faire cliquer) :
// frame-ancestors est sans effet en balise meta, et GitHub Pages n'envoie pas X-Frame-Options. main.ts et
// diagnostic.ts importent ce module avant tout autre code : l'erreur levée ici arrête leur chargement.
// Comparer window.top et window.self reste permis quand le parent est d'une autre origine. Absent dans un worker.
if (typeof window !== "undefined" && window.top !== window.self) {
  const link = document.createElement("a");
  link.href = location.href;
  link.target = "_blank"; // un parent en bac à sable peut refuser la navigation de _top
  link.rel = "noopener";
  link.textContent = "Ouvrir Ouï-dire directement";
  const notice = document.createElement("p");
  notice.append("Ouï-dire ne s'ouvre pas dans la page d'un autre site. ", link);
  const main = document.createElement("main");
  main.append(notice);
  document.body.replaceChildren(main);
  throw new FramedError();
}

/** Le contenu de assets/model.json : le modèle épinglé et son manifeste. */
export type ModelDescription = Manifest & { id: string; repo: string; revision: string };

const params = new URLSearchParams(location.search);
/** Le poste de développement (et les tests) : jamais vrai sur le site publié. */
export const devHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";

/** Bascule reprise d'Earshot : sur le poste de développement, le modèle vient d'un miroir local (models/),
 * ailleurs de Hugging Face. Sur le poste, ?models=hub force Hugging Face ; ailleurs, ?models=local est ignoré (le site
 * publié n'a pas de miroir : le modèle serait introuvable). */
export const localModels = devHost && (params.has("models") ? params.get("models") === "local" : true);

/** L'URL du dossier des fichiers du modèle. */
export function modelDir(model: ModelDescription): string {
  return localModels
    ? `${APP_BASE}models/${model.id}/`
    : `https://huggingface.co/${model.repo}/resolve/${model.revision}/`;
}

const SPEAKERS_KEY = "oui-dire:locuteurs";

/** Le drapeau lu (et, si l'adresse le demande, posé) dans localStorage. Un stockage bloqué par le navigateur lève
 * SecurityError dès son accès : le drapeau reste alors éteint, et l'app se charge quand même. */
function readSpeakersFlag(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    if (params.has("locuteurs")) {
      if (params.get("locuteurs") === "1") localStorage.setItem(SPEAKERS_KEY, "1");
      else localStorage.removeItem(SPEAKERS_KEY);
    }
    return localStorage.getItem(SPEAKERS_KEY) === "1";
  } catch {
    return false;
  }
}

/** Le drapeau de l'identification des locuteurs : éteint, la fonction ne laisse aucune trace dans l'interface.
 * ?locuteurs=1 l'allume sur cet appareil et il le reste ; ?locuteurs=0 l'éteint. Il reste accepté hors du poste de
 * développement : c'est par lui que la mesure humaine sur l'iPhone de référence (ticket #16) l'allume. */
export const speakersEnabled = readSpeakersFlag();

/** Fils d'exécution demandés au moteur. Sans isolation cross-origin, le moteur n'en utilise qu'un quoi qu'on demande.
 * Par défaut la moitié des cœurs, quatre au plus (le choix d'ONNX Runtime) ; ?threads=N force une valeur, bornée
 * entre 1 et le nombre de cœurs (4 si le navigateur ne le dit pas) : un lien ne peut pas figer l'onglet. */
export function requestedThreads(search: string = location.search, cores: number | undefined = navigator.hardwareConcurrency): number {
  const forced = Number(new URLSearchParams(search).get("threads"));
  if (Number.isInteger(forced) && forced > 0) return Math.min(forced, cores || 4);
  return Math.min(4, Math.ceil((cores || 1) / 2));
}
