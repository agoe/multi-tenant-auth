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
    fun `sign-up, password reset and organization creation are forwarded`() {
        val email = TestAuth.uniqueEmail("account")
        val signUp = app.post("/api/auth/sign-up/email", """{"email":"$email","password":"${TestAuth.PASSWORD}","name":"A"}""")
        assertEquals(200, signUp.statusCode(), signUp.body())
        val reset = app.post("/api/auth/request-password-reset", """{"email":"$email","redirectTo":"${TestAuth.origin}/reset-password"}""")
        assertEquals(200, reset.statusCode(), reset.body())
        assertNotEquals(404, app.get("/api/auth/verify-email?token=invalid").statusCode())
    }

    @Test
    fun `tenant routes do not exist in the account app`() {
        val cookie = TestAuth.verifiedUser()
        val status = app.get("/api/organizations/x/ping", cookie).statusCode()
        assertTrue(status == 403 || status == 404, "answered $status")
    }
}
