// Repris d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/tokenizer.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445 de github.com/rjwittams/earshot. Voir NOTICE à la racine du dépôt.
// Modification pour Ouï-dire : fetchAsset, qui refuse une réponse d'erreur au lieu de la lire comme du JSON.

// Minimal decode-only tokenizer: "▁" -> space, <0xXX> byte fallback, skip special tokens.

/** The tokenizer.json asset. */
export interface TokenizerJson {
  vocab: string[];
  special: number[];
  ids: Record<string, number>;
}

/** Lit un fichier du modèle ; une réponse d'erreur (404, portail captif) est une erreur qui nomme le fichier. */
export async function fetchAsset(url: string): Promise<Response> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`fichier du modèle illisible : ${url} (HTTP ${r.status})`);
  return r;
}

export class Tokenizer {
  vocab: string[];
  special: Set<number>;
  ids: Record<string, number>;
  constructor({ vocab, special, ids }: TokenizerJson) {
    this.vocab = vocab;
    this.special = new Set(special);
    this.ids = ids;
  }

  static async load(url: string) {
    return new Tokenizer((await (await fetchAsset(url)).json()) as TokenizerJson);
  }

  id(token: string) {
    const i = this.ids[token];
    if (i === undefined) throw new Error(`unknown token ${token}`);
    return i;
  }

  decode(tokens: Iterable<number>) {
    const bytes: number[] = [];
    const enc = new TextEncoder();
    for (const t of tokens) {
      if (this.special.has(t)) continue;
      const piece = this.vocab[t];
      const m = /^<0x([0-9A-Fa-f]{2})>$/.exec(piece);
      if (m) bytes.push(parseInt(m[1], 16));
      else for (const b of enc.encode(piece.replaceAll("▁", " "))) bytes.push(b);
    }
    const text = new TextDecoder().decode(new Uint8Array(bytes));
    return text.startsWith(" ") ? text.slice(1) : text;
  }
}
