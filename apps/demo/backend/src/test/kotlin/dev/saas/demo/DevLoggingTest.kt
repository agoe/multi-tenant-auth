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
        app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie)
        app.get("/api/auth/get-session", cookie)
        // The summary is written when the filter finishes, which can be just after the client has
        // read the response: wait for it rather than race it.
        val summary = Regex("request GET /api/organizations/${TestAuth.organizationCode(orgId)}/ping 200 in [0-9.]+ ms: 1 auth call\\(s\\)")
        val logs = awaitLogs(output) { summary.containsMatchIn(it) }
        assertTrue(logs.contains("auth POST /internal/authorize -> 200"), "authorize call logged")
        assertTrue(logs.contains("auth GET /api/auth/get-session -> 200"), "gateway call logged")
        assertTrue(summary.containsMatchIn(logs), "summary logged")
        assertFalse(logs.contains(cookie.substringAfter('=').substringBefore('.')), "no session token")
    }

    @Test
    fun `SQL statements are logged without parameter values`(output: CapturedOutput) {
        // Listing customers runs a query with the organization ID as a parameter.
        val cookie = TestAuth.verifiedUser()
        val code = TestAuth.organizationCode(TestAuth.createOrganization(cookie, "devlogsql"))
        app.get("/api/organizations/$code/customers", cookie)
        val statement = Regex("sql [0-9.]+ ms: select .*customer.*")
        val logs = awaitLogs(output) { statement.containsMatchIn(it) }
        assertTrue(statement.containsMatchIn(logs), "a statement was logged")
        val sqlLines = logs.lines().filter { "sql " in it && " ms: " in it }
        assertFalse(sqlLines.any { code in it }, "no parameter values (the organization code is bound)")
    }

    @Test
    fun `a customer's projects without search text run one statement, with no name filter`(output: CapturedOutput) {
        val cookie = TestAuth.verifiedUser()
        val base = "/api/organizations/${TestAuth.organizationCode(TestAuth.createOrganization(cookie, "devlogproj"))}"
        val customer = app.post("$base/customers", """{"name":"Projects Inc"}""", cookie)
        assertTrue(customer.statusCode() == 201, customer.body())
        val customerId = Regex("\"id\":\"([0-9a-f]{24})\"").find(customer.body())!!.groupValues[1]
        assertTrue(app.post("$base/projects", """{"name":"P1","customerId":"$customerId"}""", cookie).statusCode() == 201)
        app.get("$base/projects?customerId=$customerId&q=", cookie)
        val summary = Regex("request GET $base/projects 200 in [0-9.]+ ms: 1 auth call\\(s\\) [0-9.]+ ms, 1 SQL statement\\(s\\)")
        val logs = awaitLogs(output) { summary.containsMatchIn(it) }
        assertTrue(summary.containsMatchIn(logs), "exactly one SQL statement")
        assertFalse(logs.lines().any { "from demo.project" in it && " like " in it }, "no LIKE without search text")
    }

    private fun awaitLogs(output: CapturedOutput, done: (String) -> Boolean): String {
        val until = System.nanoTime() + 5_000_000_000
        while (!done(output.all) && System.nanoTime() < until) Thread.sleep(25)
        return output.all
    }
}
