package dev.saas.prototype

import dev.saasprobe.ProbeSchemaApplication
import org.junit.jupiter.api.Test
import org.springframework.boot.WebApplicationType
import org.springframework.boot.builder.SpringApplicationBuilder
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/**
 * P0 gate: the explicit schema step (profile schema-update, migration role) creates missing tables,
 * re-running it preserves data, and a runtime start (ddl-auto=validate, runtime role) preserves it too.
 */
class SchemaUpdateTest {
    private fun runSchemaUpdate() {
        SpringApplicationBuilder(ProbeSchemaApplication::class.java)
            .profiles("schema-update")
            .web(WebApplicationType.NONE)
            .run()
            .close()
    }

    private fun startRuntime() {
        SpringApplicationBuilder(ProbeSchemaApplication::class.java)
            .web(WebApplicationType.NONE)
            .run()
            .close()
    }

    private fun countProbeRows(): Int =
        TestDatabase.connect("app_runtime").use { c ->
            c.createStatement().executeQuery("SELECT count(*) FROM app.probe_record WHERE id = '65f0a1b2c3d4e5f60718293a'").use {
                it.next()
                it.getInt(1)
            }
        }

    @Test
    fun `schema update creates tables, keeps data on re-run and runtime validates`() {
        runSchemaUpdate()

        TestDatabase.connect("app_runtime").use { c ->
            c.createStatement().execute(
                "INSERT INTO app.probe_record (id, label) VALUES ('65f0a1b2c3d4e5f60718293a', 'keep me') ON CONFLICT DO NOTHING",
            )
        }
        assertEquals(1, countProbeRows())

        runSchemaUpdate()
        assertEquals(1, countProbeRows(), "re-running the schema step must preserve data")

        startRuntime()
        startRuntime()
        assertEquals(1, countProbeRows(), "runtime start and restart must preserve data")

        // Tables are owned by the migration role, so the runtime role cannot alter or drop them.
        TestDatabase.connect("app_runtime").use { c ->
            listOf(
                "ALTER TABLE app.probe_record ADD COLUMN x int",
                "DROP TABLE app.probe_record",
                "TRUNCATE app.probe_record",
            ).forEach { sql ->
                val error = assertFailsWith<SQLException>(sql) { c.createStatement().execute(sql) }
                assertEquals("42501", error.sqlState, sql)
            }
        }
    }
}
