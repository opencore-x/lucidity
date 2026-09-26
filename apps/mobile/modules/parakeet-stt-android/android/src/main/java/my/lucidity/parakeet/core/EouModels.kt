package my.lucidity.parakeet.core

import android.content.Context

class EouModels(context: Context) : VerifiedModels(context, "parakeet-eou-120m-onnx", REVISION, BASE, ASSETS) {
    companion object {
        const val REVISION = "d09ec62858af0f33506de73b1821599c6da3e0f3"
        const val BASE = "https://huggingface.co/soniqo/Parakeet-EOU-120M-ONNX-INT8/resolve/$REVISION"
        val ASSETS = listOf(
            Asset("parakeet-eou-encoder.onnx", 131741896L, "fcd0452f27a49d266a7b13a048f603798c66afe453838cd1ac685b30c1bae55c"),
            Asset("parakeet-eou-decoder.onnx", 15757826L, "205cd7d44b5320f81d82dd6683e49e05ba4d72e0564151eb21a86e172f69f488"),
            Asset("parakeet-eou-joint.onnx", 5589132L, "6fb4b7674c2988ff8a4aa9c9181c6f06990d318a828e9696c4619505d2c08457"),
            Asset("vocab.json", 17437L, "83fd42ad33dae1bd3ceee6c0bb6c625f314cf0b2dc8430be441ac1e2643d5c36"),
            Asset("config.json", 524L, "db0d95f8575e6610f4f524c87d647d5bcd5a868ed5102044e5ccdf4352d5da4b"),
        )
        val TOTAL_BYTES = ASSETS.sumOf { it.bytes }
    }
}
