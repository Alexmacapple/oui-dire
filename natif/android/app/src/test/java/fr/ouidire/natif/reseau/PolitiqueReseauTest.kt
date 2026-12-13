package fr.ouidire.natif.reseau

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.net.URL

/** La politique de production, fixe : Hugging Face à la révision épinglée du manifeste, et son CDN. */
class PolitiqueReseauTest {

    // Dépôt et révision lus dans le manifeste partagé avec la web app (app/assets/model.json).
    private val manifeste = File(System.getProperty("annexes")!!, "model.json").readText()
    private val repo = Regex("\"repo\"\\s*:\\s*\"([^\"]+)\"").find(manifeste)!!.groupValues[1]
    private val revision = Regex("\"revision\"\\s*:\\s*\"([^\"]+)\"").find(manifeste)!!.groupValues[1]
    private val p = PolitiqueReseau.production(repo, revision)
    private val base = "https://huggingface.co/$repo/resolve/$revision/"

    @Test fun urlDUnFichierSousLePrefixe() {
        assertEquals("rjwittams/cohere-transcribe-2-nano-onnx-q4", repo)
        assertEquals(URL(base + "encoder.onnx.data"), p.urlFichier("encoder.onnx.data"))
        assertTrue(p.initialeAutorisee(p.urlFichier("encoder.onnx")))
        assertTrue(p.sautAutorise(URL(base + "decoder.onnx")))
    }

    @Test fun huggingFaceHorsPrefixeRefuse() {
        for (u in listOf(
            "https://huggingface.co/$repo/resolve/main/encoder.onnx",
            "https://huggingface.co/$repo/resolve/${"0".repeat(40)}/encoder.onnx",
            "https://huggingface.co/autre/depot/resolve/$revision/encoder.onnx",
            "https://huggingface.co/api/resolve-cache/models/$repo/$revision/encoder.onnx",
            "https://huggingface.co/$repo/resolve/$revision/../../x",
            "https://huggingface.co/$repo/resolve/$revision/sous/dossier.onnx",
            "https://huggingface.co/$repo/resolve/$revision/",
        )) {
            assertFalse(u, p.initialeAutorisee(URL(u)))
            assertFalse(u, p.sautAutorise(URL(u)))
        }
        assertFalse(p.initialeAutorisee(URL(base + "encoder.onnx?x=1")))
    }

    @Test fun cdnHfCoAccepteSeulementApresRedirection() {
        for (u in listOf("https://xx.hf.co/f", "https://us.aws.cdn.hf.co/xet-bridge-us/abc/def?X-Amz-Signature=1",
            "https://cas-bridge.xethub.hf.co/x")) {
            assertTrue(u, p.sautAutorise(URL(u)))
            assertFalse(u, p.initialeAutorisee(URL(u)))
        }
    }

    @Test fun autresHotesRefuses() {
        for (u in listOf(
            "https://hf.co.evil.com/f", "https://evilhf.co/f", "https://hf.co/f", "https://xx.hf.co.evil.com/f",
            "https://xx.hf.co:8443/f", "https://evil.com@xx.hf.co/f", "https://huggingface.co.evil.com/$repo/resolve/$revision/f",
            "https://evil.com/$repo/resolve/$revision/encoder.onnx", "https://huggingface.co:444/$repo/resolve/$revision/f",
            "https://user@huggingface.co/$repo/resolve/$revision/f",
        )) {
            assertFalse(u, p.sautAutorise(URL(u)))
            assertFalse(u, p.initialeAutorisee(URL(u)))
        }
    }

    @Test fun httpRefuse() {
        for (u in listOf("http://huggingface.co/$repo/resolve/$revision/encoder.onnx", "http://xx.hf.co/f", "ftp://xx.hf.co/f")) {
            assertFalse(u, p.initialeAutorisee(URL(u)))
            assertFalse(u, p.sautAutorise(URL(u)))
        }
    }

    @Test(expected = IllegalArgumentException::class) fun revisionNonEpingleeRefusee() {
        PolitiqueReseau.production(repo, "main")
    }

    @Test(expected = IllegalArgumentException::class) fun nomDeFichierAvecCheminRefuse() {
        p.urlFichier("../secret")
    }
}
