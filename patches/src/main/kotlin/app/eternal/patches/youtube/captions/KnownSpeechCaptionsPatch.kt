package app.eternal.patches.youtube.captions

import app.eternal.patches.youtube.history.YOUTUBE
import app.morphe.patcher.extensions.InstructionExtensions.addInstructionsWithLabels
import app.morphe.patcher.extensions.InstructionExtensions.getInstruction
import app.morphe.patcher.patch.bytecodePatch
import app.morphe.patcher.util.smali.ExternalLabel
import java.util.logging.Logger

private const val CAPTIONS = "Lapp/morphe/extension/youtube/patches/captions"
private const val KNOWN_LANGUAGES = "$CAPTIONS/KnownCaptionLanguages;"
private const val AUDIO = "$CAPTIONS/KnownCaptionLanguages\$Audio;"
private const val ORIGINAL_LANGUAGE = "$CAPTIONS/CaptionOriginalLanguage;"
private const val MANAGER = "$CAPTIONS/PreferredCaptionLanguagePatch\$SubtitleManagerInterface;"
private const val STRING = "Ljava/lang/String;"

/**
 * Morphe's "known audio languages" rule hides automatic captions only after the playing audio format
 * is confirmed for the playback session. A Short that is reached by swiping forward never gets that
 * confirmation (seen on 21.35.448 with Morphe 2.6.0: `unconfirmed-session-audio` for the whole
 * Short), so Korean captions cover Korean Shorts.
 *
 * While the audio is unconfirmed (`audio == null`), assume the original audio: first the language
 * that the stream catalog verifies, then the language of the only speech-recognised track. Confirmed
 * audio still decides as before, and Morphe re-applies the selection when that changes the result.
 *
 * Nothing is changed if a Morphe release no longer has these methods: captions then behave as in
 * plain Morphe, which is better than failing every build.
 */
@Suppress("unused")
val knownSpeechCaptionsPatch = bytecodePatch(
    name = "Hide known speech captions early",
    description = "Applies Morphe's known caption languages to Shorts reached by swiping, before the playing audio is confirmed.",
) {
    compatibleWith(YOUTUBE)

    finalize {
        val logger = Logger.getLogger("KnownSpeechCaptions")

        val matches = mutableClassDefByOrNull(KNOWN_LANGUAGES)?.methods?.singleOrNull {
            it.name == "matches" && it.returnType == "Z" &&
                it.parameterTypes.map(CharSequence::toString) == listOf(AUDIO, STRING, STRING, STRING, MANAGER)
        }
        val audioConstructor = mutableClassDefByOrNull(AUDIO)?.methods?.singleOrNull {
            it.name == "<init>" &&
                it.parameterTypes.map(CharSequence::toString) == listOf(STRING, STRING, STRING)
        }
        val originalLanguage = mutableClassDefByOrNull(ORIGINAL_LANGUAGE)?.methods.orEmpty()
        val hasForVideo = originalLanguage.any {
            it.name == "forVideo" && it.returnType == STRING &&
                it.parameterTypes.map(CharSequence::toString) == listOf(STRING)
        }
        val hasAssociatedAsr = originalLanguage.any {
            it.name == "associatedAudioAsr" && it.returnType == STRING &&
                it.parameterTypes.map(CharSequence::toString) == listOf(STRING, MANAGER)
        }
        // v0-v4 are free at the start of the method. p0-p4 must fit the 4-bit register encoding.
        val registers = matches?.implementation?.registerCount ?: 0
        if (matches == null || audioConstructor == null || !hasForVideo || !hasAssociatedAsr ||
            registers !in 7..16
        ) {
            logger.warning("Morphe's known caption languages changed. Swiped Shorts keep the plain Morphe behavior.")
            return@finalize
        }

        matches.addInstructionsWithLabels(
            0,
            """
                if-nez p0, :audio_known
                invoke-static { p2 }, $ORIGINAL_LANGUAGE->forVideo($STRING)$STRING
                move-result-object v0
                if-nez v0, :assume_original
                if-eqz p4, :audio_known
                invoke-static { p2, p4 }, $ORIGINAL_LANGUAGE->associatedAudioAsr($STRING$MANAGER)$STRING
                move-result-object v0
                if-eqz v0, :audio_known
                :assume_original
                const-string v1, ".0"
                invoke-virtual { v0, v1 }, $STRING->concat($STRING)$STRING
                move-result-object v0
                new-instance p0, $AUDIO
                invoke-direct { p0, p1, p2, v0 }, $AUDIO-><init>($STRING$STRING$STRING)V
            """.trimIndent(),
            ExternalLabel("audio_known", matches.getInstruction(0)),
        )
        logger.info("Known speech captions: hidden before the audio is confirmed")
    }
}
