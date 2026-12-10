// L'écriture française des durées, des heures et des dates affichées par l'app.

const two = (value: number) => String(value).padStart(2, "0");

/** Une durée comme sur un minuteur : « 00:41 », « 58:12 », « 1:04:37 ». */
export function duration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
  return hours ? `${hours}:${rest}` : rest;
}

/** Le minuteur de l'enregistrement, toujours avec les heures pour que rien ne bouge : « 00:42:17 ». */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  return `${two(Math.floor(total / 3600))}:${two(Math.floor((total % 3600) / 60))}:${two(total % 60)}`;
}

/** Une durée dite en mots, pour les lecteurs d'écran : « 1 heure 4 minutes 37 secondes ». */
export function spokenDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const parts: [number, string][] = [[Math.floor(total / 3600), "heure"], [Math.floor((total % 3600) / 60), "minute"], [total % 60, "seconde"]];
  const said = parts.filter(([value]) => value > 0).map(([value, unit]) => `${value} ${unit}${value > 1 ? "s" : ""}`);
  return said.length ? said.join(" ") : "0 seconde";
}

/** L'heure à la française : « 9 h 30 », « 14 h 02 ». */
export function hour(time: number): string {
  const date = new Date(time);
  return `${date.getHours()} h ${two(date.getMinutes())}`;
}

const part = (time: number, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", options).format(new Date(time));
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Les morceaux d'une date pour le bloc-date : « Jeudi », « 10 », « décembre 2026 », « déc. ». */
export function dateParts(time: number): { weekday: string; day: string; month: string; shortMonth: string; iso: string } {
  const date = new Date(time);
  return {
    weekday: capitalize(part(time, { weekday: "long" })),
    day: two(date.getDate()),
    month: part(time, { month: "long", year: "numeric" }),
    shortMonth: part(time, { month: "short" }),
    iso: `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`,
  };
}

/** Une date dite en entier : « jeudi 10 décembre 2026 ». */
export function fullDate(time: number): string {
  return part(time, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** L'espace occupé, tel qu'on l'affiche : jamais « 0 Mo » pour quelque chose qui existe. */
export function space(bytes: number): string {
  return bytes < 50_000 ? "moins de 0,1 Mo" : megabytes(bytes);
}

/** Une taille en mégaoctets, à la française : « 71 Mo », « 0,4 Mo ». */
export function megabytes(bytes: number): string {
  const value = bytes / 1e6;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: value < 10 ? 1 : 0 })} Mo`;
}
