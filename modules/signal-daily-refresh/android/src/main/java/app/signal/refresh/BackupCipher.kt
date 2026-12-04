package app.signal.refresh

import java.io.InputStream
import java.io.ByteArrayOutputStream
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

internal object BackupCipher {
  // The version binds the KDF, work factor, salt/IV lengths and authenticated cipher.
  private val magic = "SIGNALB1".toByteArray(Charsets.US_ASCII)
  private const val maxPayload = 32 * 1024 * 1024
  private const val headerSize = 8 + 16 + 12
  private val random = SecureRandom()

  private fun cipher(mode: Int, header: ByteArray, password: String): Cipher {
    require(password.length in 1..512) { "Enter the backup passphrase." }
    val chars = password.toCharArray()
    val spec = PBEKeySpec(chars, header.copyOfRange(8, 24), 1_300_000, 256)
    chars.fill('\u0000')
    // HMAC-SHA1 PBKDF2 is supported by Android from API 10, including API 24–25.
    val key = try { SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1").generateSecret(spec).encoded }
      finally { spec.clearPassword() }
    return try {
      Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, header.copyOfRange(24, headerSize)))
        updateAAD(header)
      }
    } finally { key.fill(0) }
  }

  fun seal(plain: String, password: String): ByteArray {
    val bytes = plain.toByteArray(Charsets.UTF_8)
    require(bytes.size in 1..maxPayload) { "Backup exceeds the 32 MiB file limit." }
    require(password.length >= 10) { "Use at least 10 characters for the backup passphrase." }
    val header = ByteArray(headerSize).also { random.nextBytes(it); magic.copyInto(it) }
    return try { header + cipher(Cipher.ENCRYPT_MODE, header, password).doFinal(bytes) } finally { bytes.fill(0) }
  }

  fun open(stream: InputStream, password: String): String {
    val buffer = ByteArray(8192)
    val out = ByteArrayOutputStream()
    while (true) {
      val n = stream.read(buffer)
      if (n < 0) break
      require(out.size() + n <= maxPayload + headerSize + 16) { "This file exceeds the backup size limit." }
      out.write(buffer, 0, n)
    }
    val bytes = out.toByteArray()
    require(bytes.size > headerSize + 16 && bytes.copyOfRange(0, 8).contentEquals(magic)) { "Choose a supported Signal.ai backup file." }
    val header = bytes.copyOf(headerSize)
    val plain = try { cipher(Cipher.DECRYPT_MODE, header, password).doFinal(bytes, headerSize, bytes.size - headerSize) }
      catch (e: java.security.GeneralSecurityException) { throw IllegalArgumentException("Incorrect passphrase or damaged backup.", e) }
    return try { plain.toString(Charsets.UTF_8) } finally { plain.fill(0) }
  }
}
