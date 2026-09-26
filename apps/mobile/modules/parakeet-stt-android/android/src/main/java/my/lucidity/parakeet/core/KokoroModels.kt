package my.lucidity.parakeet.core

import android.content.Context

/** ExecuTorch 0.9.2 uses model tag v0.9.0. Pin its resolved commit and all six English voices. */
class KokoroModels(context: Context) : VerifiedModels(context, "kokoro-executorch", REVISION, BASE, ASSETS) {
    companion object {
        const val REVISION = "15fc12c735c13240c0498c7dcda9e9f423a1510f"
        const val BASE = "https://huggingface.co/software-mansion/react-native-executorch-kokoro/resolve/$REVISION"
        val ASSETS = listOf(
            Asset("phonemizer/en-us/lexicon.json", 6254348L, "b29e9c13190cf211979e8d9c38258cc1cb8e701e5ca1102a0c1f00acd4f55f8e"),
            Asset("phonemizer/en-us/phonemizer_en_us.pte", 7128528L, "3b066bc3188d2541b8f991005bfef0936e3b4fc2d27755bf788712e35dc951d1"),
            Asset("phonemizer/en-us/tags.json", 2161196L, "028f7d6a0ee7638d91fab27ef8809c0b36de312e6409b6b8e844bffd0871e3e7"),
            Asset("voices/af_heart.bin", 522240L, "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b"),
            Asset("voices/af_river.bin", 522240L, "00a2bcf82b1d86e8f19902ede58c65ccf6c0e43b44b7d74fad54e5d8933c9c30"),
            Asset("voices/af_sarah.bin", 522240L, "4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a"),
            Asset("voices/am_adam.bin", 522240L, "162b035ed91cfc48b6046982184c645f72edcdd1b82843347f605d7bf7b15716"),
            Asset("voices/am_michael.bin", 522240L, "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1"),
            Asset("voices/am_santa.bin", 522240L, "61150cf726ab6c5ed7a99f90a304f91f5a72c00c592e89ec94e5df11c319227a"),
            Asset("xnnpack/standard/duration_predictor_std.pte", 62397896L, "ad1eb2a78e5975a959891c627f9005bc9eee77b6c8275ba3c591e1f526d62e81"),
            Asset("xnnpack/standard/synthesizer_std.pte", 272442224L, "a1d6dea9b16fc3bb60236f886bb460de7c1bf864cecbb93b8768e917740bf38f"),
        )
        val TOTAL_BYTES = ASSETS.sumOf { it.bytes }
    }
}
