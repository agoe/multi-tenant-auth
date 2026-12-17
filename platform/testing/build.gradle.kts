plugins {
    id("saas.library-conventions")
}

// Test helpers for the throwaway database and the auth service started by scripts/test.sh.
dependencies {
    api("tools.jackson.core:jackson-databind")
    runtimeOnly("org.postgresql:postgresql")
}
