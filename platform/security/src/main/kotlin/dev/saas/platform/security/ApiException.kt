package dev.saas.platform.security

import org.springframework.http.ResponseEntity
import org.springframework.http.converter.HttpMessageNotReadableException
import org.springframework.web.bind.annotation.ExceptionHandler
import org.springframework.web.bind.annotation.RestControllerAdvice

/**
 * An answer from the status policy (SPRING-SECURITY.md) thrown by a controller or service:
 * 404 not_found (also for another organization's data), 409 stale_version, 422 invalid with field
 * errors. The body is `{"status", "reason", ...details}`.
 */
class ApiException(
    val status: Int,
    val reason: String,
    val details: Map<String, Any?> = emptyMap(),
) : RuntimeException(reason) {
    companion object {
        fun notFound() = ApiException(404, "not_found")

        fun invalid(errors: Map<String, String>) = ApiException(422, "invalid", mapOf("errors" to errors))

        fun staleVersion(currentVersion: Long) = ApiException(409, "stale_version", mapOf("currentVersion" to currentVersion.toString()))
    }
}

@RestControllerAdvice
class ApiExceptionHandler {
    @ExceptionHandler(ApiException::class)
    fun handle(e: ApiException): ResponseEntity<Map<String, Any?>> =
        ResponseEntity.status(e.status).header("Cache-Control", "no-store").body(mapOf("status" to e.status, "reason" to e.reason) + e.details)

    /** Malformed JSON or wrong types: never echo the parser's message. */
    @ExceptionHandler(HttpMessageNotReadableException::class)
    fun unreadable(): ResponseEntity<Map<String, Any?>> = ResponseEntity.badRequest().body(mapOf("status" to 400, "reason" to "bad_request"))
}
