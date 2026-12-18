package dev.saas.platform.security

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.config.BeanPostProcessor
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.boot.web.servlet.FilterRegistrationBean
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.core.Ordered
import org.springframework.core.env.Environment
import org.springframework.web.filter.OncePerRequestFilter
import java.lang.reflect.InvocationHandler
import java.lang.reflect.InvocationTargetException
import java.lang.reflect.Proxy
import java.sql.Connection
import java.sql.Statement
import javax.sql.DataSource

/**
 * Development logging, off by default (DEV_LOG_SQL, DEV_LOG_AUTH; GETTING-STARTED "Dev logging"):
 *
 * - `sql`: every JDBC statement of the app with its duration. SQL text only, never parameter
 *   values (they can be personal data).
 * - `auth`: every call to the auth service (internal API and gateway) with path, status and
 *   duration. Never cookies, tokens or bodies.
 * - With either on, one summary line per `/api/` request: status, duration, auth calls, SQL
 *   statements (static assets are left out).
 *
 * Logger `saas.devlog` at INFO.
 */
@ConfigurationProperties("saas.dev-log")
class DevLogProperties(
    val sql: Boolean = false,
    val auth: Boolean = false,
)

object DevLog {
    private val log = LoggerFactory.getLogger("saas.devlog")

    @Volatile var sql = false
        internal set

    @Volatile var auth = false
        internal set

    private class Stats {
        var authCalls = 0
        var authNanos = 0L
        var sqlStatements = 0
        var sqlNanos = 0L
    }

    private val current = ThreadLocal<Stats>()

    /** Times a call to the auth service; [block] returns the HTTP status (null when unreachable). */
    fun <T> authCall(method: String, path: String, block: () -> T, status: (T) -> Int?): T {
        if (!auth && !sql) return block()
        val start = System.nanoTime()
        var result: T? = null
        try {
            result = block()
            return result
        } finally {
            val nanos = System.nanoTime() - start
            current.get()?.let {
                it.authCalls++
                it.authNanos += nanos
            }
            if (auth) log.info("auth {} {} -> {} in {} ms", method, path, result?.let(status)?.toString() ?: "unreachable", ms(nanos))
        }
    }

    internal fun sqlExecuted(sql: String?, nanos: Long) {
        current.get()?.let {
            it.sqlStatements++
            it.sqlNanos += nanos
        }
        log.info("sql {} ms: {}", ms(nanos), sql?.replace(Regex("\\s+"), " ")?.trim() ?: "(batch)")
    }

    internal fun <T> request(describe: () -> String, block: () -> T): T {
        val stats = Stats()
        current.set(stats)
        val start = System.nanoTime()
        try {
            return block()
        } finally {
            current.remove()
            log.info(
                "request {} in {} ms: {} auth call(s) {} ms, {} SQL statement(s) {} ms",
                describe(),
                ms(System.nanoTime() - start),
                stats.authCalls,
                ms(stats.authNanos),
                stats.sqlStatements,
                ms(stats.sqlNanos),
            )
        }
    }

    // Locale.ROOT: always "1.2 ms", also on a German system (which would write "1,2").
    private fun ms(nanos: Long) = String.format(java.util.Locale.ROOT, "%.1f", nanos / 1_000_000.0)
}

@Configuration
@EnableConfigurationProperties(DevLogProperties::class)
class DevLogConfig(properties: DevLogProperties) {
    init {
        DevLog.sql = properties.sql
        DevLog.auth = properties.auth
    }

    /** Request summaries, outermost, only when dev logging is on. */
    @Bean
    fun devLogFilter(properties: DevLogProperties): FilterRegistrationBean<OncePerRequestFilter> =
        FilterRegistrationBean<OncePerRequestFilter>(
            object : OncePerRequestFilter() {
                override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
                    val api = request.requestURI.startsWith("/api/")
                    if (!api || (!properties.sql && !properties.auth)) return chain.doFilter(request, response)
                    DevLog.request({ "${request.method} ${request.requestURI} ${response.status}" }) { chain.doFilter(request, response) }
                }
            },
        ).apply { order = Ordered.HIGHEST_PRECEDENCE }

    companion object {
        /**
         * Wraps the app's DataSource when SQL logging is on (apps without a database have none).
         * Static and reading the Environment, so creating this post-processor early does not pull
         * other beans in before post-processing (Spring warns about that otherwise).
         */
        @Bean
        @JvmStatic
        fun devLogDataSourceWrapper(environment: Environment): BeanPostProcessor =
            object : BeanPostProcessor {
                override fun postProcessAfterInitialization(bean: Any, beanName: String): Any =
                    if (bean is DataSource && environment.getProperty("saas.dev-log.sql", Boolean::class.java, false)) {
                        timed(bean, DataSource::class.java)
                    } else {
                        bean
                    }
            }

        /** JDK proxies: DataSource -> Connection -> Statement; execute* calls are timed. */
        private fun <T : Any> timed(target: T, type: Class<T>, sql: String? = null): T {
            val handler =
                InvocationHandler { _, method, args ->
                    val start = System.nanoTime()
                    val result =
                        try {
                            method.invoke(target, *(args ?: emptyArray()))
                        } catch (e: InvocationTargetException) {
                            throw e.targetException
                        }
                    when {
                        result is Connection && method.name == "getConnection" -> timed(result, Connection::class.java)
                        result is Statement && method.name.startsWith("prepare") -> timed(result, statementType(result), args?.firstOrNull() as? String)
                        result is Statement && method.name == "createStatement" -> timed(result, Statement::class.java)
                        target is Statement && method.name.startsWith("execute") -> {
                            DevLog.sqlExecuted(sql ?: args?.firstOrNull() as? String, System.nanoTime() - start)
                            result
                        }
                        else -> result
                    }
                }
            return type.cast(Proxy.newProxyInstance(type.classLoader, arrayOf(type), handler))
        }

        @Suppress("UNCHECKED_CAST")
        private fun statementType(statement: Statement): Class<Statement> =
            (if (statement is java.sql.CallableStatement) java.sql.CallableStatement::class.java else java.sql.PreparedStatement::class.java)
                as Class<Statement>
    }
}
