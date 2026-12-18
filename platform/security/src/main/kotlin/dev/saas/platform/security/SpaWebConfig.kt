package dev.saas.platform.security

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication
import org.springframework.context.annotation.Configuration
import org.springframework.core.io.ClassPathResource
import org.springframework.core.io.Resource
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer
import org.springframework.web.servlet.resource.PathResourceResolver

/**
 * Serves the app's SPA from classpath:/static and answers client-side routes (/o/acme/...,
 * /invite/...) with index.html, so deep links and reloads work. Paths under api/ and actuator/
 * never fall back: an unknown API path stays 404 instead of returning the SPA.
 */
@Configuration
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class SpaWebConfig : WebMvcConfigurer {
    override fun addResourceHandlers(registry: ResourceHandlerRegistry) {
        registry.addResourceHandler("/**")
            .addResourceLocations("classpath:/static/")
            .resourceChain(true)
            .addResolver(SpaFallbackResolver())
    }

    private class SpaFallbackResolver : PathResourceResolver() {
        override fun getResource(resourcePath: String, location: Resource): Resource? {
            if (resourcePath.startsWith("api/") || resourcePath.startsWith("actuator/")) return null
            location.createRelative(resourcePath).takeIf { it.exists() && it.isReadable }?.let { return it }
            // A path with a file extension is a missing asset, not a route.
            if (resourcePath.substringAfterLast('/').contains('.')) return null
            return ClassPathResource("static/index.html").takeIf { it.exists() }
        }
    }
}
