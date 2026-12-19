package dev.saas.demo

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** P1 gate: gateway allowlist, CSRF on forwarded routes, cookies through the gateway, revocation. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AuthGatewayTest(
    @param:LocalServerPort private val port: Int,
) {
    private val app = AppClient(port)

    private fun credentials(email: String) = """{"email":"$email","password":"${TestAuth.PASSWORD}"}"""

    @Test
    fun `sign-in through the gateway sets the shared session cookie, sign-out revokes it`() {
        val email = TestAuth.uniqueEmail("gw")
        val orgId = TestAuth.createOrganization(TestAuth.verifiedUser(email), "gw")

        val signIn = app.post("/api/auth/sign-in/email", credentials(email))
        assertEquals(200, signIn.statusCode(), signIn.body())
        val setCookies = signIn.headers().allValues("set-cookie")
        val session = setCookies.single { it.contains("session_token=") }
        assertTrue(session.startsWith("__Secure-"), session)
        assertTrue(session.contains("Domain=", ignoreCase = true), "parent-domain cookie: $session")
        val cookie = TestAuth.cookieOf(signIn)

        assertEquals(200, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode())
        assertEquals(200, app.get("/api/auth/get-session", cookie).statusCode())

        assertEquals(200, app.post("/api/auth/sign-out", "{}", cookie).statusCode())
        assertEquals(401, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode(), "revoked on the next request")
    }

    @Test
    fun `forwarded state-changing routes need the CSRF token`() {
        val email = TestAuth.uniqueEmail("csrf")
        TestAuth.verifiedUser(email)
        assertEquals(403, app.post("/api/auth/sign-in/email", credentials(email), withCsrf = false).statusCode())
    }

    @Test
    fun `an untrusted Origin is refused by Better Auth behind the gateway`() {
        val email = TestAuth.uniqueEmail("origin")
        TestAuth.verifiedUser(email)
        val evil = AppClient(port, origin = "https://evil.example")
        val response = evil.post("/api/auth/sign-in/email", credentials(email))
        assertEquals(403, response.statusCode(), response.body())
        assertTrue(response.headers().allValues("set-cookie").none { it.contains("session_token=") })
    }

    @Test
    fun `the demo app forwards no account routes and nothing outside its allowlist`() {
        val notForwarded =
            listOf(
                "/api/auth/sign-up/email",
                "/api/auth/request-password-reset",
                "/api/auth/reset-password",
                "/api/auth/organization/create",
                "/api/auth/organization/create-role",
                "/api/auth/organization/has-permission",
            )
        notForwarded.forEach { path -> assertEquals(404, app.post(path, "{}").statusCode(), path) }
        listOf("/api/auth/verify-email?token=x", "/api/auth/reset-password/x", "/api/auth/ok", "/api/auth/list-sessions").forEach { path ->
            assertEquals(404, app.get(path).statusCode(), path)
        }
        // Path traversal towards /internal is rejected before routing.
        val traversal = app.get("/api/auth/get-session/../../internal/authorize").statusCode()
        assertTrue(traversal == 400 || traversal == 404, "traversal answered $traversal")
    }
}
