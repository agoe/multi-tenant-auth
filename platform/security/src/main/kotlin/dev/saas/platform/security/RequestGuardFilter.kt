package dev.saas.platform.security

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.web.filter.OncePerRequestFilter

@ConfigurationProperties("saas.request-guard")
class RequestGuardProperties(
    /** Largest request body accepted under /api/ (the auth gateway has its own, smaller bound). */
    val maxBodyBytes: Long = 262_144,
)

/**
 * Two cheap checks on every state-changing request under `/api/`, before CSRF:
 *
 * - Fetch metadata: a browser marks a request from another site, or from another app of the same
 *   site (`same-site`, e.g. demo.<domain> calling account.<domain>), in `Sec-Fetch-Site`; such
 *   requests are refused with 403. Clients without the header (not browsers) fall through to CSRF.
 * - Size: a declared body over the limit is 413; a body without a declared length is 411.
 */
class RequestGuardFilter(private val properties: RequestGuardProperties) : OncePerRequestFilter() {
    override fun shouldNotFilter(request: HttpServletRequest): Boolean =
        request.method in SAFE_METHODS || !request.requestURI.removePrefix(request.contextPath).startsWith("/api/")

    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val site = request.getHeader("Sec-Fetch-Site")
        when {
            site != null && site != "same-origin" && site != "none" -> ApiErrors.write(response, 403, "cross_site")
            request.getHeader("Transfer-Encoding") != null && request.contentLengthLong < 0 -> ApiErrors.write(response, 411, "length_required")
            request.contentLengthLong > properties.maxBodyBytes -> ApiErrors.write(response, 413, "too_large")
            else -> chain.doFilter(request, response)
        }
    }

    companion object {
        private val SAFE_METHODS = setOf("GET", "HEAD", "OPTIONS", "TRACE")
    }
}
