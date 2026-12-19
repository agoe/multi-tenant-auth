package dev.saas.demo

import dev.saas.platform.security.RequiresPermission
import dev.saas.platform.security.TenantPrincipal
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController

/** P1 walking skeleton: one protected tenant endpoint. */
@RestController
class PingController {
    @GetMapping("/api/organizations/{org}/ping")
    @RequiresPermission(resource = "customer", action = "read")
    fun ping(principal: TenantPrincipal) =
        mapOf("pong" to true, "organizationId" to principal.organizationId, "org" to principal.org, "userId" to principal.userId)
}
