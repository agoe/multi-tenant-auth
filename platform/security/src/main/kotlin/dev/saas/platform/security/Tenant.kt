package dev.saas.platform.security

/** A permission from the static vocabulary, e.g. `customer:read`. */
data class Permission(val resource: String, val action: String) {
    override fun toString() = "$resource:$action"
}

/**
 * Declares the permission a tenant endpoint under `/api/organizations/{orgId}/...` requires. Every
 * handler under that path must carry it; one without it is refused (fail closed).
 */
@Target(AnnotationTarget.FUNCTION)
@Retention(AnnotationRetention.RUNTIME)
annotation class RequiresPermission(val resource: String, val action: String)

/**
 * The authorized caller of a tenant request. [organizationId] is the organization from the route
 * that was authorized, never from the body or the session's active organization.
 */
data class TenantPrincipal(val userId: String, val organizationId: String)
