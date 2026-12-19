package dev.saas.platform.security

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.core.MethodParameter
import org.springframework.http.HttpHeaders
import org.springframework.stereotype.Component
import org.springframework.web.bind.support.WebDataBinderFactory
import org.springframework.web.context.request.NativeWebRequest
import org.springframework.web.method.HandlerMethod
import org.springframework.web.method.support.HandlerMethodArgumentResolver
import org.springframework.web.method.support.ModelAndViewContainer
import org.springframework.web.servlet.HandlerInterceptor
import org.springframework.web.servlet.HandlerMapping

/**
 * Authorizes every request under `/api/organizations/{org}/...` (`org`: the organization's code) with one call to
 * `/internal/authorize`, for the organization in the URL and the permission the handler declares.
 * No session -> 401, not a member or missing permission -> 403, auth service trouble -> 503.
 */
@Component
class TenantAuthorizationInterceptor(
    private val authService: AuthServiceClient,
) : HandlerInterceptor {
    override fun preHandle(request: HttpServletRequest, response: HttpServletResponse, handler: Any): Boolean {
        val required = (handler as? HandlerMethod)?.getMethodAnnotation(RequiresPermission::class.java)
        if (required == null) {
            ApiErrors.write(response, 403, "no_permission_declared")
            return false
        }
        @Suppress("UNCHECKED_CAST")
        val variables = request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE) as? Map<String, String>
        val org = variables?.get("org")
        if (org == null || !ORGANIZATION_CODE.matches(org)) {
            ApiErrors.write(response, 404, "not_found")
            return false
        }
        val cookie = request.getHeader(HttpHeaders.COOKIE)
        if (cookie.isNullOrEmpty()) {
            ApiErrors.write(response, 401, "no_session")
            return false
        }
        return when (val result = authService.authorize(cookie, org, Permission(required.resource, required.action))) {
            is AuthorizationResult.Allowed -> {
                request.setAttribute(PRINCIPAL, TenantPrincipal(result.userId, result.organizationId, result.organizationCode))
                true
            }
            AuthorizationResult.NoSession -> false.also { ApiErrors.write(response, 401, "no_session") }
            AuthorizationResult.NotMember -> false.also { ApiErrors.write(response, 403, "not_member") }
            AuthorizationResult.MissingPermission -> false.also { ApiErrors.write(response, 403, "missing_permission") }
            AuthorizationResult.Unavailable -> false.also { ApiErrors.write(response, 503, "auth_unavailable") }
        }
    }

    companion object {
        /** Organization codes, as in API paths: a letter A-Z first, then three letters or digits. */
        val ORGANIZATION_CODE = Regex("^[A-Z][A-Z0-9]{3}$")
        const val PRINCIPAL = "dev.saas.platform.security.TenantPrincipal"
    }
}

/** Lets tenant handlers take a [TenantPrincipal] parameter. */
@Component
class TenantPrincipalArgumentResolver : HandlerMethodArgumentResolver {
    override fun supportsParameter(parameter: MethodParameter) = parameter.parameterType == TenantPrincipal::class.java

    override fun resolveArgument(
        parameter: MethodParameter,
        mavContainer: ModelAndViewContainer?,
        webRequest: NativeWebRequest,
        binderFactory: WebDataBinderFactory?,
    ): Any =
        webRequest.getAttribute(TenantAuthorizationInterceptor.PRINCIPAL, NativeWebRequest.SCOPE_REQUEST)
            ?: error("TenantPrincipal requested outside an authorized tenant route")
}
