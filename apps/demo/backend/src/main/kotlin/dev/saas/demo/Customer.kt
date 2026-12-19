package dev.saas.demo

import dev.saas.platform.persistence.ObjectIds
import dev.saas.platform.security.ApiException
import dev.saas.platform.security.RequiresPermission
import dev.saas.platform.security.TenantPrincipal
import jakarta.persistence.CollectionTable
import jakarta.persistence.Column
import jakarta.persistence.ElementCollection
import jakarta.persistence.Embeddable
import jakarta.persistence.Entity
import jakarta.persistence.EntityManager
import jakarta.persistence.Id
import jakarta.persistence.Index
import jakarta.persistence.JoinColumn
import jakarta.persistence.OrderColumn
import jakarta.persistence.Table
import jakarta.persistence.UniqueConstraint
import jakarta.persistence.Version
import org.hibernate.annotations.Check
import org.springframework.data.domain.Page
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
import org.springframework.data.domain.Sort
import org.springframework.data.jpa.repository.EntityGraph
import org.springframework.data.repository.Repository
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.ResponseStatus
import org.springframework.web.bind.annotation.RestController
import org.springframework.http.HttpStatus
import java.time.Instant

/**
 * Customers, the first tenant entity (P4, MULTI-TENANCY.md). Every row belongs to one
 * organization; every query is scoped by the organization of the authorized route.
 */
@Entity
@Table(
    name = "customer",
    // (org, id) is the target of composite foreign keys from tenant children (projects).
    uniqueConstraints = [UniqueConstraint(name = "customer_org_key", columnNames = ["org", "id"])],
    indexes = [Index(name = "customer_org_name_idx", columnList = "org, name")],
)
@Check(name = "customer_id_format", constraints = "id ~ '^[0-9a-f]{24}$'")
@Check(name = "customer_org_format", constraints = "org ~ '^[A-Z][A-Z0-9]{3}$'")
class Customer(
    id: String,
    org: String,
    @Column(nullable = false, length = NAME_MAX) var name: String,
    @Column(length = EMAIL_MAX) var email: String?,
    /** A value of catalogue.json "industries", or null. */
    @Column(length = 32) var industry: String? = null,
    createdAt: Instant = Instant.now(),
) {
    /**
     * Contact people, in the order the user arranged them (a dynamic field array in the UI).
     * Loaded only when one customer is read: the list does not touch this table.
     */
    @ElementCollection
    @CollectionTable(name = "customer_contact", joinColumns = [JoinColumn(name = "customer_id")])
    @OrderColumn(name = "position")
    var contacts: MutableList<CustomerContact> = mutableListOf()

    // Fixed after creation, but `var` with a protected setter: Hibernate writes these fields when
    // it loads a row, and from JDK 26 on (JEP 500) a reflective write to a final field is refused.
    @Id
    @Column(length = 24)
    var id: String = id
        protected set

    /** The organization's 4-character code (TenantPrincipal.org), the tenant key. */
    @Column(name = "org", nullable = false, updatable = false, length = 4)
    var org: String = org
        protected set

    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = createdAt
        protected set

    @Version var version: Long = 0

    companion object {
        const val NAME_MAX = 200
        const val EMAIL_MAX = 254
        const val CONTACTS_MAX = 20
    }
}

@Embeddable
class CustomerContact(
    @Column(nullable = false, length = Customer.NAME_MAX) var name: String = "",
    @Column(length = Customer.EMAIL_MAX) var email: String? = null,
    @Column(length = PHONE_MAX) var phone: String? = null,
) {
    companion object {
        const val PHONE_MAX = 40
    }
}

class ContactInput(
    val name: String? = null,
    val email: String? = null,
    val phone: String? = null,
)

/** Scoped methods only: extends Repository, so unscoped findById/findAll/deleteById do not exist. */
interface CustomerRepository : Repository<Customer, String> {
    fun findByIdAndOrg(id: String, org: String): Customer?

    /** The same row with its contacts, in one query (a join). */
    @EntityGraph(attributePaths = ["contacts"])
    fun findDetailedByIdAndOrg(id: String, org: String): Customer?

    /** Sorted by the Pageable's sort (CustomerService.list: an allow-listed column, then id). */
    fun findAllByOrg(org: String, pageable: Pageable): Page<Customer>

