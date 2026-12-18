// Shared Kotlin/Spring defaults for every JVM module.
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.springframework.boot.gradle.plugin.SpringBootPlugin

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.kotlin.plugin.spring")
}

group = "dev.saas"
version = "0.0.1-SNAPSHOT"

// Bytecode level 21; builds on any JDK 21 or newer (no toolchain download).
java {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_21
        freeCompilerArgs.addAll("-Xjsr305=strict")
    }
}

// Dependency locks per module (gradle.lockfile). Refresh with: ./gradlew resolveAndLockAll --write-locks
dependencyLocking {
    lockAllConfigurations()
}

dependencies {
    "implementation"(platform(SpringBootPlugin.BOM_COORDINATES))
    "testImplementation"(platform(SpringBootPlugin.BOM_COORDINATES))
    "implementation"("org.jetbrains.kotlin:kotlin-reflect")
    "testImplementation"("org.springframework.boot:spring-boot-starter-test")
    "testImplementation"("org.jetbrains.kotlin:kotlin-test-junit5")
    "testRuntimeOnly"("org.junit.platform:junit-platform-launcher")
}

tasks.register("resolveAndLockAll") {
    notCompatibleWithConfigurationCache("resolves configurations at execution time")
    doFirst {
        require(gradle.startParameter.isWriteDependencyLocks) { "run with --write-locks" }
    }
    doLast {
        configurations.filter { it.isCanBeResolved }.forEach { it.resolve() }
    }
}

tasks.withType<Test>().configureEach {
    useJUnitPlatform()
    // The tests run against an external, freshly created database: never reuse a result.
    outputs.upToDateWhen { false }
    outputs.cacheIf { false }
    // The throwaway database is created by scripts/test.sh, which passes these on.
    listOf("DB_HOST", "DB_PORT", "DB_NAME", "SECRETS_DIR", "AUTH_SERVICE_URL", "TEST_PUBLIC_ORIGIN").forEach { name ->
        System.getenv(name)?.let { environment(name, it) }
    }
    // A locale with a decimal comma, everywhere: code that formats numbers with the default
    // locale then fails here too, not only on a German machine.
    systemProperty("user.language", "de")
    systemProperty("user.country", "DE")
    // JDK 26 and newer (JEP 500): a reflective write to a final field fails the test instead of
    // printing a warning, e.g. Spring injecting a constructor property whose annotation also
    // landed on the field. Older JDKs do not know the option, so it is passed only from 26 on.
    val launcher = javaLauncher
    jvmArgumentProviders.add(
        CommandLineArgumentProvider {
            if (launcher.get().metadata.languageVersion.asInt() >= 26) {
                listOf("--illegal-final-field-mutation=deny")
            } else {
                emptyList()
            }
        },
    )
    testLogging {
        events("passed", "skipped", "failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
}
