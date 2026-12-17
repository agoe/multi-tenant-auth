package dev.saas.demo

import dev.saas.platform.testing.TestDatabase
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** P0 gate: the app runtime role cannot run DDL or read the auth schema. */
class RuntimeRolePrivilegesTest {
    private fun execAsRuntime(sql: String) {
        TestDatabase.connect("demo_runtime").use { it.createStatement().execute(sql) }
    }

    @ParameterizedTest
    @ValueSource(
        strings = [
            "CREATE TABLE demo.ddl_probe (id int)",
            "CREATE TABLE public.ddl_probe (id int)",
            "CREATE TEMP TABLE ddl_probe (id int)",
            "CREATE SCHEMA ddl_probe",
            "CREATE VIEW demo.ddl_probe AS SELECT 1",
            "CREATE FUNCTION demo.ddl_probe() RETURNS int LANGUAGE sql AS 'SELECT 1'",
            "SELECT count(*) FROM auth.\"user\"",
            "SELECT count(*) FROM auth.session",
        ],
    )
    fun `demo_runtime is denied`(sql: String) {
        val error = assertFailsWith<SQLException> { execAsRuntime(sql) }
        assertEquals("42501", error.sqlState, "expected insufficient_privilege for: $sql (${error.message})")
    }

    @Test
    fun `demo_runtime has no elevated role attributes`() {
        TestDatabase.connect("demo_runtime").use { c ->
            val rs =
                c.createStatement().executeQuery(
                    "SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = current_user",
                )
            rs.next()
            (1..5).forEach { assertEquals(false, rs.getBoolean(it)) }
        }
    }
}
