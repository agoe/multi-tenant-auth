package dev.saas.platform.persistence

import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicInteger

/**
 * Application-assigned business IDs (MULTI-TENANCY.md "IDs"): 24 lowercase hex characters in the
 * ObjectId layout, as in modern-spring-ui: 4 bytes seconds since the epoch, 5 random bytes per
 * process, 3 bytes counter. Opaque; never used for authorization.
 */
object ObjectIds {
    val PATTERN = Regex("^[0-9a-f]{24}$")
    private val random = SecureRandom()
    private val processPart = ByteArray(5).also(random::nextBytes)
    private val counter = AtomicInteger(random.nextInt())

    fun new(): String {
        val bytes = ByteArray(12)
        val seconds = (System.currentTimeMillis() / 1000).toInt()
        for (i in 0..3) bytes[i] = (seconds ushr (24 - 8 * i)).toByte()
        processPart.copyInto(bytes, 4)
        val count = counter.getAndIncrement()
        for (i in 0..2) bytes[9 + i] = (count ushr (16 - 8 * i)).toByte()
        return bytes.joinToString("") { "%02x".format(java.util.Locale.ROOT, it) }
    }

    fun isValid(id: String?): Boolean = id != null && PATTERN.matches(id)
}
