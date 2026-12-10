package es.finanzas.widgets

import android.content.SharedPreferences
import android.util.Base64
import java.net.URI
import java.net.URISyntaxException

/** Dirección y token del servidor tal como los usa el widget. */
data class Connection(val baseUrl: String, val token: String)

/** Cifra y descifra el token. En el móvil es AES-GCM con una clave del Keystore; en los tests, uno falso. */
interface TokenCipher {
  fun encrypt(plain: ByteArray): ByteArray

  fun decrypt(data: ByteArray): ByteArray
}

object ServerUrl {
  /** Igual que `normalizeBaseUrl` de la app: `https://host` sin barra final, o `null` si no es una dirección. */
  fun normalize(input: String): String? {
    val trimmed = input.trim()
    if (trimmed.isEmpty()) return null
    val withScheme = if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(trimmed)) trimmed else "https://$trimmed"
    val uri =
      try {
        URI(withScheme)
      } catch (e: URISyntaxException) {
        return null
      }
    val scheme = uri.scheme?.lowercase()
    if (scheme != "https" && scheme != "http") return null
    if (uri.host.isNullOrEmpty()) return null
    return "$scheme://${uri.rawAuthority}${uri.rawPath.orEmpty().trimEnd('/')}"
  }
}

/**
 * Guarda la conexión del widget. La dirección va en claro (no es secreta); el token, siempre cifrado
 * (R22): lo que queda en disco es `iv + texto cifrado` en Base64.
 */
class CredentialStore(
  private val prefs: SharedPreferences,
  private val cipher: TokenCipher,
  /** Se llama cada vez que se borra la conexión: ahí se borran también las instantáneas. */
  private val onCleared: () -> Unit = {},
) {
  /** `false` si la dirección no vale o falta el token; en ese caso se borra la conexión anterior. */
  fun save(serverUrl: String, token: String): Boolean {
    val baseUrl = ServerUrl.normalize(serverUrl)
    if (baseUrl == null || token.isBlank()) {
      clear()
      return false
    }
    val sealed = Base64.encodeToString(cipher.encrypt(token.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
    prefs.edit().putString(KEY_URL, baseUrl).putString(KEY_TOKEN, sealed).apply()
    return true
  }

  fun load(): Connection? {
    val baseUrl = prefs.getString(KEY_URL, null) ?: return null
    val sealed = prefs.getString(KEY_TOKEN, null) ?: return null
    return try {
      Connection(baseUrl, String(cipher.decrypt(Base64.decode(sealed, Base64.NO_WRAP)), Charsets.UTF_8))
    } catch (e: Exception) {
      // La clave del Keystore se perdió (p. ej. tras cambiar el bloqueo de pantalla): como si no hubiera conexión.
      clear()
      null
    }
  }

  fun clear() {
    prefs.edit().remove(KEY_URL).remove(KEY_TOKEN).apply()
    onCleared()
  }

  private companion object {
    const val KEY_URL = "server_url"
    const val KEY_TOKEN = "token_sealed"
  }
}
