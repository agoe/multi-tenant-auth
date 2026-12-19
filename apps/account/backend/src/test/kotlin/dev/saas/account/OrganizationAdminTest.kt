package dev.saas.account

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.ObjectMapper
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** GET /api/organizations/{org}/administration: the members and roles pages in one cached read. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class OrganizationAdminTest(
    @param:LocalServerPort port: Int,
) {
    private val app = AppClient(port)
    private val json = ObjectMapper()

    @Test
    fun `owners get members, invitations and the role catalog, outsiders 403, no session 401, malformed 404`() {
        val ownerEmail = TestAuth.uniqueEmail("owner")
        val owner = TestAuth.verifiedUser(ownerEmail)
        val orgId = TestAuth.createOrganization(owner, "admin")
        val code = TestAuth.organizationCode(orgId)
        val memberEmail = TestAuth.uniqueEmail("member")
        val member = TestAuth.verifiedUser(memberEmail)
        TestAuth.addMember(orgId, memberEmail, "member")

        val res = app.get("/api/organizations/$code/administration", owner)
        assertEquals(200, res.statusCode(), res.body())
        assertEquals("no-store", res.headers().firstValue("Cache-Control").orElse(""))
        val body = json.readTree(res.body())
        assertEquals(code, body.path("organization").path("code").asString())
        val members = body.path("members")
        val emails: Set<String> = (0 until members.size()).map { members.get(it).path("email").asString() }.toSet()
        assertEquals(setOf(ownerEmail, memberEmail), emails)
        assertTrue(body.path("invitations").isArray)
        assertTrue(body.path("canInvite").asBoolean())
        assertTrue(body.path("catalog").path("canManageRoles").asBoolean())

        val plain = json.readTree(app.get("/api/organizations/$code/administration", member).body())
        assertTrue(plain.path("invitations").isNull, "a plain member does not see invitations")
        assertEquals(false, plain.path("canInvite").asBoolean())

        assertEquals(403, app.get("/api/organizations/$code/administration", TestAuth.verifiedUser()).statusCode())
        assertEquals(403, app.get("/api/organizations/Q7Q7/administration", owner).statusCode(), "unknown looks like foreign")
        assertEquals(401, app.get("/api/organizations/$code/administration").statusCode())
        assertEquals(404, app.get("/api/organizations/acme/administration", owner).statusCode())
    }

    @Test
    fun `superviewers read every organization`() {
        val owner = TestAuth.verifiedUser()
        val code = TestAuth.organizationCode(TestAuth.createOrganization(owner, "viewed"))
        val viewer = TestAuth.verifiedUser(platformRole = "superviewer")
        val res = app.get("/api/organizations/$code/administration", viewer)
        assertEquals(200, res.statusCode(), res.body())
        assertEquals(false, json.readTree(res.body()).path("catalog").path("canManageRoles").asBoolean())
    }
}
