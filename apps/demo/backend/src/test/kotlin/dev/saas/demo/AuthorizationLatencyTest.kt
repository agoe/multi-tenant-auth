package dev.saas.demo

import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import java.io.File
import kotlin.test.assertEquals

/**
 * P1 gate: per-request authorization latency, measured end to end on the protected ping (Spring ->
 * /internal/authorize -> Better Auth -> PostgreSQL). Written to build/reports/latency.txt; the
 * numbers are recorded in PROJECT-STATUS, not asserted.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AuthorizationLatencyTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)

    @Test
    fun `measure ping latency`() {
        val cookie = TestAuth.verifiedUser()
        val code = TestAuth.organizationCode(TestAuth.createOrganization(cookie, "latency"))
        repeat(50) { assertEquals(200, app.get("/api/organizations/$code/ping", cookie).statusCode()) } // warm-up
        val samples =
            (1..500).map {
                val start = System.nanoTime()
                assertEquals(200, app.get("/api/organizations/$code/ping", cookie).statusCode())
                (System.nanoTime() - start) / 1_000_000.0
            }.sorted()
        fun pct(p: Double) = samples[((samples.size - 1) * p).toInt()]
        val report = "ping with authorization, n=${samples.size}: p50=%.1f ms p95=%.1f ms max=%.1f ms".format(pct(0.5), pct(0.95), samples.last())
        println(report)
        File("build/reports").mkdirs()
        File("build/reports/latency.txt").writeText(report + "\n")
    }
}