    fun findAllByOrgAndNameContainingIgnoreCase(org: String, name: String, pageable: Pageable): Page<Customer>

    fun delete(customer: Customer)
}

/** Request body for create and update. `version` is a string so JavaScript cannot round it. */
class CustomerInput(
    val name: String? = null,
    val email: String? = null,
    val industry: String? = null,
    /** Null on update: keep the contacts as they are. */
    val contacts: List<ContactInput>? = null,
    val version: String? = null,
    val org: String? = null,
)

@Service
class CustomerService(
    private val customers: CustomerRepository,
    private val projects: ProjectRepository,
    private val entityManager: EntityManager,
    private val catalogue: Catalogue,
) {
    /**
     * One page, sorted server-side. `sort` is one of [SORTS] (anything else falls back to name),
     * `dir` asc or desc; the id breaks ties so pages never overlap.
     */
    @Transactional(readOnly = true)
    fun list(org: String, query: String?, page: Int, size: Int, sort: String? = null, dir: String? = null): Page<Customer> {
        val property = SORTS[sort] ?: "name"
        val direction = if (dir.equals("desc", ignoreCase = true)) Sort.Direction.DESC else Sort.Direction.ASC
        val order = Sort.by(direction, property).and(Sort.by(direction, "id"))
        val pageable = PageRequest.of(page.coerceAtLeast(0), size.coerceIn(1, 100), order)
        val q = query?.trim().orEmpty()
        return if (q.isEmpty()) {
            customers.findAllByOrg(org, pageable)
        } else {
            customers.findAllByOrgAndNameContainingIgnoreCase(org, q.take(NAME_MAX_QUERY), pageable)
        }
    }

    @Transactional(readOnly = true)
    fun get(org: String, id: String): Customer = findDetailed(org, id)

    @Transactional
    fun create(org: String, input: CustomerInput): Customer {
        val valid = validate(org, input, requireVersion = false)
        val customer = Customer(ObjectIds.new(), org, valid.name, valid.email, valid.industry)
        customer.contacts.addAll(valid.contacts.orEmpty())
        entityManager.persist(customer) // assigned ID: persist, not save (no select-then-merge)
        return customer
    }

    @Transactional
    fun update(org: String, id: String, input: CustomerInput): Customer {
        val customer = findDetailed(org, id)
        val valid = validate(org, input, requireVersion = true)
        checkVersion(customer, input.version)
        customer.name = valid.name
        customer.email = valid.email
        customer.industry = valid.industry
        valid.contacts?.let {
            customer.contacts.clear()
            customer.contacts.addAll(it)
        }
        entityManager.flush() // the new version goes back in the response
        return customer
    }

    @Transactional
    fun delete(org: String, id: String, version: String?) {
        val customer = find(org, id)
        checkVersion(customer, version)
        // Projects are not deleted along with their customer (owner can change this later); the
        // composite foreign key refuses it in the database too.
        val count = projects.countByOrgAndCustomerId(org, id)
        if (count > 0) throw ApiException(409, "has_projects", mapOf("projects" to count))
        customers.delete(customer)
    }

    private fun find(org: String, id: String): Customer {
        if (!ObjectIds.isValid(id)) throw ApiException.notFound()
        // Another organization's customer does not exist for this one: 404, not 403.
        return customers.findByIdAndOrg(id, org) ?: throw ApiException.notFound()
    }

    private fun findDetailed(org: String, id: String): Customer {
        if (!ObjectIds.isValid(id)) throw ApiException.notFound()
        // Another organization's customer does not exist for this one: 404, not 403.
        return customers.findDetailedByIdAndOrg(id, org) ?: throw ApiException.notFound()
    }

    private fun checkVersion(customer: Customer, version: String?) {
        if (version?.toLongOrNull() != customer.version) throw ApiException.staleVersion(customer.version)
    }

    private class Valid(val name: String, val email: String?, val industry: String?, val contacts: List<CustomerContact>?)

    /** Field errors are keyed by the field's path in the form, e.g. contacts.2.email. */
    private fun validate(org: String, input: CustomerInput, requireVersion: Boolean): Valid {
        val errors = linkedMapOf<String, String>()
        val name = input.name?.trim().orEmpty()
        val email = input.email?.trim()?.ifEmpty { null }
        val industry = input.industry?.trim()?.ifEmpty { null }
        if (name.isEmpty()) errors["name"] = "required"
        if (name.length > Customer.NAME_MAX) errors["name"] = "too_long"
        if (email != null && (email.length > Customer.EMAIL_MAX || !EMAIL.matches(email))) errors["email"] = "invalid"
        if (industry != null && industry !in catalogue.industries) errors["industry"] = "invalid"
        val contacts = input.contacts?.let { list ->
            if (list.size > Customer.CONTACTS_MAX) errors["contacts"] = "too_many"
            list.take(Customer.CONTACTS_MAX).mapIndexed { i, c ->
                val contactName = c.name?.trim().orEmpty()
                val contactEmail = c.email?.trim()?.ifEmpty { null }
                val phone = c.phone?.trim()?.ifEmpty { null }
                if (contactName.isEmpty()) errors["contacts.$i.name"] = "required"
                if (contactName.length > Customer.NAME_MAX) errors["contacts.$i.name"] = "too_long"
                if (contactEmail != null && (contactEmail.length > Customer.EMAIL_MAX || !EMAIL.matches(contactEmail))) {
                    errors["contacts.$i.email"] = "invalid"
                }
                if (phone != null && (phone.length > CustomerContact.PHONE_MAX || !PHONE.matches(phone))) errors["contacts.$i.phone"] = "invalid"
                CustomerContact(contactName, contactEmail, phone)
            }
        }
        if (requireVersion && input.version?.toLongOrNull() == null) errors["version"] = "required"
        // The organization comes from the route; a body naming another one is refused.
        if (input.org != null && input.org != org) errors["org"] = "mismatch"
        if (errors.isNotEmpty()) throw ApiException.invalid(errors)
        return Valid(name, email, industry, contacts)
    }

    private companion object {
        val EMAIL = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")
        val PHONE = Regex("^[+0-9 ()/-]{3,40}$")
        const val NAME_MAX_QUERY = 100
        /** Sort keys the API accepts, mapped to entity properties. */
        val SORTS = mapOf("name" to "name", "createdAt" to "createdAt", "industry" to "industry")
    }
}

