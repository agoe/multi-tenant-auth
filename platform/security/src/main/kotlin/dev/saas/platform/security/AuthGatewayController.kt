package dev.saas.platform.security

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.http.server.PathContainer
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.util.pattern.PathPattern
import org.springframework.web.util.pattern.PathPatternParser
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/**
 * Forwards an explicit allowlist of `(method, path)` pairs under `/api/auth/` to the auth service
 * (SPRING-SECURITY.md, MULTI-APP.md). Every other auth path is 404. `/internal/` is never reachable.
 *
 * - Request: only Cookie, Origin, Referer, Content-Type, Accept and User-Agent travel on, plus
 *   X-Real-IP set to the client address Spring resolved (nginx is the only trusted proxy). All
 *   inbound X-Forwarded-*, Forwarded and X-Real-IP headers are dropped.
 * - Response: status, every Set-Cookie, Content-Type, Location and Cache-Control are passed back.
 *   No redirect is followed.
 * - Bounded body size and timeouts; an unreachable auth service is 503. Nothing is logged.
 */
@ConfigurationProperties("saas.auth-gateway")
class AuthGatewayProperties(
    /** "METHOD /path" pairs under /api/auth, e.g. "POST /sign-in/email". */
    val routes: List<String> = emptyList(),
    val maxBodyBytes: Int = 65_536,
)

@RestController
class AuthGatewayController(
    @Value("\${saas.auth-service.url}") authServiceUrl: String,
    properties: AuthGatewayProperties,
) {
    private val baseUri = URI.create(authServiceUrl.trimEnd('/'))
    private val maxBodyBytes = properties.maxBodyBytes
    private val allowlist: List<Pair<String, PathPattern>> = properties.routes.filter { it.isNotBlank() }.map(::parseRoute)
    private val http =
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build()

    @RequestMapping("/api/auth/**")
    fun forward(request: HttpServletRequest, response: HttpServletResponse) {
        val subPath = request.requestURI.removePrefix(request.contextPath).removePrefix("/api/auth")
        if (!isAllowed(request.method, subPath)) {
            ApiErrors.write(response, 404, "not_found")
            return
        }
        val body = readBounded(request) ?: return ApiErrors.write(response, 413, "too_large")

        val target = baseUri.resolve("/api/auth$subPath" + (request.queryString?.let { "?$it" } ?: ""))
        val upstream =
            HttpRequest.newBuilder(target)
                .timeout(Duration.ofSeconds(10))
                .method(request.method, if (body.isEmpty()) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofByteArray(body))
                .apply {
                    FORWARDED_REQUEST_HEADERS.forEach { name -> request.getHeader(name)?.let { header(name, it) } }
                    header("X-Real-IP", request.remoteAddr)
                }
                .build()

        val reply =
            try {
                DevLog.authCall(request.method, "/api/auth$subPath", { http.send(upstream, HttpResponse.BodyHandlers.ofByteArray()) }) { it.statusCode() }
            } catch (_: IOException) {
                return ApiErrors.write(response, 503, "auth_unavailable")
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return ApiErrors.write(response, 503, "auth_unavailable")
            }
        if (reply.statusCode() >= 500) return ApiErrors.write(response, 503, "auth_unavailable")

        response.status = reply.statusCode()
        reply.headers().allValues("set-cookie").forEach { response.addHeader("Set-Cookie", it) }
        FORWARDED_RESPONSE_HEADERS.forEach { name -> reply.headers().firstValue(name).ifPresent { response.setHeader(name, it) } }
        response.outputStream.write(reply.body())
    }

    private fun isAllowed(method: String, subPath: String): Boolean {
        val path = PathContainer.parsePath(subPath)
        return allowlist.any { (allowedMethod, pattern) -> allowedMethod == method && pattern.matches(path) }
    }

    private fun readBounded(request: HttpServletRequest): ByteArray? {
        if (request.contentLengthLong > maxBodyBytes) return null
        val bytes = request.inputStream.readNBytes(maxBodyBytes + 1)
        return if (bytes.size > maxBodyBytes) null else bytes
    }

    companion object {
        private val FORWARDED_REQUEST_HEADERS = listOf("Cookie", "Origin", "Referer", "Content-Type", "Accept", "User-Agent")
        private val FORWARDED_RESPONSE_HEADERS = listOf("Content-Type", "Location", "Cache-Control")

        /** "POST /sign-in/email" or "GET /reset-password/{token}". */
        internal fun parseRoute(route: String): Pair<String, PathPattern> {
            val (method, path) = route.trim().split(Regex("\\s+"), limit = 2).also {
                require(it.size == 2 && it[1].startsWith("/")) { "Invalid auth gateway route '$route'" }
            }
            return method.uppercase() to PathPatternParser.defaultInstance.parse(path)
        }
    }
}
