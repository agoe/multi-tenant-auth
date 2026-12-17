plugins {
    `kotlin-dsl`
}

// Locks the plugin versions the conventions apply (build-logic/gradle.lockfile).
dependencyLocking {
    lockAllConfigurations()
}

dependencies {
    implementation("org.jetbrains.kotlin:kotlin-gradle-plugin:2.5.0")
    implementation("org.jetbrains.kotlin:kotlin-allopen:2.5.0")
    implementation("org.jetbrains.kotlin:kotlin-noarg:2.5.0")
    implementation("org.springframework.boot:spring-boot-gradle-plugin:4.2.0")
}
