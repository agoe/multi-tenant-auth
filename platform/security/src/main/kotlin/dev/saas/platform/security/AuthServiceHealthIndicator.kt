package dev.saas.platform.security

import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.health.contributor.AbstractHealthIndicator
import org.springframework.boot.health.contributor.Health
import org.springframework.http.client.SimpleClientHttpRequestFactory
import org.springframework.stereotype.Component
import org.springframework.web.client.RestClient
import java.time.Duration

/**
 * Reports whether the private auth service is ready. Shown in /actuator/health; deliberately
 * not part of the readiness group: when the auth service is down, Spring stays up and answers
 * protected requests with 503 (fail closed), see SPRING-SECURITY.
 */
@Component("authService")
class AuthServiceHealthIndicator(
    @Value("\${saas.auth-service.url}") authServiceUrl: String,
) : AbstractHealthIndicator("Auth service health check failed") {
    private val client =
        RestClient.builder()
            .baseUrl(authServiceUrl)
            .requestFactory(
                SimpleClientHttpRequestFactory().apply {
                    setConnectTimeout(Duration.ofSeconds(2))
                    setReadTimeout(Duration.ofSeconds(2))
                },
            )
            .build()

    override fun doHealthCheck(builder: Health.Builder) {
        val status = client.get().uri("/health/ready").retrieve().toBodilessEntity().statusCode
        if (status.is2xxSuccessful) builder.up() else builder.down()
    }
}
