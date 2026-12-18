package dev.saas.demo

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.ObjectMapper
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** P1 gate: 401, 403 (non-member, missing permission), forged org ID, permissions hint; superusers (P2). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class TenantAuthorizationTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)
    private val mapper = ObjectMapper()
    private lateinit var owner: String
    private lateinit var outsider: String
    private lateinit var projectReader: String
    private lateinit var orgId: String
    private lateinit var code: String

    @BeforeAll
    fun setUp() {
        owner = TestAuth.verifiedUser()
        outsider = TestAuth.verifiedUser()
        val readerEmail = TestAuth.uniqueEmail("reader")
        projectReader = TestAuth.verifiedUser(readerEmail)
        orgId = TestAuth.createOrganization(owner, "acme")
        code = TestAuth.organizationCode(orgId)
        TestAuth.createRole(owner, orgId, "project-reader", mapOf("project" to listOf("read")))
        TestAuth.addMember(orgId, readerEmail, "project-reader")
    }

    private fun ping(cookie: String?, org: String = code) = app.get("/api/organizations/$org/ping", cookie)

    @Test
    fun `no session is 401`() {
        assertEquals(401, ping(null).statusCode())
        assertEquals(401, ping("__Secure-better-auth.session_token=forged.value").statusCode())
    }

    @Test
    fun `member with the permission gets the organization from the route`() {
        val response = ping(owner)
        assertEquals(200, response.statusCode())
        val body = mapper.readTree(response.body())
        assertEquals(orgId, body.path("organizationId").asString())
        assertEquals(code, body.path("org").asString())
        assertTrue(body.path("pong").asBoolean())
    }

    @Test
    fun `superadmin and superviewer may read any organization without being members`() {
        for (role in listOf("superadmin", "superviewer")) {
            val cookie = TestAuth.verifiedUser(platformRole = role)
            val response = ping(cookie)
            assertEquals(200, response.statusCode(), "$role: ${response.body()}")
            assertEquals(403, ping(cookie, "Q0Q0").statusCode(), "$role on an unknown organization")
        }
    }

    @Test
    fun `non-member is 403, not 401`() {
        val response = ping(outsider)
        assertEquals(403, response.statusCode())
        assertTrue(response.body().contains("not_member"))
    }

    @Test
    fun `an unknown organization code is 403, like a foreign one`() {
        assertEquals(403, ping(owner, "Z9Z9").statusCode())
    }

    @Test
    fun `a malformed organization code is 404, and the ID is no longer accepted`() {
        for (org in listOf("bad%20id", code.lowercase(), "1ABC", "ABCDE", orgId)) {
            assertEquals(404, ping(owner, org).statusCode(), org)
        }
    }

    @Test
    fun `dynamic role without the permission is 403`() {
        val response = ping(projectReader)
        assertEquals(403, response.statusCode())
        assertTrue(response.body().contains("missing_permission"))
    }

    @Test
    fun `permissions hint matches the role`() {
        val owners = mapper.readTree(app.get("/api/organizations/$code/permissions", owner).body())
        assertEquals(listOf("read", "create", "update", "delete"), owners.path("customer").values().map { it.asString() })
        val readers = mapper.readTree(app.get("/api/organizations/$code/permissions", projectReader).body())
        assertEquals(setOf("project"), readers.propertyNames().toSet())
        assertEquals(403, app.get("/api/organizations/$code/permissions", outsider).statusCode())
        assertEquals(401, app.get("/api/organizations/$code/permissions").statusCode())
    }
}
