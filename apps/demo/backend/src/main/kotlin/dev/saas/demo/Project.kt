package dev.saas.demo

import dev.saas.platform.persistence.ObjectIds
import dev.saas.platform.security.ApiException
import dev.saas.platform.security.RequiresPermission
import dev.saas.platform.security.TenantPrincipal
import jakarta.persistence.CollectionTable
import jakarta.persistence.Column
import jakarta.persistence.ElementCollection
import jakarta.persistence.Entity
import jakarta.persistence.EntityManager
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.Id
import jakarta.persistence.Index
import jakarta.persistence.JoinColumn
import jakarta.persistence.Table
import jakarta.persistence.Version
import org.hibernate.annotations.Check
import org.springframework.data.domain.Page
import org.springframework.data.domain.PageRequest
import org.springframework.data.domain.Pageable
import org.springframework.data.jpa.repository.EntityGraph
import org.springframework.data.repository.Repository
import org.springframework.http.HttpStatus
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
import java.math.BigDecimal
import java.time.Instant

/**
 * Projects (P4, MULTI-TENANCY.md): each belongs to one customer of the same organization. The
 * database holds that rule too, with the composite foreign key
 * (org, customer_id) -> customer (org, id) from db/schema-extras.sql:
 * a project cannot point at another organization's customer, whatever the code does.
 */
@Entity
@Table(
    name = "project",
    indexes = [
        Index(name = "project_org_customer_name_idx", columnList = "org, customer_id, name"),
        Index(name = "project_org_name_idx", columnList = "org, name"),
    ],
)
@Check(name = "project_id_format", constraints = "id ~ '^[0-9a-f]{24}$'")
@Check(name = "project_org_format", constraints = "org ~ '^[A-Z][A-Z0-9]{3}$'")
class Project(
    id: String,
    org: String,
    customerId: String,
    @Column(nullable = false, length = NAME_MAX) var name: String,
    @Column(length = DESCRIPTION_MAX) var description: String?,
    @Enumerated(EnumType.STRING) @Column(nullable = false, length = 16) var status: ProjectStatus,
    /** Money: exact decimal, two places; a decimal string in JSON ("12500.00"), never a float. */
    @Column(precision = 14, scale = 2) var budget: BigDecimal? = null,
    createdAt: Instant = Instant.now(),
) {
    /** Values of catalogue.json "labels". Loaded only when one project is read. */
    @ElementCollection
    @CollectionTable(name = "project_label", joinColumns = [JoinColumn(name = "project_id")])
    @Column(name = "label", nullable = false, length = 32)
    var labels: MutableSet<String> = mutableSetOf()

    // Fixed after creation; var with a protected setter because Hibernate writes them on load
    // (JEP 500, see Customer).
    @Id
    @Column(length = 24)
    var id: String = id
        protected set

    /** The organization's 4-character code (TenantPrincipal.org), the tenant key. */
    @Column(name = "org", nullable = false, updatable = false, length = 4)
    var org: String = org
        protected set

    /** A project stays with its customer: moving it would be a new project. */
    @Column(name = "customer_id", nullable = false, updatable = false, length = 24)
    var customerId: String = customerId
        protected set

    @Column(name = "created_at", nullable = false, updatable = false)
    var createdAt: Instant = createdAt
        protected set

    @Version var version: Long = 0

    companion object {
        const val NAME_MAX = 200
        const val DESCRIPTION_MAX = 2000
        const val LABELS_MAX = 10
        /** 12 digits before the point: NUMERIC(14,2). */
        val BUDGET_MAX = BigDecimal("999999999999.99")
    }
}

enum class ProjectStatus { ACTIVE, ARCHIVED }

/** Scoped methods only (see CustomerRepository). */
interface ProjectRepository : Repository<Project, String> {
    fun findByIdAndOrg(id: String, org: String): Project?

    /** The same row with its labels, in one query (a join). */
    @EntityGraph(attributePaths = ["labels"])
    fun findDetailedByIdAndOrg(id: String, org: String): Project?

    fun findAllByOrgOrderByNameAscIdAsc(org: String, pageable: Pageable): Page<Project>

    fun findAllByOrgAndNameContainingIgnoreCaseOrderByNameAscIdAsc(org: String, name: String, pageable: Pageable): Page<Project>

    fun findAllByOrgAndCustomerIdOrderByNameAscIdAsc(org: String, customerId: String, pageable: Pageable): Page<Project>

