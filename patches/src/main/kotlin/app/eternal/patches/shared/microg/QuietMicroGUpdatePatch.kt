package app.eternal.patches.shared.microg

import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.patch.bytecodePatch
import java.util.logging.Logger

private const val MICROG_SUPPORT = "Lapp/morphe/extension/shared/patches/MicroGSupportPatch;"

/**
 * Morphe asks over the player to update MicroG whenever a newer one is out (every 48 hours, no
 * setting to turn it off). The Eternal updater installs new MicroG releases by itself, so that
 * dialog only asks for work that is already on its way. The other MicroG checks stay.
 *
 * Used for YouTube and YouTube Music, so it names no app. Nothing is changed if a Morphe release no
 * longer has this method: a dialog now and then is better than failing every build.
 */
@Suppress("unused")
val quietMicroGUpdatePatch = bytecodePatch(
    name = "Quiet MicroG update prompt",
    description = "Removes the dialog that asks to update MicroG. The Eternal updater does it without asking.",
    default = false,
) {
    finalize {
        val logger = Logger.getLogger("QuietMicroGUpdate")
        val check = mutableClassDefByOrNull(MICROG_SUPPORT)?.methods?.singleOrNull {
            it.name == "checkForMicroGUpdate" && it.returnType == "V"
        }
        if (check?.implementation == null) {
            logger.warning("MicroG update prompt: left as in Morphe (method not found)")
        } else {
            check.addInstruction(0, "return-void")
            logger.info("MicroG update prompt: removed")
        }
    }
}
