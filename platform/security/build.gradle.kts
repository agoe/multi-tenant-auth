plugins {
    id("saas.library-conventions")
}

// Web security baseline and the auth-service integration shared by every app.
dependencies {
    api("org.springframework.boot:spring-boot-starter-webmvc")
    api("org.springframework.boot:spring-boot-starter-security")
    api("org.springframework.boot:spring-boot-starter-actuator")
    api("org.springframework.boot:spring-boot-starter-restclient")
    api("tools.jackson.module:jackson-module-kotlin")
}
