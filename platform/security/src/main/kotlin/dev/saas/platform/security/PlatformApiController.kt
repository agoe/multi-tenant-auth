package dev.saas.platform.security

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.security.web.csrf.CsrfToken
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import tools.jackson.databind.JsonNode
import tools.jackson.databind.node.JsonNodeFactory

/** Endpoints every app has. */
@RestController
class PlatformApiController(
    private val authService: AuthServiceClient,
) {
    /**
     * Makes Spring issue the XSRF-TOKEN cookie before the SPA's first state-changing request. The
     * SPA echoes the cookie value in the X-XSRF-TOKEN header (Spring Security SPA support). The
     * response body carries no token: the rendered token is masked, only the cookie value is used.
     */
    @GetMapping("/api/csrf")
    fun csrf(token: CsrfToken): Map<String, String> = mapOf("headerName" to token.headerName.also { token.token })

    /**
     * Everything the SPA needs at start, in one call: the user (null when signed out), the session's expiry and whether
     * the browser should refresh it, the organizations the user can open, and for `org` (a slug)
     * role and permissions. The permissions are a UI hint only; every request is authorized on
     * its own. Answered by the auth service from its cache (AUTH-SERVICE.md).
     */
    @GetMapping(ME_PATH)
    fun me(
        @RequestParam(required = false) org: String?,
        @RequestParam(required = false, defaultValue = "false") invitations: Boolean,
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): JsonNode? {
        if (org != null && !SLUG.matches(org)) return null.also { ApiErrors.write(response, 404, "not_found") }
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store")
        // Signed out is an answer, not an error (as Better Auth's get-session): {"user": null}.
        val signedOut = JsonNodeFactory.instance.objectNode().putNull("user")
        val cookie = request.getHeader(HttpHeaders.COOKIE)
        if (cookie.isNullOrEmpty()) return signedOut
        val (status, json) = authService.context(cookie, org, invitations) ?: return null.also { ApiErrors.write(response, 503, "auth_unavailable") }
        return when {
            status == 401 -> signedOut
            status != 200 || json == null -> null.also { ApiErrors.write(response, 503, "auth_unavailable") }
            else -> json
        }
    }

    /**
     * Effective permissions in an organization, for navigation and record actions. A UI hint
     * only: every request is authorized on its own. Excluded from the tenant interceptor, because
     * it needs no single permission; membership is still required (403 otherwise).
     */
    @GetMapping(TenantWebConfig.PERMISSIONS_PATH)
    fun permissions(
        @PathVariable org: String,
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): JsonNode? {
        if (!TenantAuthorizationInterceptor.ORGANIZATION_CODE.matches(org)) return null.also { ApiErrors.write(response, 404, "not_found") }
        val cookie = request.getHeader(HttpHeaders.COOKIE)
        if (cookie.isNullOrEmpty()) return null.also { ApiErrors.write(response, 401, "no_session") }
        val (status, json) = authService.permissions(cookie, org) ?: return null.also { ApiErrors.write(response, 503, "auth_unavailable") }
        return when {
            status == 401 -> null.also { ApiErrors.write(response, 401, "no_session") }
            status != 200 || json == null -> null.also { ApiErrors.write(response, 503, "auth_unavailable") }
            json.path("reason").asString() == "not_member" -> null.also { ApiErrors.write(response, 403, "not_member") }
            else -> json.path("permissions")
        }
    }

    companion object {
        const val ME_PATH = "/api/me"
        private val SLUG = Regex("^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$")
    }
}
