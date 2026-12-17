plugins {
    id("saas.library-conventions")
}

// JPA on the app's own business schema, with the runtime/migrator role split.
dependencies {
    api("org.springframework.boot:spring-boot-starter-data-jpa")
    runtimeOnly("org.postgresql:postgresql")
}
