// Serveur local de Ouï-dire, pour le développement et les tests. Il sert site/ sous /oui-dire/, comme
// GitHub Pages, sur deux origines :
//   - http://127.0.0.1:8791 avec les en-têtes COOP et COEP (page isolée, plusieurs fils) ;
//   - http://127.0.0.1:8792 sans ces en-têtes, comme GitHub Pages (un seul fil, ou isolation par service worker).
// Il sert aussi le miroir local du modèle (/oui-dire/models/) et les fichiers audio de référence (/test-audio/).
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const APP_PATH = "/oui-dire/";
export const ISOLATED_PORT = Number(process.env.OUI_DIRE_PORT_ISOLE ?? 8791);
export const PLAIN_PORT = Number(process.env.OUI_DIRE_PORT_SIMPLE ?? 8792);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
};

/** Le type MIME d'un fichier servi, comme GitHub Pages pour les fichiers du site. */
export const contentType = (file) => TYPES[extname(file)] ?? "application/octet-stream";

/** Envoie le contenu d'un fichier. Un fichier disparu entre le contrôle et la lecture (site/ reconstruit
 * pendant la suite, par exemple) coupe cette seule réponse au lieu d'arrêter tout le serveur. */
export function streamFile(file, res) {
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
}

/** Les dossiers servis : préfixe d'URL -> dossier du dépôt. Le plus long préfixe d'abord. */
const MOUNTS = [
  [`${APP_PATH}models/`, join(root, "models")],
  ["/test-audio/", join(root, "tests", "fixtures", "audio")],
  [APP_PATH, join(root, "site")],
];

function resolve(pathname) {
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    const file = normalize(join(dir, pathname.slice(prefix.length)));
    if (file !== dir && !file.startsWith(dir + sep)) return null; // hors du dossier servi
    return statSync(file, { throwIfNoEntry: false })?.isDirectory() ? join(file, "index.html") : file;
  }
  return null;
}

// Deux aides pour les tests, sous /__test/ (ce serveur n'est jamais publié) :
// - le journal des requêtes reçues, témoin du réseau quand un service worker contrôle la page ;
// - une version de l'app à substituer dans sw.js, pour jouer une mise à jour.
const journal = [];
let publishedVersion = "";

function testEndpoint(url, res) {
  if (url.pathname === "/__test/journal") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(journal));
    return true;
  }
  if (url.pathname === "/__test/version-app") {
    publishedVersion = url.searchParams.get("v") ?? "";
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end(publishedVersion);
    return true;
  }
  return false;
}

function handler(isolated) {
  return (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const { pathname } = url;
    if (pathname.startsWith("/__test/") && testEndpoint(url, res)) return;
    journal.push({ port: isolated ? ISOLATED_PORT : PLAIN_PORT, method: req.method, path: pathname });
    if (pathname === "/" || pathname === APP_PATH.slice(0, -1)) {
      res.writeHead(302, { Location: APP_PATH }).end();
      return;
    }
    let file = null;
    try { file = resolve(decodeURIComponent(pathname)); } catch { /* URL mal encodée */ }
    // un seul stat, qui ne lève pas : un fichier disparu entre deux appels (site/ reconstruit) donnait une exception
    // synchrone dans l'écouteur « request », qui arrêtait tout le serveur ; il donne maintenant un 404
    let stat;
    try { stat = file ? statSync(file, { throwIfNoEntry: false }) : undefined; } catch { /* droits, chemin invalide */ }
    if (!file || !stat?.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Introuvable");
      return;
    }
    const headers = {
      "Content-Type": contentType(file),
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
    };
    if (isolated) {
      headers["Cross-Origin-Opener-Policy"] = "same-origin";
      headers["Cross-Origin-Embedder-Policy"] = "require-corp";
    }
    if (publishedVersion && pathname === `${APP_PATH}sw.js`) {
      let body;
      try {
        body = Buffer.from(readFileSync(file, "utf8").replace(/const VERSION = "[^"]*"/, `const VERSION = ${JSON.stringify(publishedVersion)}`));
      } catch {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Introuvable"); // disparu entre-temps
        return;
      }
      res.writeHead(200, { ...headers, "Content-Length": body.length });
      if (req.method === "HEAD") res.end(); // comme le cas général : pas de corps pour HEAD
      else res.end(body);
      return;
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") res.end();
    else streamFile(file, res);
  };
}

// Lancé directement (npm run serve, Playwright) : écouter. Importé (tests unitaires) : ne rien démarrer.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!existsSync(join(root, "site", "index.html"))) {
    console.error("site/ est absent : lancer npm run build");
    process.exit(1);
  }
  createServer(handler(true)).listen(ISOLATED_PORT, "127.0.0.1", () => console.log(`avec isolation : http://127.0.0.1:${ISOLATED_PORT}${APP_PATH}`));
  createServer(handler(false)).listen(PLAIN_PORT, "127.0.0.1", () => console.log(`sans isolation : http://127.0.0.1:${PLAIN_PORT}${APP_PATH}`));
}
