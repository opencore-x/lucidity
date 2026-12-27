package my.lucidity.pairedlan

import java.util.Base64
import org.json.JSONObject

internal class PairedLanAndroidEnrollment(private val lookup: PairedLanEnrollmentLookup) {
  private val keys = PairedLanAndroidIdentity()

  fun prepare(): Map<String, String> {
    val prepared = keys.prepare()
    return mapOf("handle" to prepared.handle, "publicKey" to Base64.getEncoder().encodeToString(prepared.publicKey))
  }

  fun sign(handle: String, message: String): String =
    Base64.getEncoder().encodeToString(keys.sign(handle, message.toByteArray(Charsets.UTF_8)))

  fun install(handle: String, json: String, scope: PairedLanEnrollmentLookup.Scope): Boolean =
    checked(handle, json, scope)?.let { keys.install(it) } ?: false

  fun matches(handle: String, json: String, scope: PairedLanEnrollmentLookup.Scope): Boolean =
    checked(handle, json, scope)?.let { keys.matches(it) } ?: false

  fun apply(revision: Long, handle: String, json: String, scope: PairedLanEnrollmentLookup.Scope): Boolean {
    val record = checked(handle, json, scope) ?: return false
    return keys.matches(record) && lookup.replace(revision, scope, true, record)
  }

  fun withdraw(revision: Long): Boolean = lookup.replace(revision, null, false, null)

  fun discard(handle: String, onRetire: () -> Unit) {
    if (lookup.retire(handle)) onRetire()
    keys.discard(handle)
  }

  private fun checked(handle: String, json: String, scope: PairedLanEnrollmentLookup.Scope): PairedLanEnrollmentLookup.Enrollment? {
    if (json.length > 32 * 1024 || json.toByteArray(Charsets.UTF_8).size > 32 * 1024) return null
    return try {
      val enrollment = JSONObject(json)
      val peer = enrollment.getJSONObject("pair").getJSONObject("peer")
      val endpoint = enrollment.getJSONObject("endpoint")
      val lease = enrollment.getJSONObject("lease")
      val peerScope = PairedLanEnrollmentLookup.Scope(peer.string("accountId"), peer.string("deviceId"),
        peer.string("computerId"), peer.integer("protocol"))
      PairedLanEnrollmentChecks.check(handle, PairedLanAndroidIdentity.alias(handle), scope, peerScope,
        endpoint.string("hostname"), endpoint.string("serviceName"), endpoint.integer("port"),
        lease.instant("issuedAt"), lease.instant("expiresAt"), System.currentTimeMillis(),
        enrollment.certificate("client"), enrollment.certificate("anchor"), enrollment.certificate("server"),
        keys.publicKey(handle))
    } catch (_: Exception) {
      null
    }
  }

  private fun JSONObject.string(name: String): String = get(name) as String
  private fun JSONObject.integer(name: String): Int = get(name) as Int
  private fun JSONObject.instant(name: String): Long = when (val value = get(name)) {
    is Int -> value.toLong()
    is Long -> value
    else -> throw IllegalArgumentException("Invalid LAN lease time.")
  }

  private fun JSONObject.certificate(name: String): ByteArray {
    val encoded = string(name)
    require(encoded.length in 4..8192)
    return Base64.getDecoder().decode(encoded)
  }
}
