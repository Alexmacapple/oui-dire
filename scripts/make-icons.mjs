// Fabrique les icônes PNG de l'app à partir de app/assets/icons/icone.svg, en la rendant dans Chromium.
// À relancer seulement quand le dessin change : les PNG sont versionnés.
//   node scripts/make-icons.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const dir = fileURLToPath(new URL("../app/assets/icons/", import.meta.url));
const svg = readFileSync(`${dir}icone.svg`, "utf8");
// le recadrage remplace ce viewBox : un dessin qui en change donnerait des PNG sans zoom ni taille, sans erreur
if (!svg.includes('viewBox="0 0 512 512"')) throw new Error('icone.svg : viewBox="0 0 512 512" attendu, à adapter dans make-icons.mjs');

// zoom : part du dessin gardée autour du centre. L'icône masquable garde tout (Android rogne jusqu'à 20 % par
// bord, le motif tient dans la zone sûre) ; les autres resserrent le cadre sur la feuille.
const ICONS = [
  { file: "icone-192.png", size: 192, zoom: 0.8 },
  { file: "icone-512.png", size: 512, zoom: 0.8 },
  { file: "icone-masquable-512.png", size: 512, zoom: 1 },
  { file: "icone-apple-180.png", size: 180, zoom: 0.8 },
];

const browser = await chromium.launch();
for (const { file, size, zoom } of ICONS) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const side = 512 * zoom;
  const offset = (512 - side) / 2;
  const framed = svg.replace('viewBox="0 0 512 512"', `viewBox="${offset} ${offset} ${side} ${side}" width="${size}" height="${size}"`);
  await page.setContent(`<style>html,body{margin:0;background:#0f4a38}svg{display:block}</style>${framed}`);
  await page.screenshot({ path: `${dir}${file}` });
  await page.close();
  console.log(`${file} : ${size} x ${size}`);
}
await browser.close();
