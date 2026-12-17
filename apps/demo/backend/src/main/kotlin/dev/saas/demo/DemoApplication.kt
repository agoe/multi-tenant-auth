package dev.saas.demo

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

/** The customers-and-projects prototype app. Shared platform beans come from dev.saas.platform. */
@SpringBootApplication(scanBasePackages = ["dev.saas.demo", "dev.saas.platform"])
class DemoApplication

fun main(args: Array<String>) {
    runApplication<DemoApplication>(*args)
}
