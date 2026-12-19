package dev.saas.demo

import dev.saas.platform.security.CONTENT_SECURITY_POLICY
import dev.saas.platform.security.PERMISSIONS_POLICY
import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.system.CapturedOutput
import org.springframework.boot.test.system.OutputCaptureExtension
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** P3: security headers and CSP, fetch metadata, request size, session expiry, log hygiene. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension::class)
class HardeningTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `the SPA and the API carry the security headers`() {
        for (path in listOf("/", "/o/acme", "/api/csrf")) {
            val headers = app.get(path).headers()
            assertEquals(CONTENT_SECURITY_POLICY, headers.firstValue("Content-Security-Policy").orElse(null), path)
            assertEquals("DENY", headers.firstValue("X-Frame-Options").orElse(null), path)
            assertEquals("nosniff", headers.firstValue("X-Content-Type-Options").orElse(null), path)
            assertEquals("strict-origin-when-cross-origin", headers.firstValue("Referrer-Policy").orElse(null), path)
            assertEquals(PERMISSIONS_POLICY, headers.firstValue("Permissions-Policy").orElse(null), path)
            assertEquals("same-origin", headers.firstValue("Cross-Origin-Opener-Policy").orElse(null), path)
        }
        for (directive in listOf("script-src 'self'", "style-src 'self'", "frame-ancestors 'none'", "object-src 'none'")) {
            assertTrue(CONTENT_SECURITY_POLICY.contains(directive), directive)
        }
        assertFalse(CONTENT_SECURITY_POLICY.contains("unsafe"), "no unsafe-inline or unsafe-eval")
    }

    @Test
    fun `writes without a matching CSRF token are refused and have no effect`() {
        val email = TestAuth.uniqueEmail("csrf")
        val cookie = TestAuth.verifiedUser(email)
        val orgId = TestAuth.createOrganization(cookie, "csrf")
        val writes =
            listOf(
                "/api/auth/sign-out" to "{}",
                "/api/auth/sign-in/email" to """{"email":"$email","password":"${TestAuth.PASSWORD}"}""",
                "/api/organizations/${TestAuth.organizationCode(orgId)}/ping" to "{}",
            )
        for ((path, body) in writes) {
            assertEquals(403, app.post(path, body, cookie, withCsrf = false).statusCode(), "$path without a token")
            val mismatched =
                app.post(path, body, "$cookie; XSRF-TOKEN=aaaa", withCsrf = false, headers = mapOf("X-XSRF-TOKEN" to "bbbb"))
            assertEquals(403, mismatched.statusCode(), "$path with a token that does not match the cookie")
            val headerOnly = app.post(path, body, cookie, withCsrf = false, headers = mapOf("X-XSRF-TOKEN" to "bbbb"))
            assertEquals(403, headerOnly.statusCode(), "$path with a header but no cookie")
        }
        assertEquals(200, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode(), "the refused sign-out did nothing")
        assertEquals(200, app.post("/api/auth/sign-out", "{}", cookie).statusCode(), "with the token it works")
        assertEquals(401, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode())
    }

    @Test
    fun `state-changing requests from another site or another app of the site are refused`() {
        val cookie = TestAuth.verifiedUser()
        for (site in listOf("cross-site", "same-site")) {
            val response = app.post("/api/auth/sign-out", "{}", cookie, headers = mapOf("Sec-Fetch-Site" to site))
            assertEquals(403, response.statusCode(), site)
            assertTrue(response.body().contains("cross_site"), site)
        }
        val sameOrigin = app.post("/api/auth/get-session", "{}", cookie, headers = mapOf("Sec-Fetch-Site" to "same-origin"))
        assertTrue(sameOrigin.statusCode() != 403, "same-origin passes the guard (${sameOrigin.statusCode()})")
        assertEquals(200, app.get("/api/auth/get-session", cookie, mapOf("Sec-Fetch-Site" to "cross-site")).statusCode(), "reads are not refused")
    }

    @Test
    fun `oversized request bodies are refused before anything else`() {
        val big = """{"x":"${"a".repeat(300 * 1024)}"}"""
        assertEquals(413, app.post("/api/organizations/x/ping", big).statusCode())
        assertEquals(413, app.post("/api/auth/sign-in/email", """{"email":"a@example.test","password":"${"x".repeat(70 * 1024)}"}""").statusCode())
    }

    @Test
    fun `the account app's administration read does not exist in the demo app`() {
        val cookie = TestAuth.verifiedUser()
        val code = TestAuth.organizationCode(TestAuth.createOrganization(cookie, "noadmin"))
        assertEquals(404, app.get("/api/organizations/$code/administration", cookie).statusCode())
    }

    @Test
    fun `an expired session is 401`() {
        val email = TestAuth.uniqueEmail("expiry")
        val cookie = TestAuth.verifiedUser(email)
        val orgId = TestAuth.createOrganization(cookie, "expiry")
        assertEquals(200, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode())
        TestAuth.expireSessions(email)
        assertEquals(401, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie).statusCode())
    }

    @Test
    fun `no passwords, cookies or tokens in the logs`(output: CapturedOutput) {
        val email = TestAuth.uniqueEmail("logs")
        val cookie = TestAuth.verifiedUser(email)
        val orgId = TestAuth.createOrganization(cookie, "logs")
        app.post("/api/auth/sign-in/email", """{"email":"$email","password":"wrong password 123"}""")
        app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", cookie)
        app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/ping", "$cookie; extra=forged")
        app.post("/api/auth/sign-out", "{}", cookie)
        val token = cookie.substringAfter('=').substringBefore(';').substringBefore('.').substringBefore("%2E")
        assertTrue(token.length >= 16, "session token found in the cookie")
        val logs = output.all
        for ((name, value) in mapOf("password" to TestAuth.PASSWORD, "wrong password" to "wrong password 123", "session token" to token)) {
            assertFalse(logs.contains(value), "$name appears in the logs")
        }
    }
}
