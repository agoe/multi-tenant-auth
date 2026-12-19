package dev.saas.platform.security

/** A permission from the static vocabulary, e.g. `customer:read`. */
data class Permission(val resource: String, val action: String) {
    override fun toString() = "$resource:$action"
}

/**
 * Declares the permission a tenant endpoint under `/api/organizations/{org}/...` requires. Every
 * handler under that path must carry it; one without it is refused (fail closed).
 */
@Target(AnnotationTarget.FUNCTION)
@Retention(AnnotationRetention.RUNTIME)
annotation class RequiresPermission(val resource: String, val action: String)

/**
 * The authorized caller of a tenant request. [organizationId] is the organization from the route
 * that was authorized, never from the body or the session's active organization. [org] is that
 * organization's immutable 4-character code (as in the route, confirmed by the auth service): the tenant key of the
 * business tables (column `org`).
 */
data class TenantPrincipal(val userId: String, val organizationId: String, val org: String)
