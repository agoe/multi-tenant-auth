package dev.saas.demo

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.JsonNode
import tools.jackson.databind.ObjectMapper
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** GET /api/me: the SPA's one start-up call (user, organizations, role and permissions). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MeEndpointTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)
    private val mapper = ObjectMapper()
    private lateinit var owner: String
    private lateinit var reader: String
    private lateinit var orgId: String
    private lateinit var slug: String

    @BeforeAll
    fun setUp() {
        owner = TestAuth.verifiedUser()
        val readerEmail = TestAuth.uniqueEmail("reader")
        reader = TestAuth.verifiedUser(readerEmail)
        orgId = TestAuth.createOrganization(owner, "me")
        TestAuth.createRole(owner, orgId, "customer-reader", mapOf("customer" to listOf("read")))
        TestAuth.addMember(orgId, readerEmail, "customer-reader")
        slug = me(owner).path("organizations").first { it.path("id").asString() == orgId }.path("slug").asString()
    }

    private fun me(cookie: String?, org: String? = null): JsonNode {
        val response = app.get(if (org == null) "/api/me" else "/api/me?org=$org", cookie)
        assertEquals(200, response.statusCode(), response.body())
        assertEquals("no-store", response.headers().firstValue("Cache-Control").orElse(""))
        return mapper.readTree(response.body())
    }

    @Test
    fun `signed out is user null, a malformed slug 404`() {
        assertTrue(me(null).path("user").isNull)
        assertTrue(me("__Secure-better-auth.session_token=forged.value").path("user").isNull)
        assertEquals(404, app.get("/api/me?org=Bad%20Slug", owner).statusCode())
    }

    @Test
    fun `the user, their organizations, and role and permissions in the requested one`() {
        val body = me(reader, slug)
        assertEquals("user", body.path("user").path("platformRole").asString())
        assertEquals(listOf(orgId), body.path("organizations").toList().map { it.path("id").asString() })
        val org = body.path("organization")
        assertEquals(orgId, org.path("id").asString())
        assertEquals("customer-reader", org.path("role").asString())
        assertEquals(listOf("read"), org.path("permissions").path("customer").toList().map { it.asString() })
        assertTrue(org.path("permissions").path("project").isMissingNode)
    }

    @Test
    fun `an organization the user cannot open is not_member, whether it exists or not`() {
        val outsider = TestAuth.verifiedUser()
        assertEquals("not_member", me(outsider, slug).path("organization").path("reason").asString())
        assertEquals("not_member", me(outsider, "no-such-organization").path("organization").path("reason").asString())
    }

    @Test
    fun `a role change shows on the next call`() {
        assertTrue(me(reader, slug).path("organization").path("permissions").path("customer").none { it.asString() == "update" })
        TestAuth.updateRole(owner, orgId, "customer-reader", mapOf("customer" to listOf("read", "update")))
        assertTrue(me(reader, slug).path("organization").path("permissions").path("customer").any { it.asString() == "update" })
        TestAuth.updateRole(owner, orgId, "customer-reader", mapOf("customer" to listOf("read")))
    }
}
