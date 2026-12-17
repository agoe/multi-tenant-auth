plugins {
    id("saas.spring-app-conventions")
    id("saas.jpa-conventions")
}

dependencies {
    implementation(project(":platform:security"))
    implementation(project(":platform:persistence"))
    testImplementation(project(":platform:testing"))
    testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test")
}
