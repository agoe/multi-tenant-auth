package dev.saas.account

import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.runApplication

/** Central account app. Shared platform beans come from dev.saas.platform. */
@SpringBootApplication(scanBasePackages = ["dev.saas.account", "dev.saas.platform"])
class AccountApplication

fun main(args: Array<String>) {
    runApplication<AccountApplication>(*args)
}
