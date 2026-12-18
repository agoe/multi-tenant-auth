package dev.saas.account

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/** The account app forwards the account routes; a session it creates works in any app. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AccountGatewayTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `sign-up is gone, password reset and the invitation routes are forwarded`() {
        val email = TestAuth.uniqueEmail("account")
        val signUp = app.post("/api/auth/sign-up/email", """{"email":"$email","password":"${TestAuth.PASSWORD}","name":"A"}""")
        assertEquals(404, signUp.statusCode(), "sign-up is not forwarded")
        assertEquals(404, app.post("/api/auth/organization/create", """{"name":"x","slug":"x"}""").statusCode())
        TestAuth.verifiedUser(email)
        val reset = app.post("/api/auth/request-password-reset", """{"email":"$email","redirectTo":"${TestAuth.origin}/reset-password"}""")
        assertEquals(200, reset.statusCode(), reset.body())
        assertEquals(400, app.get("/api/auth/invitation/details?id=unknown").statusCode(), "forwarded, and unknown")
        assertEquals(400, app.post("/api/auth/invitation/sign-up", """{"invitationId":"unknown","name":"x","password":"${TestAuth.PASSWORD}"}""").statusCode())
    }

    @Test
    fun `platform routes are forwarded and checked by platform role`() {
        val superadmin = TestAuth.verifiedUser(platformRole = "superadmin")
        val user = TestAuth.verifiedUser()
        assertEquals(200, app.get("/api/auth/platform/organizations", superadmin).statusCode())
        assertEquals(403, app.get("/api/auth/platform/organizations", user).statusCode())
        assertEquals(401, app.get("/api/auth/platform/organizations").statusCode())
    }

    @Test
    fun `custom role routes are forwarded`() {
        val owner = TestAuth.verifiedUser()
        val orgId = TestAuth.createOrganization(owner, "roles")
        assertEquals(200, app.get("/api/auth/roles/catalog?organizationId=$orgId", owner).statusCode())
        val create = app.post(
            "/api/auth/organization/create-role",
            """{"organizationId":"$orgId","role":"customer-reader","permission":{"customer":["read"]}}""",
            owner,
        )
        assertEquals(200, create.statusCode(), create.body())
        val update = app.post(
            "/api/auth/organization/update-role",
            """{"organizationId":"$orgId","roleName":"customer-reader","data":{"permission":{"customer":["read","update"]}}}""",
            owner,
        )
        assertEquals(200, update.statusCode(), update.body())
        val delete = app.post("/api/auth/organization/delete-role", """{"organizationId":"$orgId","roleName":"customer-reader"}""", owner)
        assertEquals(200, delete.statusCode(), delete.body())
        val platform = app.post("/api/auth/platform/organization/create-role", """{"organizationId":"$orgId","role":"x","permission":{}}""", owner)
        assertEquals(403, platform.statusCode(), "forwarded, and refused to a non-superuser")
    }

    @Test
    fun `tenant routes do not exist in the account app`() {
        val cookie = TestAuth.verifiedUser()
        val status = app.get("/api/organizations/x/ping", cookie).statusCode()
        assertTrue(status == 403 || status == 404, "answered $status")
    }
}
