// Service worker de Ouï-dire.
//
// Isolation cross-origin : GitHub Pages n'envoie pas les en-têtes COOP et COEP. Ce service worker les ajoute
// aux réponses du site, à la manière de coi-serviceworker (Guido Zuidhof, licence MIT), avec
// « COEP: require-corp », que Safari reconnaît, contrairement à « credentialless ». Une page isolée peut
// faire tourner le moteur sur plusieurs fils. C'est une optimisation : sans lui, l'app fonctionne à un seul fil.

const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// Prendre la main tout de suite : la page se recharge une fois dès qu'elle est contrôlée.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function withIsolation(response) {
  if (response.status === 0) return response; // réponse opaque : on ne peut pas la réécrire
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Seules les réponses du site ont besoin des en-têtes. Le modèle (Hugging Face, ou le miroir local en
  // développement) est lu par fetch() en mode CORS : le navigateur s'en charge, sans passer 300 Mo par ici.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/models/")) return;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
  event.respondWith(fetch(request).then(withIsolation));
});
