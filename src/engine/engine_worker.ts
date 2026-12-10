// Repris d'Earshot (Robert Wittams, licence Apache-2.0), fichier src/engine_worker.ts au commit
// 1fae56383b5d5eb9ac553cd78278004aaefd6445. Copie non modifiée, hormis cet en-tête.
//
// Le worker du modèle : il exécute le modèle hors du fil de la page, qui reste fluide pendant qu'il travaille.
import { ModelHost } from "./host.ts";
import { serve } from "./rpc.ts";

serve(self as unknown as Worker, new ModelHost());
