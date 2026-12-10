// Serveur local de Ouï-dire, pour le développement et les tests. Il sert site/ sous /oui-dire/, comme
// GitHub Pages, sur deux origines :
//   - http://127.0.0.1:8791 avec les en-têtes COOP et COEP (page isolée, plusieurs fils) ;
//   - http://127.0.0.1:8792 sans ces en-têtes, comme GitHub Pages (un seul fil, ou isolation par service worker).
// Il sert aussi le miroir local du modèle (/oui-dire/models/) et les fichiers audio de référence (/test-audio/).
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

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
  ".png": "image/png",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
};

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
    return existsSync(file) && statSync(file).isDirectory() ? join(file, "index.html") : file;
  }
  return null;
}

function handler(isolated) {
  return (req, res) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname === "/" || pathname === APP_PATH.slice(0, -1)) {
      res.writeHead(302, { Location: APP_PATH }).end();
      return;
    }
    let file = null;
    try { file = resolve(decodeURIComponent(pathname)); } catch { /* URL mal encodée */ }
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Introuvable");
      return;
    }
    const headers = {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      "Content-Length": statSync(file).size,
      "Cache-Control": "no-cache",
    };
    if (isolated) {
      headers["Cross-Origin-Opener-Policy"] = "same-origin";
      headers["Cross-Origin-Embedder-Policy"] = "require-corp";
    }
    res.writeHead(200, headers);
    if (req.method === "HEAD") res.end();
    else createReadStream(file).pipe(res);
  };
}

if (!existsSync(join(root, "site", "index.html"))) {
  console.error("site/ est absent : lancer npm run build");
  process.exit(1);
}
createServer(handler(true)).listen(ISOLATED_PORT, "127.0.0.1", () => console.log(`avec isolation : http://127.0.0.1:${ISOLATED_PORT}${APP_PATH}`));
createServer(handler(false)).listen(PLAIN_PORT, "127.0.0.1", () => console.log(`sans isolation : http://127.0.0.1:${PLAIN_PORT}${APP_PATH}`));
