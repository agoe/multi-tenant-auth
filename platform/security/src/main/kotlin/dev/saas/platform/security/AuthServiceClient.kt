package dev.saas.platform.security

import org.springframework.beans.factory.annotation.Value
import org.springframework.stereotype.Component
import tools.jackson.databind.JsonNode
import tools.jackson.databind.ObjectMapper
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/** Outcome of `POST /internal/authorize`; every failure mode is explicit so callers fail closed. */
sealed interface AuthorizationResult {
    /** `organizationCode`: the organization's immutable 4-character code, the business tables' tenant key. */
    data class Allowed(val userId: String, val organizationId: String, val organizationCode: String) : AuthorizationResult

    data object NoSession : AuthorizationResult

    data object NotMember : AuthorizationResult

    data object MissingPermission : AuthorizationResult

    /** Timeout, connection failure, 5xx or a malformed answer. */
    data object Unavailable : AuthorizationResult
}

/**
 * Client for the auth service's internal endpoints (AUTH-SERVICE.md). Blocking JDK client with
 * short timeouts, no redirects, no caching of any result. Only the session cookie and the service
 * token are sent.
 */
@Component
class AuthServiceClient(
    @Value("\${saas.auth-service.url}") authServiceUrl: String,
    @param:Value("\${internal_service_token}") private val serviceToken: String,
    private val objectMapper: ObjectMapper,
) {
    private val baseUri = URI.create(authServiceUrl.trimEnd('/'))
    private val http =
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build()

    /** Authorizes [permission] in the organization with this code (from the route). */
    fun authorize(cookie: String?, organizationCode: String, permission: Permission): AuthorizationResult {
        val body = mapOf("organizationCode" to organizationCode, "permissions" to mapOf(permission.resource to listOf(permission.action)))
        val (status, json) = post("/internal/authorize", cookie, body) ?: return AuthorizationResult.Unavailable
        return when {
            status == 401 && json?.path("reason")?.asString() == "no_session" -> AuthorizationResult.NoSession
            status != 200 || json == null -> AuthorizationResult.Unavailable
            json.path("allowed").asBoolean(false) -> {
                val userId = json.path("userId").asString("")
                val orgId = json.path("organizationId").asString("")
                val code = json.path("organizationCode").asString("")
                // The answer must be about the organization that was asked for, with a well-formed code.
                if (userId.isEmpty() || orgId.isEmpty() || code != organizationCode) {
                    AuthorizationResult.Unavailable
                } else {
                    AuthorizationResult.Allowed(userId, orgId, code)
                }
            }
            json.path("reason").asString() == "not_member" -> AuthorizationResult.NotMember
            json.path("reason").asString() == "missing_permission" -> AuthorizationResult.MissingPermission
            else -> AuthorizationResult.Unavailable
        }
    }

    /** Effective permissions as a UI hint; null on any failure. Status 401/403 are passed back. */
    fun permissions(cookie: String?, organizationCode: String): Pair<Int, JsonNode?>? =
        post("/internal/permissions", cookie, mapOf("organizationCode" to organizationCode))

    /**
     * The authorization context for GET /api/me: user, organizations, and role and permissions in
     * the organization with the given slug. null on any failure; 401 is passed back.
     */
    fun context(cookie: String?, organizationSlug: String?, invitations: Boolean = false): Pair<Int, JsonNode?>? =
        post(
            "/internal/context",
            cookie,
            buildMap {
                if (organizationSlug != null) put("organizationSlug", organizationSlug)
                if (invitations) put("invitations", true)
            },
        )

    /**
     * The account app's members and roles pages in one read: members, pending invitations, the role
     * catalog and the caller's rights in the organization with this code. null on any failure.
     */
    fun organizationAdmin(cookie: String?, organizationCode: String): Pair<Int, JsonNode?>? =
        post("/internal/organization-admin", cookie, mapOf("organizationCode" to organizationCode))

    private fun post(path: String, cookie: String?, body: Any): Pair<Int, JsonNode?>? {
        val request =
            HttpRequest.newBuilder(baseUri.resolve(path))
                .timeout(Duration.ofSeconds(5))
                .header("Authorization", "Bearer $serviceToken")
                .header("Content-Type", "application/json")
                .apply { if (!cookie.isNullOrEmpty()) header("Cookie", cookie) }
                .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body)))
                .build()
        return try {
            val response = DevLog.authCall("POST", path, { http.send(request, HttpResponse.BodyHandlers.ofString()) }) { it.statusCode() }
            if (response.statusCode() >= 500) return null
            val json = runCatching { objectMapper.readTree(response.body()) }.getOrNull()
            response.statusCode() to json
        } catch (_: IOException) {
            null
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            null
        }
    }
}

