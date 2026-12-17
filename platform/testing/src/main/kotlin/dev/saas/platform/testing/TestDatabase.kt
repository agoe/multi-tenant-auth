package dev.saas.platform.testing

import java.nio.file.Files
import java.nio.file.Path
import java.sql.Connection
import java.sql.DriverManager

/** JDBC access to the throwaway test database created by scripts/test.sh. */
object TestDatabase {
    private fun env(name: String) = System.getenv(name) ?: error("$name not set; run the tests through scripts/test.sh")

    val name: String get() = env("DB_NAME").also {
        check(it.startsWith("saas_test_")) { "Tests must run against a saas_test_* database, not $it" }
    }

    /** Connects as [role], reading its password from the secrets directory. */
    fun connect(role: String): Connection {
        val password = Files.readString(Path.of(env("SECRETS_DIR"), "${role}_password")).trim()
        val url = "jdbc:postgresql://${env("DB_HOST")}:${env("DB_PORT")}/$name"
        return DriverManager.getConnection(url, role, password)
    }
}
