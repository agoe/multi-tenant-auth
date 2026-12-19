package dev.saas.platform.security

import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.context.annotation.Configuration
import org.springframework.web.method.support.HandlerMethodArgumentResolver
import org.springframework.web.servlet.config.annotation.InterceptorRegistry
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer

@Configuration
@EnableConfigurationProperties(AuthGatewayProperties::class, RequestGuardProperties::class)
class TenantWebConfig(
    private val tenantAuthorization: TenantAuthorizationInterceptor,
    private val principalResolver: TenantPrincipalArgumentResolver,
) : WebMvcConfigurer {
    override fun addInterceptors(registry: InterceptorRegistry) {
        registry.addInterceptor(tenantAuthorization)
            .addPathPatterns("/api/organizations/**")
            .excludePathPatterns(PERMISSIONS_PATH, ADMINISTRATION_PATH)
    }

    override fun addArgumentResolvers(resolvers: MutableList<HandlerMethodArgumentResolver>) {
        resolvers.add(principalResolver)
    }

    companion object {
        /** Effective permissions; membership is checked by the endpoint itself. */
        const val PERMISSIONS_PATH = "/api/organizations/{org}/permissions"

        /**
         * The account app's members and roles pages in one read. Like [PERMISSIONS_PATH] it needs no
         * single permission: the auth service checks membership and returns only what the caller may see.
         */
        const val ADMINISTRATION_PATH = "/api/organizations/{org}/administration"
    }
}
