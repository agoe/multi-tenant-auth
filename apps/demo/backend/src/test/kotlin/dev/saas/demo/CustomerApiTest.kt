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
import org.springframework.beans.factory.annotation.AnnotatedBeanDefinition
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider
import org.springframework.core.type.filter.AssignableTypeFilter
import org.springframework.data.repository.CrudRepository
import org.springframework.data.repository.PagingAndSortingRepository
import org.springframework.data.repository.Repository
import tools.jackson.databind.JsonNode
import tools.jackson.databind.ObjectMapper
import java.sql.SQLException
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** P4 gate for customers: CRUD, optimistic locking, tenant isolation, custom roles, DB constraints. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CustomerApiTest(
    @LocalServerPort port: Int,
) {
    private val app = AppClient(port)
    private val mapper = ObjectMapper()
    private lateinit var owner: String
    private lateinit var otherOwner: String
    private lateinit var orgId: String
    private lateinit var otherOrgId: String

    @BeforeAll
    fun setUp() {
        owner = TestAuth.verifiedUser()
        otherOwner = TestAuth.verifiedUser()
        orgId = TestAuth.createOrganization(owner, "customers")
        otherOrgId = TestAuth.createOrganization(otherOwner, "others")
    }

    private fun base(org: String = orgId) = "/api/organizations/${TestAuth.organizationCode(org)}/customers"

    private fun body(vararg pairs: Pair<String, Any?>) = mapper.writeValueAsString(mapOf(*pairs))

    private fun json(text: String): JsonNode = mapper.readTree(text)

    private fun create(name: String, cookie: String = owner, org: String = orgId): JsonNode {
        val response = app.post(base(org), body("name" to name, "email" to "${name.lowercase().replace(Regex("[^a-z0-9]+"), "-")}@example.test"), cookie)
        assertEquals(201, response.statusCode(), response.body())
        return json(response.body())
    }

    @Test
    fun `create, read, list, update and delete`() {
        val created = create("Alpha GmbH")
        val id = created.path("id").asString()
        assertTrue(Regex("^[0-9a-f]{24}$").matches(id), id)
        assertEquals("0", created.path("version").asString())

        val read = app.get("${base()}/$id", owner)
        assertEquals(200, read.statusCode())
        assertEquals("Alpha GmbH", json(read.body()).path("name").asString())

        val list = json(app.get("${base()}?q=alpha", owner).body())
        assertTrue(list.path("items").any { it.path("id").asString() == id })

        val updated = app.put("${base()}/$id", body("name" to "Alpha AG", "email" to null, "version" to "0"), owner)
        assertEquals(200, updated.statusCode(), updated.body())
        assertEquals("1", json(updated.body()).path("version").asString())
        assertTrue(json(updated.body()).path("email").isNull)

        assertEquals(204, app.delete("${base()}/$id?version=1", owner).statusCode())
        assertEquals(404, app.get("${base()}/$id", owner).statusCode())
    }

    @Test
    fun `contacts keep their order, industry is checked against the catalogue`() {
        val response = app.post(
            base(),
            body(
                "name" to "Contacts KG",
                "industry" to "logistics",
                "contacts" to listOf(mapOf("name" to "Erika", "email" to "erika@example.test"), mapOf("name" to "Max", "phone" to "+49 30 123456")),
            ),
            owner,
        )
        assertEquals(201, response.statusCode(), response.body())
        val created = json(response.body())
        val id = created.path("id").asString()
        assertEquals("logistics", created.path("industry").asString())
        assertEquals(listOf("Erika", "Max"), created.path("contacts").toList().map { it.path("name").asString() })

        // Reordered and one removed; a missing "contacts" on update keeps them as they are.
        val reordered = app.put(
            "${base()}/$id",
            body("name" to "Contacts KG", "industry" to "logistics", "contacts" to listOf(mapOf("name" to "Max")), "version" to "0"),
            owner,
        )
        assertEquals(200, reordered.statusCode(), reordered.body())
        val kept = app.put("${base()}/$id", body("name" to "Contacts AG", "version" to "1"), owner)
        assertEquals(200, kept.statusCode(), kept.body())
        assertEquals(listOf("Max"), json(kept.body()).path("contacts").toList().map { it.path("name").asString() })
        assertTrue(json(kept.body()).path("industry").isNull)

        // Errors are keyed by the field's path, so the form can mark the exact row.
        val invalid = app.post(
            base(),
            body(
                "name" to "Bad contacts",
                "industry" to "astrology",
                "contacts" to listOf(mapOf("name" to "Ok"), mapOf("name" to "", "email" to "nope", "phone" to "call me")),
            ),
            owner,
        )
        assertEquals(422, invalid.statusCode(), invalid.body())
        val errors = json(invalid.body()).path("errors")
        assertEquals("invalid", errors.path("industry").asString())
        assertEquals("required", errors.path("contacts.1.name").asString())
        assertEquals("invalid", errors.path("contacts.1.email").asString())
        assertEquals("invalid", errors.path("contacts.1.phone").asString())
        assertTrue(errors.path("contacts.0.name").isMissingNode)
    }

    @Test
    fun `the list is sorted and paged on the server`() {
        val org = TestAuth.createOrganization(owner, "sorting")
        listOf("Charlie", "Alpha", "Bravo", "Delta", "Echo").forEach { create(it, org = org) }
        fun names(query: String) = json(app.get("${base(org)}?$query", owner).body()).path("items").toList().map { it.path("name").asString() }
        assertEquals(listOf("Alpha", "Bravo", "Charlie", "Delta", "Echo"), names("sort=name&dir=asc"))
        assertEquals(listOf("Echo", "Delta", "Charlie", "Bravo", "Alpha"), names("sort=name&dir=desc"))
        assertEquals(listOf("Charlie", "Alpha"), names("sort=createdAt&size=2&page=0"))
        assertEquals(listOf("Bravo", "Delta"), names("sort=createdAt&size=2&page=1"))
        // An unknown sort key is not passed to the query: it falls back to the name.
        assertEquals(listOf("Alpha", "Bravo", "Charlie", "Delta", "Echo"), names("sort=email;drop&dir=asc"))
        assertEquals(5, json(app.get("${base(org)}?size=2", owner).body()).path("total").asInt())
    }

    @Test
    fun `a stale version is 409 with the current version`() {
        val id = create("Beta").path("id").asString()
        assertEquals(200, app.put("${base()}/$id", body("name" to "Beta 1", "version" to "0"), owner).statusCode())
        val stale = app.put("${base()}/$id", body("name" to "Beta 2", "version" to "0"), owner)
        assertEquals(409, stale.statusCode())
        assertEquals("1", json(stale.body()).path("currentVersion").asString())
        assertEquals(409, app.delete("${base()}/$id?version=0", owner).statusCode())
        assertEquals("Beta 1", json(app.get("${base()}/$id", owner).body()).path("name").asString())
    }

    @Test
    fun `validation errors are 422`() {
        val cases = listOf(
            body("name" to " ") to "name",
            body("name" to "x".repeat(201)) to "name",
            body("name" to "Ok", "email" to "not-an-email") to "email",
            body("name" to "Ok", "org" to "ZZZZ") to "org",
        )
        for ((payload, field) in cases) {
            val response = app.post(base(), payload, owner)
            assertEquals(422, response.statusCode(), payload)
            assertTrue(json(response.body()).path("errors").has(field), response.body())
        }
        val id = create("Gamma").path("id").asString()
        val noVersion = app.put("${base()}/$id", body("name" to "Gamma 2"), owner)
        assertEquals(422, noVersion.statusCode())
        assertTrue(json(noVersion.body()).path("errors").has("version"))
        assertEquals(400, app.post(base(), "{not json", owner).statusCode())
    }

    @Test
    fun `another organization's customer is 404, and its list is 403`() {
        val foreign = create("Foreign", otherOwner, otherOrgId).path("id").asString()
        // Through my own organization's route: the row is not found in my tenant.
        assertEquals(404, app.get("${base()}/$foreign", owner).statusCode())
        assertEquals(404, app.put("${base()}/$foreign", body("name" to "Taken", "version" to "0"), owner).statusCode())
        assertEquals(404, app.delete("${base()}/$foreign?version=0", owner).statusCode())
        // Through the other organization's route: I am not a member.
        assertEquals(403, app.get(base(otherOrgId), owner).statusCode())
        assertEquals(403, app.get("${base(otherOrgId)}/$foreign", owner).statusCode())
        val list = json(app.get(base(), owner).body())
        assertFalse(list.path("items").any { it.path("id").asString() == foreign })
        assertEquals("Foreign", json(app.get("${base(otherOrgId)}/$foreign", otherOwner).body()).path("name").asString())
    }

    @Test
    fun `a malformed ID is 404`() {
        assertEquals(404, app.get("${base()}/not-an-object-id", owner).statusCode())
        assertEquals(404, app.get("${base()}/${"A".repeat(24)}", owner).statusCode())
    }

    @Test
    fun `a custom role gets exactly its permissions, and changes apply on the next request`() {
        val email = TestAuth.uniqueEmail("viewer")
        val viewer = TestAuth.verifiedUser(email)
        TestAuth.createRole(owner, orgId, "customer-viewer", mapOf("customer" to listOf("read")))
        TestAuth.addMember(orgId, email, "customer-viewer")
        val id = create("Delta").path("id").asString()

        assertEquals(200, app.get(base(), viewer).statusCode())
        assertEquals(200, app.get("${base()}/$id", viewer).statusCode())
        assertEquals(403, app.post(base(), body("name" to "Nope"), viewer).statusCode())
        assertEquals(403, app.put("${base()}/$id", body("name" to "Nope", "version" to "0"), viewer).statusCode())
        assertEquals(403, app.delete("${base()}/$id?version=0", viewer).statusCode())
        assertEquals("Delta", json(app.get("${base()}/$id", owner).body()).path("name").asString())

        TestAuth.updateRole(owner, orgId, "customer-viewer", mapOf("customer" to listOf("read", "update")))
        assertEquals(200, app.put("${base()}/$id", body("name" to "Delta 2", "version" to "0"), viewer).statusCode())
        assertEquals(403, app.delete("${base()}/$id?version=1", viewer).statusCode())

        TestAuth.updateRole(owner, orgId, "customer-viewer", mapOf("project" to listOf("read")))
        assertEquals(403, app.get(base(), viewer).statusCode())
    }

    @Test
    fun `the database refuses malformed IDs and keeps the tenant key`() {
        TestDatabase.connect("demo_runtime").use { c ->
            assertFailsWith<SQLException> {
                c.prepareStatement("INSERT INTO demo.customer (id, org, name, created_at, version) VALUES ('xyz', 'ABCD', 'n', now(), 0)")
                    .use { it.executeUpdate() }
            }
            assertFailsWith<SQLException>("org must be a letter, then 3 letters or digits") {
                c.prepareStatement("INSERT INTO demo.customer (id, org, name, created_at, version) VALUES ('${ObjectIds.new()}', 'abcd', 'n', now(), 0)")
                    .use { it.executeUpdate() }
            }
            val unique = c.prepareStatement(
                "SELECT count(*) FROM pg_constraint WHERE conname = 'customer_org_key' AND contype = 'u'",
            ).use { st -> st.executeQuery().use { it.next(); it.getInt(1) } }
            assertEquals(1, unique)
        }
    }

    @Test
    fun `the name search can use the trigram index`() {
        TestDatabase.connect("demo_runtime").use { c ->
            c.createStatement().use { it.execute("SET enable_seqscan = off") }
            // The condition Hibernate generates for ...NameContainingIgnoreCase (see the dev SQL log);
            // the organization condition is left out, so only the trigram index can serve it.
            val plan = c.prepareStatement(
                "EXPLAIN SELECT id FROM demo.customer WHERE upper(name) LIKE upper(?) ESCAPE '\\'",
            ).use { st ->
                st.setString(1, "%acme%")
                st.executeQuery().use { rs -> generateSequence { if (rs.next()) rs.getString(1) else null }.joinToString("\n") }
            }
            assertTrue("customer_name_trgm_idx" in plan, plan)
        }
    }

    @Test
    fun `every repository of the app exposes scoped methods only`() {
        val scanner = object : ClassPathScanningCandidateComponentProvider(false) {
            override fun isCandidateComponent(beanDefinition: AnnotatedBeanDefinition) = beanDefinition.metadata.isInterface
        }
        scanner.addIncludeFilter(AssignableTypeFilter(Repository::class.java))
        val repositories = scanner.findCandidateComponents("dev.saas.demo").map { Class.forName(it.beanClassName) }
        assertTrue(CustomerRepository::class.java in repositories, repositories.toString())
        for (repository in repositories) {
            assertFalse(CrudRepository::class.java.isAssignableFrom(repository), "${repository.simpleName} extends CrudRepository")
            assertFalse(PagingAndSortingRepository::class.java.isAssignableFrom(repository), "${repository.simpleName} extends PagingAndSortingRepository")
            val unscoped = repository.methods.filter { it.name.startsWith("find") || it.name.startsWith("count") || it.name.startsWith("exists") }
                .filterNot { it.name.contains("Org") }
            assertTrue(unscoped.isEmpty(), "${repository.simpleName}: unscoped ${unscoped.map { it.name }}")
        }
    }
}
