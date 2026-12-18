package dev.saas.platform.testing

import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse

/**
 * Minimal browser stand-in for a Spring app under test: explicit cookies, the CSRF round trip
 * through GET /api/csrf, and the Origin header of the app's public origin.
 */
class AppClient(private val port: Int, private val origin: String = TestAuth.origin) {
    private val http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build()

    fun get(path: String, cookie: String? = null, headers: Map<String, String> = emptyMap()): HttpResponse<String> =
        send(request(path, cookie, headers).GET().build())

    /** POST with a valid CSRF token unless [withCsrf] is false. */
    fun post(
        path: String,
        json: String,
        cookie: String? = null,
        withCsrf: Boolean = true,
        headers: Map<String, String> = emptyMap(),
    ): HttpResponse<String> = write("POST", path, json, cookie, withCsrf, headers)

    fun put(path: String, json: String, cookie: String? = null): HttpResponse<String> = write("PUT", path, json, cookie)

    fun delete(path: String, cookie: String? = null, withCsrf: Boolean = true): HttpResponse<String> =
        write("DELETE", path, null, cookie, withCsrf)

    private fun write(
        method: String,
        path: String,
        json: String?,
        cookie: String? = null,
        withCsrf: Boolean = true,
        headers: Map<String, String> = emptyMap(),
    ): HttpResponse<String> {
        var cookies = cookie
        val extra = headers.toMutableMap()
        if (withCsrf) {
            val csrf = get("/api/csrf")
            val token = csrf.headers().allValues("set-cookie").first { it.startsWith("XSRF-TOKEN=") }.substringAfter('=').substringBefore(';')
            cookies = listOfNotNull(cookie, "XSRF-TOKEN=$token").joinToString("; ")
            extra["X-XSRF-TOKEN"] = token
        }
        return send(
            request(path, cookies, extra)
                .apply { if (json != null) header("Content-Type", "application/json") }
                .header("Origin", origin)
                .method(method, if (json == null) HttpRequest.BodyPublishers.noBody() else HttpRequest.BodyPublishers.ofString(json))
                .build(),
        )
    }

    private fun request(path: String, cookie: String?, headers: Map<String, String>) =
        HttpRequest.newBuilder(URI("http://127.0.0.1:$port$path")).apply {
            if (!cookie.isNullOrEmpty()) header("Cookie", cookie)
            headers.forEach { (k, v) -> header(k, v) }
        }

    private fun send(request: HttpRequest) = http.send(request, HttpResponse.BodyHandlers.ofString())
}
