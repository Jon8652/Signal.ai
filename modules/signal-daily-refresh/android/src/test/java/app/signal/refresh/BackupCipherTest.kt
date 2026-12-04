package app.signal.refresh

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream

class BackupCipherTest {
  @Test fun opensPortableReferenceFile() {
    // Produced independently with Node's PBKDF2, AES-256-GCM and the specified v1 header.
    val file = java.util.Base64.getDecoder().decode("U0lHTkFMQjEAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobi3JTVvl8EtEAXn1U6Jg0DyqyIUB8sXLpeMfngYiqJv9zWNxRggNhIg==")
    assertEquals("Signal replacement phone", BackupCipher.open(file.inputStream(), "my portable passphrase"))
  }
  @Test fun portableAuthenticatedBackup() {
    val contents = """{"items":[{"symbol":"XIACY","shares":"1.0025"}],"savedChats":[{"answer":"${"已报告".repeat(125000)}"}]}"""
    val password = "a long passphrase 小米"
    val bytes = BackupCipher.seal(contents, password)
    assertFalse(bytes.toString(Charsets.UTF_8).contains("XIACY"))
    assertEquals(contents, BackupCipher.open(bytes.inputStream(), password))
    assertFalse(bytes.contentEquals(BackupCipher.seal(contents, password)))
    assertThrows(IllegalArgumentException::class.java) { BackupCipher.open(bytes.inputStream(), "wrong passphrase") }
    bytes[bytes.lastIndex] = (bytes.last().toInt() xor 1).toByte()
    assertThrows(IllegalArgumentException::class.java) { BackupCipher.open(bytes.inputStream(), password) }
    assertThrows(IllegalArgumentException::class.java) { BackupCipher.open(ByteArrayInputStream(ByteArray(1_100_000)), password) }
  }
}