@RestController
class CustomerController(
    private val service: CustomerService,
) {
    @GetMapping("/api/organizations/{org}/customers")
    @RequiresPermission(resource = "customer", action = "read")
    fun list(
        principal: TenantPrincipal,
        @RequestParam(required = false) q: String?,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "50") size: Int,
        @RequestParam(required = false) sort: String?,
        @RequestParam(required = false) dir: String?,
    ): Map<String, Any> {
        val result = service.list(principal.org, q, page, size, sort, dir)
        return mapOf("items" to result.content.map(::summary), "total" to result.totalElements)
    }

    @GetMapping("/api/organizations/{org}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "read")
    fun get(principal: TenantPrincipal, @PathVariable id: String) = json(service.get(principal.org, id))

    @PostMapping("/api/organizations/{org}/customers")
    @RequiresPermission(resource = "customer", action = "create")
    @ResponseStatus(HttpStatus.CREATED)
    fun create(principal: TenantPrincipal, @RequestBody input: CustomerInput) = json(service.create(principal.org, input))

    @PutMapping("/api/organizations/{org}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "update")
    fun update(principal: TenantPrincipal, @PathVariable id: String, @RequestBody input: CustomerInput) =
        json(service.update(principal.org, id, input))

    @DeleteMapping("/api/organizations/{org}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "delete")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(principal: TenantPrincipal, @PathVariable id: String, @RequestParam(required = false) version: String?) =
        service.delete(principal.org, id, version)

    /** List rows: no contacts, so a page costs one query. */
    private fun summary(c: Customer) =
        mapOf(
            "id" to c.id,
            "name" to c.name,
            "email" to c.email,
            "industry" to c.industry,
            "version" to c.version.toString(),
            "createdAt" to c.createdAt.toString(),
        )

    private fun json(c: Customer) =
        summary(c) + ("contacts" to c.contacts.map { mapOf("name" to it.name, "email" to it.email, "phone" to it.phone) })
}
