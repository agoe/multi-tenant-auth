// An app's Spring Boot backend: apps/<name>/backend. Its frontend build (apps/<name>/frontend/dist)
// is served as static resources when present.
plugins {
    id("saas.kotlin-conventions")
    id("org.springframework.boot")
}

tasks.named<org.springframework.boot.gradle.tasks.bundling.BootJar>("bootJar") {
    archiveFileName = "app.jar"
}

tasks.named<Jar>("jar") {
    enabled = false
}

tasks.named<ProcessResources>("processResources") {
    from(layout.projectDirectory.dir("../frontend/dist")) {
        into("static")
    }
}
