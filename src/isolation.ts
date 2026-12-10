// Isolation cross-origin de la page, obtenue par le service worker quand le serveur n'envoie pas les en-têtes
// COOP et COEP (GitHub Pages). C'est une optimisation : sans isolation, le moteur tourne à un seul fil.
import { APP_BASE } from "./config.ts";

/** Ce que rend ensureIsolation : la page est isolée, elle va se recharger pour le devenir, ou elle ne le sera pas. */
export type IsolationOutcome = "isolated" | "reloading" | "single-thread";

const RELOAD_MARK = "oui-dire:isolation-reload";
const CONTROL_TIMEOUT_MS = 5000;

/** Attend que le service worker contrôle la page (il prend la main dès son activation), ou renonce. */
function controlled(): Promise<boolean> {
  if (navigator.serviceWorker.controller) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), CONTROL_TIMEOUT_MS);
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      clearTimeout(timer);
      resolve(true);
    }, { once: true });
  });
}

/**
 * Enregistre le service worker et, si la page n'est pas isolée, la recharge une seule fois quand il la contrôle :
 * au rechargement, il ajoute les en-têtes et la page devient isolée. À appeler avant de charger le modèle, pour
 * ne pas commencer un téléchargement que le rechargement interromprait.
 */
export async function ensureIsolation(): Promise<IsolationOutcome> {
  if (!("serviceWorker" in navigator)) return crossOriginIsolated ? "isolated" : "single-thread";
  let registration: Promise<unknown>;
  try {
    registration = navigator.serviceWorker.register(`${APP_BASE}sw.js`, { scope: APP_BASE });
  } catch {
    return crossOriginIsolated ? "isolated" : "single-thread";
  }
  if (crossOriginIsolated) {
    registration.catch(() => { /* le serveur isole déjà la page : le service worker n'est pas nécessaire ici */ });
    sessionStorage.removeItem(RELOAD_MARK);
    return "isolated";
  }
  try {
    await registration;
  } catch {
    return "single-thread"; // service worker refusé ou bloqué : un seul fil
  }
  // Déjà rechargée une fois sans devenir isolée (un navigateur qui n'honore pas les en-têtes) : ne pas boucler.
  if (sessionStorage.getItem(RELOAD_MARK)) return "single-thread";
  if (!(await controlled())) return "single-thread";
  sessionStorage.setItem(RELOAD_MARK, "1");
  location.reload();
  return "reloading";
}
