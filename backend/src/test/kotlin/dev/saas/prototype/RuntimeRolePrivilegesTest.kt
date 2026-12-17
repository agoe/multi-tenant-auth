package dev.saas.prototype

import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** P0 gate: the app runtime role cannot run DDL or read the auth schema. */
class RuntimeRolePrivilegesTest {
    private fun execAsRuntime(sql: String) {
        TestDatabase.connect("app_runtime").use { it.createStatement().execute(sql) }
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "CREATE TABLE app.ddl_probe (id int)",
            "CREATE TABLE public.ddl_probe (id int)",
            "CREATE TEMP TABLE ddl_probe (id int)",
            "CREATE SCHEMA ddl_probe",
            "CREATE VIEW app.ddl_probe AS SELECT 1",
            "CREATE FUNCTION app.ddl_probe() RETURNS int LANGUAGE sql AS 'SELECT 1'",
            "SELECT count(*) FROM auth.\"user\"",
            "SELECT count(*) FROM auth.session",
        ],
    )
    fun `app_runtime is denied`(sql: String) {
        val error = assertFailsWith<SQLException> { execAsRuntime(sql) }
        assertEquals("42501", error.sqlState, "expected insufficient_privilege for: $sql (${error.message})")
    }

    @Test
    fun `app_runtime has no elevated role attributes`() {
        TestDatabase.connect("app_runtime").use { c ->
            val rs =
                c.createStatement().executeQuery(
                    "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = current_user",
                )
            rs.next()
            (1..5).forEach { assertEquals(false, rs.getBoolean(it)) }
        }
    }
}
