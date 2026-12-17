// Modules with JPA entities: no-arg constructors and open classes for Hibernate proxies.
plugins {
    id("saas.kotlin-conventions")
    id("org.jetbrains.kotlin.plugin.jpa")
}

allOpen {
    annotation("jakarta.persistence.Entity")
    annotation("jakarta.persistence.MappedSuperclass")
    annotation("jakarta.persistence.Embeddable")
}
