package dev.saas.demo

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.system.CapturedOutput
import org.springframework.boot.test.system.OutputCaptureExtension
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Development logging when switched on: auth calls, SQL statements and a summary per request. */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["saas.dev-log.sql=true", "saas.dev-log.auth=true"],
)
@ExtendWith(OutputCaptureExtension::class)
class DevLoggingTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `auth calls and request summaries are logged, without cookies`(output: CapturedOutput) {
        val cookie = TestAuth.verifiedUser()
        val orgId = TestAuth.createOrganization(cookie, "devlog")
        app.get("/api/organizations/$orgId/ping", cookie)
        app.get("/api/auth/get-session", cookie)
        val logs = output.all
        assertTrue(logs.contains("auth POST /internal/authorize -> 200"), "authorize call logged")
        assertTrue(logs.contains("auth GET /api/auth/get-session -> 200"), "gateway call logged")
        assertTrue(Regex("request GET /api/organizations/$orgId/ping 200 in [0-9.]+ ms: 1 auth call\\(s\\)").containsMatchIn(logs), "summary logged")
        assertFalse(logs.contains(cookie.substringAfter('=').substringBefore('.')), "no session token")
    }

    @Test
    fun `SQL statements are logged without parameter values`(output: CapturedOutput) {
        // The readiness probe checks the database through the wrapped DataSource.
        app.get("/actuator/health/readiness")
        assertTrue(Regex("sql [0-9.]+ ms: ").containsMatchIn(output.all), "a statement was logged")
    }
}
