// Taux d'erreur sur les mots (WER) entre un texte de référence et une transcription.
// WER = (substitutions + oublis + ajouts) / nombre de mots de la référence, par distance d'édition sur les mots.

/** Les mots d'un texte, normalisés : minuscules, sans ponctuation ; l'apostrophe et le trait d'union séparent. */
export function words(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter((word) => word.length > 0);
}

/** Le taux d'erreur sur les mots de `hypothesis` par rapport à `reference` (0 = identique, 1 = tout faux). */
export function wer(reference: string, hypothesis: string): number {
  const expected = words(reference);
  const actual = words(hypothesis);
  if (expected.length === 0) throw new Error("référence vide : le WER n'est pas défini");
  // distance d'édition, une ligne à la fois
  let previous = Array.from({ length: actual.length + 1 }, (_, column) => column);
  for (let row = 1; row <= expected.length; row++) {
    const current = [row];
    for (let column = 1; column <= actual.length; column++) {
      const substitution = previous[column - 1] + (expected[row - 1] === actual[column - 1] ? 0 : 1);
      current[column] = Math.min(substitution, previous[column] + 1, current[column - 1] + 1);
    }
    previous = current;
  }
  return previous[actual.length] / expected.length;
}
