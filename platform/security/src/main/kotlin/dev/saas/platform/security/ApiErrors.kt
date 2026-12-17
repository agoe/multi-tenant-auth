package dev.saas.platform.security

import jakarta.servlet.http.HttpServletResponse

/** Status policy (SPRING-SECURITY.md): small JSON bodies, never upstream details. */
object ApiErrors {
    fun write(response: HttpServletResponse, status: Int, reason: String) {
        response.status = status
        response.contentType = "application/json"
        response.setHeader("Cache-Control", "no-store")
        response.writer.write("""{"status":$status,"reason":"$reason"}""")
    }
}
