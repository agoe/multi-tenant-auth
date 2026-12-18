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
 * the way a browser would through the account app. Sign-up is invite-only, so users are created
 * from an invitation row written to the database, organizations and memberships are written
 * directly, and platform roles are set in the database (the HTTP flows for all of these are
 * covered by the auth-service tests).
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

    fun get(path: String, cookie: String? = null): HttpResponse<String> {
        val request =
            HttpRequest.newBuilder(URI("$authServiceUrl/api/auth$path"))
                .header("X-Real-IP", randomIp())
                .apply { if (cookie != null) header("Cookie", cookie) }
                .GET()
                .build()
        return http.send(request, HttpResponse.BodyHandlers.ofString())
    }

    private fun newId() = java.util.UUID.randomUUID().toString().replace("-", "")

    private fun <T> auth(block: (java.sql.Connection) -> T): T = TestDatabase.connect("auth_runtime").use(block)

    /**
     * Creates a verified user through /invitation/sign-up, from an invitation written to the
     * database for a throwaway organization, and returns the session cookie. The user is not a
     * member of anything. platformRole: "superadmin" or "superviewer" makes a superuser.
     */
    fun verifiedUser(email: String = uniqueEmail("user"), platformRole: String? = null): String {
        val invitationId = newId()
        auth { c ->
            // The invitation needs an inviter; a password-less placeholder user that cannot sign in.
            c.createStatement().use {
                it.executeUpdate(
                    """INSERT INTO auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
                       VALUES ('test-inviter', 'Test inviter', 'test-inviter@example.test', true, now(), now())
                       ON CONFLICT (id) DO NOTHING""",
                )
            }
            val orgId = newId()
            c.prepareStatement("""INSERT INTO auth.organization (id, name, slug, "createdAt") VALUES (?, 'bootstrap', ?, now())""").use {
                it.setString(1, orgId)
                it.setString(2, "bootstrap-$orgId")
                it.executeUpdate()
            }
            c.prepareStatement(
                """INSERT INTO auth.invitation (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
                   VALUES (?, ?, ?, 'member', 'pending', now() + interval '1 hour', now(), 'test-inviter')""",
            ).use {
                it.setString(1, invitationId)
                it.setString(2, orgId)
                it.setString(3, email.lowercase())
                it.executeUpdate()
            }
        }
        val signUp = post("/invitation/sign-up", mapOf("invitationId" to invitationId, "name" to email.substringBefore('@'), "password" to PASSWORD))
        check(signUp.statusCode() == 200) { "invitation sign-up ${signUp.statusCode()}: ${signUp.body()}" }
        if (platformRole != null) {
            auth { c ->
                c.prepareStatement("UPDATE auth.\"user\" SET \"platformRole\" = ? WHERE email = ?").use {
                    it.setString(1, platformRole)
                    it.setString(2, email.lowercase())
                    check(it.executeUpdate() == 1)
                }
            }
        }
        return signIn(email)
    }

    fun signIn(email: String): String {
        val response = post("/sign-in/email", mapOf("email" to email, "password" to PASSWORD))
        check(response.statusCode() == 200) { "sign-in ${response.statusCode()}: ${response.body()}" }
        return cookieOf(response)
    }

    /** Creates an organization with the signed-in user (cookie) as its owner; returns its ID. */
    fun createOrganization(cookie: String, name: String): String {
        val session = get("/get-session", cookie)
        val userId = mapper.readTree(session.body()).path("user").path("id").asString()
        check(userId.isNotEmpty()) { "no session: ${session.body()}" }
        val orgId = newId()
        auth { c ->
            c.prepareStatement("""INSERT INTO auth.organization (id, name, slug, "createdAt") VALUES (?, ?, ?, now())""").use {
                it.setString(1, orgId)
                it.setString(2, name)
                it.setString(3, "$name-${System.nanoTime()}")
                it.executeUpdate()
            }
            c.prepareStatement("""INSERT INTO auth.member (id, "organizationId", "userId", role, "createdAt") VALUES (?, ?, ?, 'owner', now())""").use {
                it.setString(1, newId())
                it.setString(2, orgId)
                it.setString(3, userId)
                it.executeUpdate()
            }
        }
        return orgId
    }

    /** The organization's 4-character code, the tenant key of the business tables. */
    fun organizationCode(organizationId: String): String =
        auth { c ->
            c.prepareStatement("SELECT code FROM auth.organization WHERE id = ?").use {
                it.setString(1, organizationId)
                it.executeQuery().use { rs -> check(rs.next()) { "no organization $organizationId" }; rs.getString(1) }
            }
        }

    /** Lets every session of the user expire now. */
    fun expireSessions(email: String) {
        auth { c ->
            c.prepareStatement(
                """UPDATE auth.session SET "expiresAt" = now() - interval '1 minute'
                   WHERE "userId" = (SELECT id FROM auth."user" WHERE email = ?)""",
            ).use {
                it.setString(1, email.lowercase())
                it.executeUpdate()
            }
        }
    }

    fun createRole(cookie: String, organizationId: String, role: String, permission: Map<String, List<String>>) {
        val response = post("/organization/create-role", mapOf("organizationId" to organizationId, "role" to role, "permission" to permission), cookie)
        check(response.statusCode() == 200) { "create role ${response.statusCode()}: ${response.body()}" }
    }

    fun updateRole(cookie: String, organizationId: String, role: String, permission: Map<String, List<String>>) {
        val response = post(
            "/organization/update-role",
            mapOf("organizationId" to organizationId, "roleName" to role, "data" to mapOf("permission" to permission)),
            cookie,
        )
        check(response.statusCode() == 200) { "update role ${response.statusCode()}: ${response.body()}" }
    }

    /** Adds a membership directly (the invitation flow is covered by the auth-service tests). */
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
