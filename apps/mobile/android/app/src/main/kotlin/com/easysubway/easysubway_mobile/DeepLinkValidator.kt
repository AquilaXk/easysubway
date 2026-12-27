package com.easysubway.easysubway_mobile

import android.net.Uri
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

internal data class ParsedDeepLinkUri(
    val isHierarchical: Boolean,
    val scheme: String?,
    val host: String?,
    val path: String?,
    val userInfo: String?,
    val port: Int,
    val encodedFragment: String?,
    val queryParameters: Map<String, List<String>>,
) {
    val queryParameterNames: Set<String>
        get() = queryParameters.keys

    fun firstQueryParameter(name: String): String? = queryParameters[name]?.firstOrNull()
}

internal object DeepLinkValidator {
    const val SCHEME = "easysubway"
    private val identifierPattern = Regex("^[A-Za-z0-9._:-]{1,64}$")

    fun fromAndroidUri(uri: Uri?): ParsedDeepLinkUri? {
        if (uri == null) {
            return null
        }
        val queryMap = if (uri.isHierarchical) {
            uri.queryParameterNames.associateWith { name -> uri.getQueryParameters(name) }
        } else {
            emptyMap()
        }
        return ParsedDeepLinkUri(
            isHierarchical = uri.isHierarchical,
            scheme = uri.scheme,
            host = uri.host,
            path = uri.path,
            userInfo = uri.userInfo,
            port = uri.port,
            encodedFragment = uri.encodedFragment,
            queryParameters = queryMap,
        )
    }

    fun parseRawUri(rawUri: String?): ParsedDeepLinkUri? {
        if (rawUri.isNullOrBlank()) {
            return null
        }
        val parsed = try {
            URI(rawUri)
        } catch (_: Exception) {
            return null
        }
        val isHierarchical = !parsed.isOpaque
        val queryMap = linkedMapOf<String, MutableList<String>>()
        val rawQuery = parsed.rawQuery
        if (isHierarchical && !rawQuery.isNullOrEmpty()) {
            for (pair in rawQuery.split('&')) {
                if (pair.isEmpty()) continue
                val separator = pair.indexOf('=')
                val rawKey = if (separator >= 0) pair.substring(0, separator) else pair
                val rawValue = if (separator >= 0) pair.substring(separator + 1) else ""
                val key = URLDecoder.decode(rawKey, StandardCharsets.UTF_8.name())
                val value = URLDecoder.decode(rawValue, StandardCharsets.UTF_8.name())
                queryMap.getOrPut(key) { mutableListOf() }.add(value)
            }
        }
        return ParsedDeepLinkUri(
            isHierarchical = isHierarchical,
            scheme = parsed.scheme,
            host = parsed.host,
            path = parsed.path,
            userInfo = parsed.rawUserInfo,
            port = parsed.port,
            encodedFragment = parsed.rawFragment,
            queryParameters = queryMap,
        )
    }

    fun isValidIdentifier(value: String): Boolean = identifierPattern.matches(value)

    fun isValidJourneyDeepLink(uri: ParsedDeepLinkUri?): Boolean {
        if (uri == null ||
            !uri.isHierarchical ||
            uri.scheme != SCHEME ||
            uri.host != "journey" ||
            (!uri.path.isNullOrEmpty() && uri.path != "/") ||
            uri.userInfo != null ||
            uri.port != -1 ||
            uri.encodedFragment != null
        ) {
            return false
        }
        if (!uri.queryParameterNames.all { it == "origin" || it == "dest" }) {
            return false
        }
        val origin = uri.firstQueryParameter("origin")?.trim().orEmpty()
        val dest = uri.firstQueryParameter("dest")?.trim().orEmpty()
        return isValidIdentifier(origin) && isValidIdentifier(dest) && origin != dest
    }

    fun isValidStationDetailDeepLink(uri: ParsedDeepLinkUri?): Boolean {
        if (uri == null ||
            !uri.isHierarchical ||
            uri.scheme != SCHEME ||
            uri.host != "station" ||
            uri.path != "/detail" ||
            uri.userInfo != null ||
            uri.port != -1 ||
            uri.encodedFragment != null
        ) {
            return false
        }
        if (!uri.queryParameterNames.all { it == "stationId" || it == "lineId" }) {
            return false
        }
        val stationId = uri.firstQueryParameter("stationId")?.trim().orEmpty()
        if (!isValidIdentifier(stationId)) {
            return false
        }
        val lineId = uri.firstQueryParameter("lineId")?.trim().orEmpty()
        if (lineId.isNotEmpty() && !isValidIdentifier(lineId)) {
            return false
        }
        return true
    }

    fun isValidWidgetConfigureUri(uri: ParsedDeepLinkUri?, expectedWidgetId: Int): Boolean {
        if (uri == null) {
            return true
        }
        val uriWidgetId = uri.firstQueryParameter("widgetId")?.toIntOrNull()
        return uri.isHierarchical &&
            uri.scheme == SCHEME &&
            uri.host == "widget" &&
            uri.path == "/configure" &&
            uriWidgetId == expectedWidgetId
    }

    fun encodeQueryComponent(value: String): String =
        URLEncoder.encode(value, StandardCharsets.UTF_8.name()).replace("+", "%20")
}
