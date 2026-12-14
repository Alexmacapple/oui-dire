package fr.ouidire.natif

import java.io.File
import java.io.IOException

/** L’heure locale peut se répéter. Seule la création effective réserve le dossier. */
internal fun reserveSessionFolder(root: File, timestamp: String): File {
    if (!root.mkdirs() && !root.isDirectory) throw IOException("Stockage des séances inaccessible")
    var index = 0
    while (true) {
        val folder = File(root, if (index == 0) timestamp else "$timestamp-$index")
        if (folder.mkdir()) return folder
        if (!folder.exists()) throw IOException("Création du dossier de séance impossible")
        index++
    }
}