    fun findAllByOrgAndCustomerIdAndNameContainingIgnoreCaseOrderByNameAscIdAsc(
        org: String,
        customerId: String,
        name: String,
        pageable: Pageable,
    ): Page<Project>

    fun countByOrgAndCustomerId(org: String, customerId: String): Long

    fun delete(project: Project)
}

/** Request body for create and update. `customerId` is set on create only. */
class ProjectInput(
    val name: String? = null,
    val description: String? = null,
    val status: String? = null,
    /** Decimal string with a point, e.g. "12500.50"; empty or null for none. */
    val budget: String? = null,
    /** Null on update: keep the labels as they are. */
    val labels: List<String>? = null,
    val customerId: String? = null,
    val version: String? = null,
    val org: String? = null,
)

@Service
class ProjectService(
    private val projects: ProjectRepository,
    private val customers: CustomerRepository,
    private val entityManager: EntityManager,
    private val catalogue: Catalogue,
) {
    @Transactional(readOnly = true)
    fun list(org: String, customerId: String?, query: String?, page: Int, size: Int): Page<Project> {
        val pageable = PageRequest.of(page.coerceAtLeast(0), size.coerceIn(1, 100))
        val q = query?.trim().orEmpty().take(100)
        // No search text: no name filter at all (a LIKE '%%' would only cost time).
        if (customerId == null) {
            return if (q.isEmpty()) {
                projects.findAllByOrgOrderByNameAscIdAsc(org, pageable)
            } else {
                projects.findAllByOrgAndNameContainingIgnoreCaseOrderByNameAscIdAsc(org, q, pageable)
            }
        }
        val found = if (q.isEmpty()) {
            projects.findAllByOrgAndCustomerIdOrderByNameAscIdAsc(org, customerId, pageable)
        } else {
            projects.findAllByOrgAndCustomerIdAndNameContainingIgnoreCaseOrderByNameAscIdAsc(org, customerId, q, pageable)
        }
        // Another organization's (or an unknown) customer does not exist here: 404, as for its URL.
        // Only an empty result needs the check: rows found under (org, customerId) prove the customer is ours.
        if (found.isEmpty && customer(org, customerId) == null) throw ApiException.notFound()
        return found
    }

    @Transactional(readOnly = true)
    fun get(org: String, id: String): Project = findDetailed(org, id)

    @Transactional
    fun create(org: String, input: ProjectInput): Project {
        val valid = validate(org, input, creating = true)
        val project = Project(ObjectIds.new(), org, valid.customerId!!, valid.name, valid.description, valid.status, valid.budget)
        project.labels.addAll(valid.labels.orEmpty())
        entityManager.persist(project)
        return project
    }

    @Transactional
    fun update(org: String, id: String, input: ProjectInput): Project {
        val project = findDetailed(org, id)
        val valid = validate(org, input, creating = false)
        if (input.customerId != null && input.customerId != project.customerId) throw ApiException.invalid(mapOf("customerId" to "immutable"))
        checkVersion(project, input.version)
        project.name = valid.name
        project.description = valid.description
        project.status = valid.status
        project.budget = valid.budget
        valid.labels?.let {
            project.labels.clear()
            project.labels.addAll(it)
        }
        entityManager.flush()
        return project
    }

    @Transactional
    fun delete(org: String, id: String, version: String?) {
        val project = find(org, id)
        checkVersion(project, version)
        projects.delete(project)
    }

    @Transactional(readOnly = true)
    fun countForCustomer(org: String, customerId: String): Long = projects.countByOrgAndCustomerId(org, customerId)

    private fun customer(org: String, id: String): Customer? =
        if (ObjectIds.isValid(id)) customers.findByIdAndOrg(id, org) else null

    private fun find(org: String, id: String): Project {
        if (!ObjectIds.isValid(id)) throw ApiException.notFound()
        return projects.findByIdAndOrg(id, org) ?: throw ApiException.notFound()
    }

    private fun findDetailed(org: String, id: String): Project {
        if (!ObjectIds.isValid(id)) throw ApiException.notFound()
        return projects.findDetailedByIdAndOrg(id, org) ?: throw ApiException.notFound()
    }

    private fun checkVersion(project: Project, version: String?) {
        if (version?.toLongOrNull() != project.version) throw ApiException.staleVersion(project.version)
    }

    private class Valid(
        val name: String,
        val description: String?,
        val status: ProjectStatus,
        val budget: BigDecimal?,
        val labels: Set<String>?,
        val customerId: String?,
    )

    private fun validate(org: String, input: ProjectInput, creating: Boolean): Valid {
        val errors = linkedMapOf<String, String>()
        val name = input.name?.trim().orEmpty()
        val description = input.description?.trim()?.ifEmpty { null }
        if (name.isEmpty()) errors["name"] = "required"
        if (name.length > Project.NAME_MAX) errors["name"] = "too_long"
        if (description != null && description.length > Project.DESCRIPTION_MAX) errors["description"] = "too_long"
        val status = when (input.status) {
            null -> ProjectStatus.ACTIVE
            else -> ProjectStatus.entries.firstOrNull { it.name.equals(input.status, ignoreCase = true) }.also { if (it == null) errors["status"] = "invalid" }
        } ?: ProjectStatus.ACTIVE
        val budgetText = input.budget?.trim()?.ifEmpty { null }
        val budget = budgetText?.let { text ->
            val value = if (BUDGET.matches(text)) BigDecimal(text) else null
            when {
                value == null -> null.also { errors["budget"] = "invalid" }
                value > Project.BUDGET_MAX -> null.also { errors["budget"] = "too_large" }
                else -> value.setScale(2)
            }
        }
        val labels = input.labels?.map { it.trim() }?.toSet()
        if (labels != null) {
            if (labels.size > Project.LABELS_MAX) errors["labels"] = "too_many"
            if (labels.any { it !in catalogue.labels }) errors["labels"] = "invalid"
        }
        if (creating) {
            // A customer of this organization only. Unknown, malformed and foreign look alike.
            when {
                input.customerId.isNullOrEmpty() -> errors["customerId"] = "required"
                customer(org, input.customerId) == null -> errors["customerId"] = "not_found"
            }
        } else if (input.version?.toLongOrNull() == null) {
            errors["version"] = "required"
        }
        if (input.org != null && input.org != org) errors["org"] = "mismatch"
        if (errors.isNotEmpty()) throw ApiException.invalid(errors)
        return Valid(name, description, status, budget, labels, input.customerId)
    }

    private companion object {
        /** Not negative, at most two decimal places, a point as separator (the UI converts German input). */
        val BUDGET = Regex("^[0-9]{1,15}(\\.[0-9]{1,2})?$")
    }
}

