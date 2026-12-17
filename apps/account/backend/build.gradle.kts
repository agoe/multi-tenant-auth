plugins {
    id("saas.spring-app-conventions")
}

// The central account app: sign-up, verification, recovery, later invitations and
// organization admin. It has no business schema of its own.
dependencies {
    implementation(project(":platform:security"))
    testImplementation(project(":platform:testing"))
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
}
