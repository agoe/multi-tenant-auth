package dev.saas.account

import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class HealthAndSecurityTest(
    @param:LocalServerPort private val port: Int,
) {
    private val client = HttpClient.newHttpClient()

    private fun get(path: String): HttpResponse<String> =
        client.send(
            HttpRequest.newBuilder(URI("http://127.0.0.1:$port$path")).GET().build(),
            HttpResponse.BodyHandlers.ofString(),
        )

    @Test
    fun `liveness and readiness are up`() {
        listOf("/actuator/health/liveness", "/actuator/health/readiness").forEach { path ->
            val response = get(path)
            assertEquals(200, response.statusCode(), path)
            assertTrue(response.body().contains("\"UP\""), path)
        }
    }

    @Test
    fun `API routes outside the known set are closed`() {
        assertEquals(403, get("/api/other").statusCode())
        assertEquals(403, get("/api/internal/authorize").statusCode())
    }

    @Test
    fun `only health actuator endpoints are reachable`() {
        listOf("/actuator", "/actuator/env", "/actuator/beans").forEach { path ->
            assertTrue(get(path).statusCode() in setOf(403, 404), path)
        }
    }

    @Test
    fun `no session cookie is created`() {
        val response = get("/actuator/health/liveness")
        assertTrue(response.headers().allValues("set-cookie").none { it.startsWith("JSESSIONID") })
    }
}
