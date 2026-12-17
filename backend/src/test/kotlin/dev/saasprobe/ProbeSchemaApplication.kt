package dev.saasprobe

import dev.saas.prototype.Application
import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.Id
import jakarta.persistence.Table
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.persistence.autoconfigure.EntityScan

/**
 * Test-only application: the real application plus one probe entity, used to prove that the
 * Hibernate schema-update step creates tables with the migration role, keeps existing data when
 * re-run, and that the runtime role then validates the schema. Lives outside the application's
 * package so other tests never see the probe entity.
 */
@SpringBootApplication(scanBasePackageClasses = [Application::class])
@EntityScan(basePackageClasses = [Application::class, ProbeRecord::class])
class ProbeSchemaApplication

@Entity
@Table(name = "probe_record")
class ProbeRecord(
    @Id val id: String,
    @Column(nullable = false) var label: String,
)
