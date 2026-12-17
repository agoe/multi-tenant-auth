package dev.saas.platform.testing

import tools.jackson.databind.ObjectMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicInteger

/**
 * Talks to the auth service that scripts/test.sh starts for the Spring tests (AUTH_SERVICE_URL),
 * the way a browser would through the account app. Email verification is done in the database
 * (the verification round trip itself is covered by the auth-service tests).
 */
object TestAuth {
    const val PASSWORD = "correct horse battery staple"
    private val mapper = ObjectMapper()
    private val http = HttpClient.newHttpClient()
    private val counter = AtomicInteger()
    private val random = SecureRandom()

    val authServiceUrl: String get() = System.getenv("AUTH_SERVICE_URL") ?: error("AUTH_SERVICE_URL not set; run through scripts/test.sh")
    val origin: String get() = System.getenv("TEST_PUBLIC_ORIGIN") ?: error("TEST_PUBLIC_ORIGIN not set; run through scripts/test.sh")

    fun uniqueEmail(prefix: String) = "$prefix-${System.currentTimeMillis()}-${counter.incrementAndGet()}@example.test"

    /** A distinct client address per call, so functional tests do not trip Better Auth's rate limit. */
    private fun randomIp() = "10.${random.nextInt(256)}.${random.nextInt(256)}.${random.nextInt(256)}"

    fun post(path: String, body: Any, cookie: String? = null): HttpResponse<String> {
        val request =
            HttpRequest.newBuilder(URI("$authServiceUrl/api/auth$path"))
                .header("Content-Type", "application/json")
                .header("Origin", origin)
                .header("X-Real-IP", randomIp())
                .apply { if (cookie != null) header("Cookie", cookie) }
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                .build()
        return http.send(request, HttpResponse.BodyHandlers.ofString())
    }

    /** name=value pairs of every Set-Cookie header, as a Cookie header value. */
    fun cookieOf(response: HttpResponse<*>): String =
        response.headers().allValues("set-cookie").joinToString("; ") { it.substringBefore(';') }

    /** Creates a user, marks the email verified, signs in; returns the session cookie. */
    fun verifiedUser(email: String = uniqueEmail("user")): String {
        val signUp = post("/sign-up/email", mapOf("email" to email, "password" to PASSWORD, "name" to email.substringBefore('@')))
        check(signUp.statusCode() == 200) { "sign-up ${signUp.statusCode()}: ${signUp.body()}" }
        TestDatabase.connect("auth_runtime").use { c ->
            c.prepareStatement("UPDATE auth.\"user\" SET \"emailVerified\" = true WHERE email = ?").use {
                it.setString(1, email)
                it.executeUpdate()
            }
        }
        return signIn(email)
    }

    fun signIn(email: String): String {
        val response = post("/sign-in/email", mapOf("email" to email, "password" to PASSWORD))
        check(response.statusCode() == 200) { "sign-in ${response.statusCode()}: ${response.body()}" }
        return cookieOf(response)
    }

    fun createOrganization(cookie: String, name: String): String {
        val slug = "$name-${System.nanoTime()}"
        val response = post("/organization/create", mapOf("name" to name, "slug" to slug), cookie)
        check(response.statusCode() == 200) { "create organization ${response.statusCode()}: ${response.body()}" }
        return mapper.readTree(response.body()).path("id").asString()
    }

    fun createRole(cookie: String, organizationId: String, role: String, permission: Map<String, List<String>>) {
        val response = post("/organization/create-role", mapOf("organizationId" to organizationId, "role" to role, "permission" to permission), cookie)
        check(response.statusCode() == 200) { "create role ${response.statusCode()}: ${response.body()}" }
    }

    /** Adds a membership directly (invitations arrive in P2). */
    fun addMember(organizationId: String, email: String, role: String) {
        TestDatabase.connect("auth_runtime").use { c ->
            c.prepareStatement(
                """INSERT INTO auth.member (id, "organizationId", "userId", role, "createdAt")
                   SELECT ?, ?, id, ?, now() FROM auth."user" WHERE email = ?""",
            ).use {
                it.setString(1, java.util.UUID.randomUUID().toString().replace("-", ""))
                it.setString(2, organizationId)
                it.setString(3, role)
                it.setString(4, email)
                check(it.executeUpdate() == 1) { "no user $email" }
            }
        }
    }
}
