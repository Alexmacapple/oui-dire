// Isolation cross-origin de la page, obtenue par le service worker quand le serveur n'envoie pas les en-têtes
// COOP et COEP (GitHub Pages). C'est une optimisation : sans isolation, le moteur tourne à un seul fil.
import { APP_BASE } from "./config.ts";

/** Ce que rend ensureIsolation : la page est isolée, elle va se recharger pour le devenir, ou elle ne le sera pas. */
export type IsolationOutcome = "isolated" | "reloading" | "single-thread";

const RELOAD_MARK = "oui-dire:isolation-reload";
// À sa première installation, le service worker met toute l'app en cache (environ 16 Mo) avant de prendre la main.
const CONTROL_TIMEOUT_MS = 60_000;
const IDLE_TIMEOUT_MS = 3000;

/** Une vérification sans réponse ne doit ni bloquer la prise ni promettre une réouverture hors ligne. */
export async function offlineCacheReady(): Promise<boolean> {
  try {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) return false;
    const { port1, port2 } = new MessageChannel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), IDLE_TIMEOUT_MS);
        port1.onmessage = ({ data }) => resolve(data === true && navigator.serviceWorker.controller === worker);
        worker.postMessage("verify-offline-cache", [port2]);
      });
    } finally {
      clearTimeout(timer);
      port1.close();
    }
  } catch {
    return false;
  }
}

/** Attend que le service worker contrôle la page (il prend la main dès son activation), ou renonce : délai
 * dépassé, ou installation échouée (réseau coupé pendant la mise en cache, par exemple). */
function controlled(registration: ServiceWorkerRegistration): Promise<boolean> {
  if (navigator.serviceWorker.controller) return Promise.resolve(true);
  return new Promise((resolve) => {
    const worker = registration.installing ?? registration.waiting;
    // Rien en cours d'installation ni d'activation : rien ne viendra (navigateur qui les bloque, ou rechargement
    // forcé : le worker déjà activé a fait son clients.claim() et ne prendra pas la main de cette page).
    const patience = worker || registration.active?.state === "activating" ? CONTROL_TIMEOUT_MS : IDLE_TIMEOUT_MS;
    const listeners = new AbortController();
    const finish = (ready: boolean) => {
      clearTimeout(timer);
      listeners.abort();
      resolve(ready);
    };
    const timer = setTimeout(() => finish(false), patience);
    navigator.serviceWorker.addEventListener("controllerchange", () => finish(true), { signal: listeners.signal });
    worker?.addEventListener("statechange", () => {
      if (worker.state === "redundant") finish(false);
    }, { signal: listeners.signal });
  });
}

/**
 * Enregistre le service worker et, si la page n'est pas isolée, la recharge une seule fois quand il la contrôle :
 * au rechargement, il ajoute les en-têtes et la page devient isolée. À appeler avant de charger le modèle, pour
 * ne pas commencer un téléchargement que le rechargement interromprait.
 */
export async function ensureIsolation(): Promise<IsolationOutcome> {
  try {
    return await isolate();
  } catch {
    // L'isolation est une optimisation : quoi qu'il arrive ici, l'app démarre, à un seul fil s'il le faut.
    return crossOriginIsolated ? "isolated" : "single-thread";
  }
}

async function isolate(): Promise<IsolationOutcome> {
  if (!("serviceWorker" in navigator)) return crossOriginIsolated ? "isolated" : "single-thread";
  let registration: Promise<ServiceWorkerRegistration>;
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
  let registered: ServiceWorkerRegistration | undefined;
  try {
    registered = await registration;
  } catch {
    return "single-thread"; // service worker refusé ou bloqué : un seul fil
  }
  // Déjà rechargée une fois sans devenir isolée (un navigateur qui n'honore pas les en-têtes) : ne pas boucler.
  if (sessionStorage.getItem(RELOAD_MARK)) return "single-thread";
  // un navigateur qui bloque les service workers peut rendre une inscription vide
  if (!registered || !(await controlled(registered))) return "single-thread";
  sessionStorage.setItem(RELOAD_MARK, "1");
  location.reload();
  return "reloading";
}
