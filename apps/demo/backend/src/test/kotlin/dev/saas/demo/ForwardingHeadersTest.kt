package dev.saas.demo

import com.sun.net.httpserver.HttpServer
import dev.saas.platform.testing.AppClient
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * P1 gate: the gateway drops inbound forwarding headers and sets X-Real-IP itself, so a browser
 * cannot choose the address Better Auth rate-limits on. Uses a fake auth upstream that records
 * what it receives, and checks Set-Cookie and status pass-through.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ForwardingHeadersTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `spoofed forwarding headers never reach the auth service`() {
        val response =
            app.post(
                "/api/auth/sign-in/email",
                "{}",
                headers =
                    mapOf(
                        "X-Real-IP" to "6.6.6.6",
                        "Forwarded" to "for=6.6.6.6",
                        "X-Forwarded-Host" to "evil.example",
                        "X-Custom" to "dropped",
                    ),
            )
        assertEquals(418, response.statusCode(), "upstream status passed through")
        assertEquals(listOf("a=1; Path=/", "b=2; Path=/"), response.headers().allValues("set-cookie").filter { it[1] == '=' })

        val seen = received.last()
        assertEquals("127.0.0.1", seen["x-real-ip"], "X-Real-IP is the address Spring resolved, not the browser's")
        listOf("forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-custom").forEach { assertNull(seen[it], it) }
        assertTrue(seen["cookie"]!!.contains("XSRF-TOKEN"), "cookies travel unchanged")
        assertEquals(app.let { TestOrigin.value }, seen["origin"])
    }

    companion object {
        private val received = ConcurrentLinkedQueue<Map<String, String>>()
        private val upstream: HttpServer =
            HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
                createContext("/") { exchange ->
                    received.add(exchange.requestHeaders.entries.associate { (k, v) -> k.lowercase() to v.first() })
                    exchange.responseHeaders.add("Set-Cookie", "a=1; Path=/")
                    exchange.responseHeaders.add("Set-Cookie", "b=2; Path=/")
                    exchange.sendResponseHeaders(418, -1)
                    exchange.close()
                }
                start()
            }

        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            registry.add("saas.auth-service.url") { "http://127.0.0.1:${upstream.address.port}" }
        }

        @JvmStatic
        @AfterAll
        fun stop() = upstream.stop(0)
    }
}

private object TestOrigin {
    val value: String get() = dev.saas.platform.testing.TestAuth.origin
}
