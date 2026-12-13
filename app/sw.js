// Service worker de Ouï-dire. Il fait deux choses.
//
// 1. Hors connexion : à l'installation, il met en cache la page, ses scripts, ses ressources et le runtime
//    ONNX, puis les sert depuis ce cache. La liste et la version sont écrites par scripts/build.mjs ; une
//    nouvelle version de l'app installe un nouveau cache, puis, quand plus aucune page ne tourne sur l'ancienne,
//    prend la main et supprime l'ancien. Le modèle de transcription n'est pas ici : il est gardé par l'app
//    elle-même (OPFS, puis Cache API), et une mise à jour n'y touche pas.
//
// 2. Isolation cross-origin : GitHub Pages n'envoie pas les en-têtes COOP et COEP. Il les ajoute aux réponses
//    du site, à la manière de coi-serviceworker (Guido Zuidhof, licence MIT), avec « COEP: require-corp », que
//    Safari reconnaît, contrairement à « credentialless ». Une page isolée peut faire tourner le moteur sur
//    plusieurs fils. C'est une optimisation : sans service worker, l'app fonctionne à un seul fil.

const VERSION = "__VERSION__";
const INTEGRITY = "__INTEGRITY__";

const CACHE_PREFIX = "oui-dire-app-";
const CACHE = CACHE_PREFIX + VERSION;
const SCOPE = new URL("./", self.location.href);
// Les empreintes empêchent une publication survenue entre-temps de mélanger deux versions.
const assets = () => Object.entries(INTEGRITY).map(([path, integrity]) =>
  new Request(new URL(path, SCOPE), { cache: "reload", integrity }));

const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// Tout mettre en cache avant de s'installer : un service worker installé sait ouvrir l'app sans réseau.
// « reload » contourne le cache HTTP du navigateur, pour ne pas figer une ancienne copie sous un nouveau nom.
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(assets());
    // Première installation : prendre la main tout de suite, la page se recharge une fois dès qu'elle est
    // contrôlée (isolation). Mise à jour : attendre. Une page ouverte reste servie par l'ancienne version et
    // son cache jusqu'à sa fermeture ; la nouvelle prend la main au lancement suivant, sans mélange de fichiers.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

// Un navigateur peut conserver le contrôleur après la perte de fichiers. Vérifier son propre
// cache, jamais celui d'une version en attente. Le modèle et les séances sont indépendants.
async function verifyOfflineCache() {
  const cache = await caches.open(CACHE);
  const present = new Set((await cache.keys()).map((key) => key.url));
  const missing = assets().filter((request) => !present.has(request.url));
  if (missing.length) await cache.addAll(missing);
}

self.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (event.data !== "verify-offline-cache" || !port) return;
  event.waitUntil(verifyOfflineCache().then(() => port.postMessage(true), () => port.postMessage(false)));
});

// Ne supprimer que les anciens caches de l'app : le modèle vit sous un autre nom et doit survivre aux mises à jour.
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

function withIsolation(response) {
  if (response.status === 0) return response; // réponse opaque : on ne peut pas la réécrire
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** L'URL sous laquelle une ressource est rangée dans le cache : sans paramètres, et index.html pour un dossier. */
function cacheKey(url) {
  const key = new URL(url.pathname, url);
  if (key.pathname.endsWith("/")) key.pathname += "index.html";
  return key.href;
}

async function respond(request, url) {
  const cached = await (await caches.open(CACHE)).match(cacheKey(url));
  return withIsolation(cached ?? (await fetch(request)));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // Seules les réponses du site passent par ici. Le modèle (Hugging Face, ou le miroir local en développement)
  // est lu par fetch() en mode CORS : le navigateur s'en charge, sans faire passer 300 Mo par le service worker.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/models/")) return;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
  event.respondWith(respond(request, url));
});