@RestController
class ProjectController(
    private val service: ProjectService,
) {
    @GetMapping("/api/organizations/{org}/projects")
    @RequiresPermission(resource = "project", action = "read")
    fun list(
        principal: TenantPrincipal,
        @RequestParam(required = false) customerId: String?,
        @RequestParam(required = false) q: String?,
        @RequestParam(defaultValue = "0") page: Int,
        @RequestParam(defaultValue = "50") size: Int,
    ): Map<String, Any> {
        val result = service.list(principal.org, customerId, q, page, size)
        return mapOf("items" to result.content.map(::summary), "total" to result.totalElements)
    }

    @GetMapping("/api/organizations/{org}/projects/{id}")
    @RequiresPermission(resource = "project", action = "read")
    fun get(principal: TenantPrincipal, @PathVariable id: String) = json(service.get(principal.org, id))

    @PostMapping("/api/organizations/{org}/projects")
    @RequiresPermission(resource = "project", action = "create")
    @ResponseStatus(HttpStatus.CREATED)
    fun create(principal: TenantPrincipal, @RequestBody input: ProjectInput) = json(service.create(principal.org, input))

    @PutMapping("/api/organizations/{org}/projects/{id}")
    @RequiresPermission(resource = "project", action = "update")
    fun update(principal: TenantPrincipal, @PathVariable id: String, @RequestBody input: ProjectInput) =
        json(service.update(principal.org, id, input))

    @DeleteMapping("/api/organizations/{org}/projects/{id}")
    @RequiresPermission(resource = "project", action = "delete")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(principal: TenantPrincipal, @PathVariable id: String, @RequestParam(required = false) version: String?) =
        service.delete(principal.org, id, version)

    private fun json(p: Project) = summary(p) + ("labels" to p.labels.sorted())

    /** List rows: no labels, so a page costs one query. */
    private fun summary(p: Project) =
        mapOf(
            "id" to p.id,
            "customerId" to p.customerId,
            "name" to p.name,
            "description" to p.description,
            "status" to p.status.name.lowercase(),
            "budget" to p.budget?.toPlainString(),
            "version" to p.version.toString(),
            "createdAt" to p.createdAt.toString(),
        )
}
