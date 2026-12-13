package fr.ouidire.natif.asr

import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Décodage seul des jetons du modèle, portage de src/engine/tokenizer.ts (repris d'Earshot, Apache-2.0) :
 * jetons spéciaux ignorés, « ▁ » devient une espace, repli octet <0xXX>, UTF-8, espace initiale retirée.
 */
class Jetons(json: String) {
    val vocab: Array<String>
    val speciaux: Set<Int>
    private val ids: Map<String, Int>

    init {
        val o = JSONObject(json)
        val v = o.getJSONArray("vocab")
        vocab = Array(v.length()) { v.getString(it) }
        val s = o.getJSONArray("special")
        speciaux = (0 until s.length()).map { s.getInt(it) }.toHashSet()
        val i = o.getJSONObject("ids")
        ids = i.keys().asSequence().associateWith { i.getInt(it) }
    }

    fun id(jeton: String): Int = ids[jeton] ?: error("jeton inconnu $jeton")

    fun decoder(jetons: List<Int>): String {
        val octets = ByteArrayOutputStream()
        for (t in jetons) {
            if (t in speciaux) continue
            val p = vocab[t]
            if (p.length == 6 && p.startsWith("<0x") && p.endsWith(">")) {
                octets.write(p.substring(3, 5).toInt(16))
            } else {
                octets.write(p.replace("▁", " ").toByteArray(Charsets.UTF_8))
            }
        }
        val texte = octets.toString(Charsets.UTF_8.name())
        return if (texte.startsWith(" ")) texte.substring(1) else texte
    }

    /** Langue entendue quand l'invite l'a laissée ouverte : le premier jeton est alors <|xx|>. */
    fun entendue(sortie: List<Int>): Pair<String?, List<Int>> {
        if (sortie.isEmpty() || sortie[0] !in speciaux) return null to sortie
        val m = Regex("^<\\|([a-z]{2,3})\\|>$").find(vocab.getOrElse(sortie[0]) { "" }) ?: return null to sortie
        return m.groupValues[1] to sortie.drop(1)
    }
}
