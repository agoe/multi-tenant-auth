package dev.saas.platform.security

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.web.SecurityFilterChain

/**
 * Fail closed. Health probes and static assets are public. Under `/api/` only these exist:
 * the auth gateway (its own allowlist), the CSRF cookie, and tenant routes under
 * `/api/organizations/` (each authorized by [TenantAuthorizationInterceptor], or effective
 * permissions, which checks membership itself). Everything
 * else under `/api/` is denied. CSRF protection covers every state-changing request, the
 * forwarded auth routes included.
 * There is no Spring login session; Better Auth owns sessions. Not loaded by the non-web
 * schema-update step.
 */
@Configuration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class SecurityConfig {
    @Bean
    fun securityFilterChain(http: HttpSecurity): SecurityFilterChain =
        http
            .authorizeHttpRequests {
                it.requestMatchers("/actuator/health", "/actuator/health/**").permitAll()
                it.requestMatchers("/api/auth/**", "/api/csrf", "/api/organizations/**").permitAll()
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
