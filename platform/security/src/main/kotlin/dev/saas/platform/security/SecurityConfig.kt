package dev.saas.platform.security

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.csrf.CsrfFilter
import org.springframework.security.web.header.writers.CrossOriginOpenerPolicyHeaderWriter.CrossOriginOpenerPolicy
import org.springframework.security.web.header.writers.CrossOriginResourcePolicyHeaderWriter.CrossOriginResourcePolicy
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy
import org.springframework.security.web.header.writers.XXssProtectionHeaderWriter.HeaderValue

/**
 * Fail closed. Health probes and static assets are public. Under `/api/` only these exist:
 * the auth gateway (its own allowlist), the CSRF cookie, and tenant routes under
 * `/api/organizations/` (each authorized by [TenantAuthorizationInterceptor], or effective
 * permissions, which checks membership itself). Everything
 * else under `/api/` is denied. CSRF protection covers every state-changing request, the
 * forwarded auth routes included.
 * There is no Spring login session; Better Auth owns sessions. Not loaded by the non-web
 * schema-update step.
 *
 * Every response carries the security headers below; the strict CSP applies to the built SPA that
 * Spring serves (the Vite dev server serves its own pages in development, see DEPLOYMENT-SECURITY).
 * [RequestGuardFilter] runs before CSRF: fetch-metadata check and request size limit.
 */
@Configuration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class SecurityConfig {
    @Bean
    fun securityFilterChain(http: HttpSecurity, properties: RequestGuardProperties): SecurityFilterChain =
        http
            .addFilterBefore(RequestGuardFilter(properties), CsrfFilter::class.java)
            .headers { headers ->
                headers.contentSecurityPolicy { it.policyDirectives(CONTENT_SECURITY_POLICY) }
                headers.referrerPolicy { it.policy(ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN) }
                headers.permissionsPolicyHeader { it.policy(PERMISSIONS_POLICY) }
                headers.crossOriginOpenerPolicy { it.policy(CrossOriginOpenerPolicy.SAME_ORIGIN) }
                headers.crossOriginResourcePolicy { it.policy(CrossOriginResourcePolicy.SAME_ORIGIN) }
                headers.xssProtection { it.headerValue(HeaderValue.DISABLED) }
                // HSTS is set by nginx, which terminates TLS; frame options DENY and nosniff are defaults.
            }
            .authorizeHttpRequests {
                it.requestMatchers("/actuator/health", "/actuator/health/**").permitAll()
                it.requestMatchers("/api/auth/**", "/api/csrf", "/api/me", "/api/organizations/**").permitAll()
                it.requestMatchers("/actuator/**", "/api/**").denyAll()
                it.anyRequest().permitAll()
            }
            .csrf { it.spa() }
            .sessionManagement { it.sessionCreationPolicy(SessionCreationPolicy.STATELESS) }
            .httpBasic { it.disable() }
            .formLogin { it.disable() }
            .logout { it.disable() }
            .requestCache { it.disable() }
            .build()
}

/** No inline scripts or styles, no eval, nothing from other origins, no framing. */
const val CONTENT_SECURITY_POLICY =
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
        "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

const val PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
