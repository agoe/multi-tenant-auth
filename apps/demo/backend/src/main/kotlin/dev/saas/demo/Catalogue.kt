package dev.saas.demo

import org.springframework.stereotype.Component
import tools.jackson.databind.JsonNode
import tools.jackson.databind.ObjectMapper

/**
 * The fixed choices of the demo's grouped selects (industries, project labels), read from
 * classpath catalogue.json. The frontend imports the same file, so both sides always agree.
 */
@Component
class Catalogue(objectMapper: ObjectMapper) {
    private val root: JsonNode = javaClass.getResourceAsStream("/catalogue.json").use { objectMapper.readTree(it) }

    val industries: Set<String> = values("industries")
    val labels: Set<String> = values("labels")

    private fun values(name: String): Set<String> {
        val groups = root.path(name)
        return (0 until groups.size()).flatMap { g ->
            val options = groups.get(g).path("options")
            (0 until options.size()).map { options.get(it).path("value").asString() }
        }.toSet()
    }
}
