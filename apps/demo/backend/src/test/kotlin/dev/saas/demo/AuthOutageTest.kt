package dev.saas.demo

import dev.saas.platform.testing.AppClient
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertEquals

/** P1 gate: an unreachable auth service fails closed with 503, never 200 or 401. */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["saas.auth-service.url=http://127.0.0.1:9"],
)
class AuthOutageTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `tenant routes, permissions and the gateway answer 503`() {
        val cookie = "__Secure-better-auth.session_token=some.value"
        assertEquals(503, app.get("/api/organizations/ORG1/ping", cookie).statusCode())
        assertEquals(503, app.get("/api/organizations/ORG1/permissions", cookie).statusCode())
        assertEquals(503, app.post("/api/auth/sign-in/email", """{"email":"a@b.c","password":"x"}""").statusCode())
    }

    @Test
    fun `readiness stays up, the auth component shows the outage`() {
        assertEquals(200, app.get("/actuator/health/readiness").statusCode())
        assertEquals(503, app.get("/actuator/health").statusCode())
    }
}
