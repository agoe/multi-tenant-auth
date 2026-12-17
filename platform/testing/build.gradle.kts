plugins {
    id("saas.library-conventions")
}

// Test helpers for the throwaway database created by scripts/test.sh.
dependencies {
    runtimeOnly("org.postgresql:postgresql")
}
