package dev.saas.account

import dev.saas.platform.security.ApiErrors
import dev.saas.platform.security.AuthServiceClient
import dev.saas.platform.security.TenantAuthorizationInterceptor
import dev.saas.platform.security.TenantWebConfig
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.RestController
import tools.jackson.databind.JsonNode

/**
 * The members and roles pages of one organization in one read, answered by the auth service from
 * its cache (AUTH-SERVICE.md, `/internal/organization-admin`). Excluded from the tenant interceptor:
 * the page needs no single permission, and the auth service checks membership (403 otherwise).
 * Changes still go through the forwarded Better Auth and /platform routes.
 */
@RestController
class OrganizationAdminController(
    private val authService: AuthServiceClient,
) {
    @GetMapping(TenantWebConfig.ADMINISTRATION_PATH)
    fun organization(
        @PathVariable org: String,
        request: HttpServletRequest,
        response: HttpServletResponse,
    ): JsonNode? {
        if (!TenantAuthorizationInterceptor.ORGANIZATION_CODE.matches(org)) return null.also { ApiErrors.write(response, 404, "not_found") }
        val cookie = request.getHeader(HttpHeaders.COOKIE)
        if (cookie.isNullOrEmpty()) return null.also { ApiErrors.write(response, 401, "no_session") }
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store")
        val (status, json) = authService.organizationAdmin(cookie, org) ?: return null.also { ApiErrors.write(response, 503, "auth_unavailable") }
        return when {
            status == 401 -> null.also { ApiErrors.write(response, 401, "no_session") }
            status != 200 || json == null -> null.also { ApiErrors.write(response, 503, "auth_unavailable") }
            json.path("reason").asString() == "not_member" -> null.also { ApiErrors.write(response, 403, "not_member") }
            else -> json
        }
    }
}
