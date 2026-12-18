package dev.saas.demo

import dev.saas.platform.persistence.ObjectIds
import dev.saas.platform.security.ApiException
import dev.saas.platform.security.RequiresPermission
import dev.saas.platform.security.TenantPrincipal
import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.EntityManager
import jakarta.persistence.Id
import jakarta.persistence.Index
import jakarta.persistence.Table
import jakarta.persistence.UniqueConstraint
import jakarta.persistence.Version
import org.hibernate.annotations.Check
import org.springframework.data.domain.Page
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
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
    // (organization_id, id) is the target of composite foreign keys from tenant children (projects).
    uniqueConstraints = [UniqueConstraint(name = "customer_org_id_key", columnNames = ["organization_id", "id"])],
    indexes = [Index(name = "customer_org_name_idx", columnList = "organization_id, name")],
)
@Check(name = "customer_id_format", constraints = "id ~ '^[0-9a-f]{24}$'")
class Customer(
    id: String,
    organizationId: String,
    @Column(nullable = false, length = NAME_MAX) var name: String,
    @Column(length = EMAIL_MAX) var email: String?,
    createdAt: Instant = Instant.now(),
) {
    // Fixed after creation, but `var` with a protected setter: Hibernate writes these fields when
    // it loads a row, and from JDK 26 on (JEP 500) a reflective write to a final field is refused.
    @Id
    @Column(length = 24)
    var id: String = id
        protected set

    @Column(name = "organization_id", nullable = false, updatable = false)
    var organizationId: String = organizationId
        protected set

    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = createdAt
        protected set

    @Version var version: Long = 0

    companion object {
        const val NAME_MAX = 200
        const val EMAIL_MAX = 254
    }
}

/** Scoped methods only: extends Repository, so unscoped findById/findAll/deleteById do not exist. */
interface CustomerRepository : Repository<Customer, String> {
    fun findByIdAndOrganizationId(id: String, organizationId: String): Customer?

    fun findAllByOrganizationIdOrderByNameAscIdAsc(organizationId: String, pageable: Pageable): Page<Customer>

    fun findAllByOrganizationIdAndNameContainingIgnoreCaseOrderByNameAscIdAsc(organizationId: String, name: String, pageable: Pageable): Page<Customer>

    fun delete(customer: Customer)
}

/** Request body for create and update. `version` is a string so JavaScript cannot round it. */
class CustomerInput(
    val name: String? = null,
    val email: String? = null,
    val version: String? = null,
    val organizationId: String? = null,
)

@Service
class CustomerService(
    private val customers: CustomerRepository,
    private val entityManager: EntityManager,
) {
    @Transactional(readOnly = true)
    fun list(organizationId: String, query: String?, page: Int, size: Int): Page<Customer> {
        val pageable = PageRequest.of(page.coerceAtLeast(0), size.coerceIn(1, 100))
        val q = query?.trim().orEmpty()
        return if (q.isEmpty()) {
            customers.findAllByOrganizationIdOrderByNameAscIdAsc(organizationId, pageable)
        } else {
            customers.findAllByOrganizationIdAndNameContainingIgnoreCaseOrderByNameAscIdAsc(organizationId, q.take(NAME_MAX_QUERY), pageable)
        }
    }

    @Transactional(readOnly = true)
    fun get(organizationId: String, id: String): Customer = find(organizationId, id)

    @Transactional
    fun create(organizationId: String, input: CustomerInput): Customer {
        val (name, email) = validate(organizationId, input, requireVersion = false)
        val customer = Customer(ObjectIds.new(), organizationId, name, email)
        entityManager.persist(customer) // assigned ID: persist, not save (no select-then-merge)
        return customer
    }

    @Transactional
    fun update(organizationId: String, id: String, input: CustomerInput): Customer {
        val customer = find(organizationId, id)
        val (name, email) = validate(organizationId, input, requireVersion = true)
        checkVersion(customer, input.version)
        customer.name = name
        customer.email = email
        entityManager.flush() // the new version goes back in the response
        return customer
    }

    @Transactional
    fun delete(organizationId: String, id: String, version: String?) {
        val customer = find(organizationId, id)
        checkVersion(customer, version)
        customers.delete(customer)
    }

    private fun find(organizationId: String, id: String): Customer {
        if (!ObjectIds.isValid(id)) throw ApiException.notFound()
        // Another organization's customer does not exist for this one: 404, not 403.
        return customers.findByIdAndOrganizationId(id, organizationId) ?: throw ApiException.notFound()
    }

    private fun checkVersion(customer: Customer, version: String?) {
        if (version?.toLongOrNull() != customer.version) throw ApiException.staleVersion(customer.version)
    }

    private fun validate(organizationId: String, input: CustomerInput, requireVersion: Boolean): Pair<String, String?> {
        val errors = linkedMapOf<String, String>()
        val name = input.name?.trim().orEmpty()
        val email = input.email?.trim()?.ifEmpty { null }
        if (name.isEmpty()) errors["name"] = "required"
        if (name.length > Customer.NAME_MAX) errors["name"] = "too_long"
        if (email != null && (email.length > Customer.EMAIL_MAX || !EMAIL.matches(email))) errors["email"] = "invalid"
        if (requireVersion && input.version?.toLongOrNull() == null) errors["version"] = "required"
        // The organization comes from the route; a body naming another one is refused.
        if (input.organizationId != null && input.organizationId != organizationId) errors["organizationId"] = "mismatch"
        if (errors.isNotEmpty()) throw ApiException.invalid(errors)
        return name to email
    }

    private companion object {
        val EMAIL = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")
        const val NAME_MAX_QUERY = 100
    }
}

@RestController
class CustomerController(
    private val service: CustomerService,
) {
    @GetMapping("/api/organizations/{orgId}/customers")
    @RequiresPermission(resource = "customer", action = "read")
    fun list(
        principal: TenantPrincipal,
        @RequestParam(required = false) q: String?,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "50") size: Int,
    ): Map<String, Any> {
        val result = service.list(principal.organizationId, q, page, size)
        return mapOf("items" to result.content.map(::json), "total" to result.totalElements)
    }

    @GetMapping("/api/organizations/{orgId}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "read")
    fun get(principal: TenantPrincipal, @PathVariable id: String) = json(service.get(principal.organizationId, id))

    @PostMapping("/api/organizations/{orgId}/customers")
    @RequiresPermission(resource = "customer", action = "create")
    @ResponseStatus(HttpStatus.CREATED)
    fun create(principal: TenantPrincipal, @RequestBody input: CustomerInput) = json(service.create(principal.organizationId, input))

    @PutMapping("/api/organizations/{orgId}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "update")
    fun update(principal: TenantPrincipal, @PathVariable id: String, @RequestBody input: CustomerInput) =
        json(service.update(principal.organizationId, id, input))

    @DeleteMapping("/api/organizations/{orgId}/customers/{id}")
    @RequiresPermission(resource = "customer", action = "delete")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(principal: TenantPrincipal, @PathVariable id: String, @RequestParam(required = false) version: String?) =
        service.delete(principal.organizationId, id, version)

    private fun json(c: Customer) =
        mapOf("id" to c.id, "name" to c.name, "email" to c.email, "version" to c.version.toString(), "createdAt" to c.createdAt.toString())
}
