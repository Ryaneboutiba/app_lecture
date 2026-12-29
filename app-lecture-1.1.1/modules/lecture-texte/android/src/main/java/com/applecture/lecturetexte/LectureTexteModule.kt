package com.applecture.lecturetexte

import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Lit le texte d'une photo, sur le téléphone, avec ML Kit. */
class LectureTexteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LectureTexte")

    // Renvoie chaque ligne lue avec la hauteur de ses lettres (en pixels) et son paragraphe.
    AsyncFunction("readLines") { uri: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val image = InputImage.fromFilePath(context, Uri.parse(uri))
      val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
      recognizer.process(image)
        .addOnSuccessListener { result ->
          promise.resolve(
            result.textBlocks.flatMapIndexed { index, block ->
              block.lines.map { line ->
                mapOf("text" to line.text, "height" to lineHeight(line), "block" to index)
              }
            }
          )
        }
        .addOnFailureListener { promise.reject(CodedException("ERR_LECTURE_TEXTE", it.message, it)) }
        .addOnCompleteListener { recognizer.close() }
    }
  }

  /** Hauteur mesurée sur le bord gauche : reste juste si la photo est penchée. */
  private fun lineHeight(line: com.google.mlkit.vision.text.Text.Line): Double {
    val corners = line.cornerPoints
    if (corners == null || corners.size < 4) return (line.boundingBox?.height() ?: 0).toDouble()
    return Math.hypot(
      (corners[3].x - corners[0].x).toDouble(),
      (corners[3].y - corners[0].y).toDouble()
    )
  }
}
