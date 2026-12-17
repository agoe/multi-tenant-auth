pluginManagement {
    includeBuild("build-logic")
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        mavenCentral()
    }
}

rootProject.name = "saas-prototype"

// Shared Kotlin modules used by every app.
include(":platform:security", ":platform:persistence", ":platform:testing")

// One Spring Boot application per app. Add a new app here and under apps/<name>/.
include(":apps:account:backend", ":apps:demo:backend")
