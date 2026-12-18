package dev.saas.demo

import dev.saas.platform.testing.AppClient
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Client-side routes get index.html; API and asset paths never do (test index.html in src/test/resources). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class SpaFallbackTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `deep links are answered with the SPA`() {
        for (path in listOf("/", "/o/acme", "/o/acme/customers/42")) {
            val response = app.get(path)
            assertEquals(200, response.statusCode(), path)
            assertTrue(response.body().contains("spa-test"), path)
        }
    }

    @Test
    fun `unknown API paths and missing assets are not the SPA`() {
        assertTrue(app.get("/api/organizations/x/nope").statusCode() in listOf(401, 403, 404))
        assertTrue(!app.get("/api/organizations/x/nope").body().contains("spa-test"))
        assertEquals(404, app.get("/assets/missing.js").statusCode())
        assertTrue(app.get("/actuator/env").statusCode() in listOf(403, 404))
    }
}
