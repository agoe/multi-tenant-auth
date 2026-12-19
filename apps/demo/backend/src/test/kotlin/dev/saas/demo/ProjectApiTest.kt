package dev.saas.demo

import dev.saas.platform.persistence.ObjectIds
import dev.saas.platform.testing.AppClient
import dev.saas.platform.testing.TestAuth
import dev.saas.platform.testing.TestDatabase
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import tools.jackson.databind.JsonNode
import tools.jackson.databind.ObjectMapper
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** P4 gate for projects: CRUD, nested references across tenants, locking, custom roles, DB keys. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ProjectApiTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)
    private val mapper = ObjectMapper()
    private lateinit var owner: String
    private lateinit var otherOwner: String
    private lateinit var orgId: String
    private lateinit var otherOrgId: String
    private lateinit var customerId: String
    private lateinit var foreignCustomerId: String

    @BeforeAll
    fun setUp() {
        owner = TestAuth.verifiedUser()
        otherOwner = TestAuth.verifiedUser()
        orgId = TestAuth.createOrganization(owner, "projects")
        otherOrgId = TestAuth.createOrganization(otherOwner, "other-projects")
        customerId = customer("Acme", owner, orgId)
        foreignCustomerId = customer("Foreign Inc", otherOwner, otherOrgId)
    }

    private fun base(org: String = orgId) = "/api/organizations/${TestAuth.organizationCode(org)}/projects"

    private fun body(vararg pairs: Pair<String, Any?>) = mapper.writeValueAsString(mapOf(*pairs))

    private fun json(text: String): JsonNode = mapper.readTree(text)

    private fun customer(name: String, cookie: String, org: String): String {
        val response = app.post("/api/organizations/${TestAuth.organizationCode(org)}/customers", body("name" to name), cookie)
        assertEquals(201, response.statusCode(), response.body())
        return json(response.body()).path("id").asString()
    }

    private fun create(name: String, customer: String = customerId, cookie: String = owner, org: String = orgId): JsonNode {
        val response = app.post(base(org), body("name" to name, "customerId" to customer), cookie)
        assertEquals(201, response.statusCode(), response.body())
        return json(response.body())
    }

    private fun ids(response: String) = json(response).path("items").toList().map { it.path("id").asString() }

    @Test
    fun `create, read, list by customer, search, update and delete`() {
        val created = create("Website relaunch")
        val id = created.path("id").asString()
        assertEquals(customerId, created.path("customerId").asString())
        assertEquals("active", created.path("status").asString())
        assertEquals("0", created.path("version").asString())

        val other = customer("Other customer", owner, orgId)
        val elsewhere = create("Website audit", other).path("id").asString()
        val byCustomer = app.get("${base()}?customerId=$customerId", owner)
        assertEquals(200, byCustomer.statusCode())
        assertTrue(id in ids(byCustomer.body()), byCustomer.body())
        assertFalse(elsewhere in ids(byCustomer.body()))
        val search = ids(app.get("${base()}?q=WEBSITE", owner).body())
        assertTrue(id in search && elsewhere in search)

        val updated = app.put("${base()}/$id", body("name" to "Relaunch", "description" to "Phase 1", "status" to "archived", "version" to "0"), owner)
        assertEquals(200, updated.statusCode(), updated.body())
        assertEquals("archived", json(updated.body()).path("status").asString())
        assertEquals("1", json(updated.body()).path("version").asString())

        assertEquals(204, app.delete("${base()}/$id?version=1", owner).statusCode())
        assertEquals(404, app.get("${base()}/$id", owner).statusCode())
    }

    @Test
    fun `validation errors are 422, and the customer cannot be changed`() {
        val cases = listOf(
            body("name" to " ", "customerId" to customerId) to "name",
            body("name" to "x".repeat(201), "customerId" to customerId) to "name",
            body("name" to "Ok", "customerId" to customerId, "description" to "x".repeat(2001)) to "description",
            body("name" to "Ok", "customerId" to customerId, "status" to "done") to "status",
            body("name" to "Ok") to "customerId",
            body("name" to "Ok", "customerId" to "nope") to "customerId",
            body("name" to "Ok", "customerId" to ObjectIds.new()) to "customerId",
            body("name" to "Ok", "customerId" to customerId, "org" to "ZZZZ") to "org",
        )
        for ((payload, field) in cases) {
            val response = app.post(base(), payload, owner)
            assertEquals(422, response.statusCode(), payload)
            assertTrue(json(response.body()).path("errors").has(field), response.body())
        }
        val id = create("Fixed customer").path("id").asString()
        val moved = app.put("${base()}/$id", body("name" to "Moved", "customerId" to customer("Another", owner, orgId), "version" to "0"), owner)
        assertEquals(422, moved.statusCode())
        assertTrue(json(moved.body()).path("errors").has("customerId"))
        assertEquals(422, app.put("${base()}/$id", body("name" to "No version"), owner).statusCode())
    }

    @Test
    fun `budget is an exact decimal string, labels come from the catalogue`() {
        val response = app.post(
            base(),
            body("name" to "Budgeted", "customerId" to customerId, "budget" to "12500.5", "labels" to listOf("urgent", "audit")),
            owner,
        )
        assertEquals(201, response.statusCode(), response.body())
        val created = json(response.body())
        assertEquals("12500.50", created.path("budget").asString())
        assertEquals(listOf("audit", "urgent"), created.path("labels").toList().map { it.asString() })
        val id = created.path("id").asString()

        // The list shows the budget but no labels (one query per page).
        val row = json(app.get("${base()}?customerId=$customerId", owner).body()).path("items").first { it.path("id").asString() == id }
        assertEquals("12500.50", row.path("budget").asString())
        assertTrue(row.path("labels").isMissingNode)

        val cleared = app.put("${base()}/$id", body("name" to "Budgeted", "budget" to "", "labels" to emptyList<String>(), "version" to "0"), owner)
        assertEquals(200, cleared.statusCode(), cleared.body())
        assertTrue(json(cleared.body()).path("budget").isNull)
        assertEquals(0, json(cleared.body()).path("labels").size())

        for ((budget, reason) in listOf("12,50" to "invalid", "-1" to "invalid", "1.234" to "invalid", "1e5" to "invalid", "1000000000000" to "too_large")) {
            val invalid = app.post(base(), body("name" to "Bad", "customerId" to customerId, "budget" to budget), owner)
            assertEquals(422, invalid.statusCode(), budget)
            assertEquals(reason, json(invalid.body()).path("errors").path("budget").asString(), budget)
        }
        val badLabel = app.post(base(), body("name" to "Bad", "customerId" to customerId, "labels" to listOf("audit", "secret")), owner)
        assertEquals("invalid", json(badLabel.body()).path("errors").path("labels").asString())
    }

    @Test
    fun `a stale version is 409 and leaves the project unchanged`() {
        val id = create("Locking").path("id").asString()
        assertEquals(200, app.put("${base()}/$id", body("name" to "Locking 1", "version" to "0"), owner).statusCode())
        val stale = app.put("${base()}/$id", body("name" to "Locking 2", "version" to "0"), owner)
        assertEquals(409, stale.statusCode())
        assertEquals("1", json(stale.body()).path("currentVersion").asString())
        assertEquals(409, app.delete("${base()}/$id?version=0", owner).statusCode())
        assertEquals("Locking 1", json(app.get("${base()}/$id", owner).body()).path("name").asString())
    }

    @Test
    fun `another organization's projects and customers cannot be read, changed, listed or referenced`() {
        val foreign = create("Foreign project", foreignCustomerId, otherOwner, otherOrgId).path("id").asString()
        // Read, write, delete through my organization: not found.
        assertEquals(404, app.get("${base()}/$foreign", owner).statusCode())
        assertEquals(404, app.put("${base()}/$foreign", body("name" to "Taken", "version" to "0"), owner).statusCode())
        assertEquals(404, app.delete("${base()}/$foreign?version=0", owner).statusCode())
        // List, search and count: never in my results, and a foreign customer filter is 404.
        assertFalse(foreign in ids(app.get("${base()}?q=foreign", owner).body()))
        assertEquals(404, app.get("${base()}?customerId=$foreignCustomerId", owner).statusCode())
        assertEquals(404, app.get("${base()}?customerId=not-an-id", owner).statusCode())
        // Reference: a project of mine cannot point at another organization's customer.
        val reference = app.post(base(), body("name" to "Sneaky", "customerId" to foreignCustomerId), owner)
        assertEquals(422, reference.statusCode())
        assertEquals("not_found", json(reference.body()).path("errors").path("customerId").asString())
        // Through the other organization's route: not a member.
        assertEquals(403, app.get(base(otherOrgId), owner).statusCode())
        assertEquals(403, app.get("${base(otherOrgId)}/$foreign", owner).statusCode())
        assertEquals("Foreign project", json(app.get("${base(otherOrgId)}/$foreign", otherOwner).body()).path("name").asString())
    }

    @Test
    fun `the database refuses a project that points at another organization's customer`() {
        TestDatabase.connect("demo_runtime").use { c ->
            val error = assertFailsWith<SQLException> {
                c.prepareStatement(
                    "INSERT INTO demo.project (id, org, customer_id, name, status, created_at, version) VALUES (?, ?, ?, 'x', 'ACTIVE', now(), 0)",
                ).use {
                    it.setString(1, ObjectIds.new())
                    it.setString(2, TestAuth.organizationCode(orgId))
                    it.setString(3, foreignCustomerId)
                    it.executeUpdate()
                }
            }
            assertEquals("23503", error.sqlState, error.message) // foreign_key_violation
        }
    }

    @Test
    fun `a customer with projects cannot be deleted`() {
        val owned = customer("Has projects", owner, orgId)
        val project = create("Keeps customer", owned).path("id").asString()
        val refused = app.delete("/api/organizations/${TestAuth.organizationCode(orgId)}/customers/$owned?version=0", owner)
        assertEquals(409, refused.statusCode())
        assertEquals("has_projects", json(refused.body()).path("reason").asString())
        assertEquals(1, json(refused.body()).path("projects").asInt())
        assertEquals(204, app.delete("${base()}/$project?version=0", owner).statusCode())
        assertEquals(204, app.delete("/api/organizations/${TestAuth.organizationCode(orgId)}/customers/$owned?version=0", owner).statusCode())
    }

    @Test
    fun `a custom role with project rights only`() {
        val email = TestAuth.uniqueEmail("planner")
        val planner = TestAuth.verifiedUser(email)
        TestAuth.createRole(owner, orgId, "project-planner", mapOf("project" to listOf("read", "create", "update")))
        TestAuth.addMember(orgId, email, "project-planner")
        val id = create("Planned").path("id").asString()

        assertEquals(200, app.get("${base()}/$id", planner).statusCode())
        assertEquals(201, app.post(base(), body("name" to "Mine", "customerId" to customerId), planner).statusCode())
        assertEquals(200, app.put("${base()}/$id", body("name" to "Planned 2", "version" to "0"), planner).statusCode())
        assertEquals(403, app.delete("${base()}/$id?version=1", planner).statusCode())
        // No customer rights: the customer list is closed, though projects name their customer by ID.
        assertEquals(403, app.get("/api/organizations/${TestAuth.organizationCode(orgId)}/customers", planner).statusCode())
    }
}
