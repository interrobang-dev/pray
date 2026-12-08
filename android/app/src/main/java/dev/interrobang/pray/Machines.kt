package dev.interrobang.pray

import org.json.JSONArray
import org.json.JSONObject

/** Pray 가 도는 PC 하나. name = Tailscale 기기 이름, url = 끝 슬래시 없는 `http://이름:4710`, hostName = 그 PC 의 OS 이름(랜딩 카드에 작게. 주소를 손으로 넣은 PC 는 목록을 받기 전까지 null) */
data class Machine(val name: String, val url: String, val hostName: String? = null)

/**
 * `GET /api/machines` 의 기기 하나 중 앱이 쓰는 칸. appVersion = 그 PC 의 Pray 버전 (모름·Pray 없음은 null).
 * appVersion 은 저장 목록([Machine])에 넣지 않는다 — 랜딩이 이번 확인에서 받은 응답으로만 보인다 (→ [AppVersions])
 */
data class ListedMachine(
    val name: String,
    val url: String?,
    val isSelf: Boolean,
    val hasPray: Boolean,
    val hostName: String? = null,
    val appVersion: AppVersion? = null,
)

/** 그 PC 의 Pray 버전 (`/api/machines` 의 appVersion, 서버 `host/src/appVersion.ts` 와 같은 꼴). updateVersion = 받아 두고 아직 적용하지 않은 새 버전 */
data class AppVersion(val version: String, val isRepo: Boolean, val updateVersion: String?)

/** 버전 검사·비교 (순수). 웹·서버가 같이 쓰는 `host/src/appVersion.ts` 를 옮긴 것이라 그쪽을 고치면 같이 고친다 */
object AppVersions {
    /** "0.5.7", "1.2.3-beta.1" 꼴. 다른 PC 가 준 값이라 길이·글자를 막는다 */
    private val VERSION = Regex("""^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$""")

    fun isVersion(value: Any?): Boolean = value is String && VERSION.matches(value)

    /** 숫자 칸을 앞에서부터 (없는 칸은 0). 숫자가 같으면 `-` 뒤가 붙은 쪽이 낮다 (1.0.0-beta < 1.0.0). a 가 낮으면 음수 */
    fun compare(a: String, b: String): Int {
        val (aCore, aPre) = split(a)
        val (bCore, bPre) = split(b)
        for (i in 0 until maxOf(aCore.size, bCore.size)) {
            val diff = aCore.getOrElse(i) { 0 }.compareTo(bCore.getOrElse(i) { 0 })
            if (diff != 0) return diff
        }
        if (aPre == bPre) return 0
        if (aPre == null) return 1
        if (bPre == null) return -1
        return comparePre(aPre, bPre)
    }

    private fun split(version: String): Pair<List<Int>, String?> {
        val dash = version.indexOf('-')
        val core = if (dash == -1) version else version.substring(0, dash)
        return core.split('.').map { it.toIntOrNull() ?: 0 } to (if (dash == -1) null else version.substring(dash + 1))
    }

    private val CHUNK = Regex("""\d+|\D+""")

    /** `-` 뒤 비교: 숫자 묶음은 수로, 나머지는 대소문자 무시 (웹 `localeCompare(…, { numeric: true })` 를 이 꼴의 글자 안에서 흉내 낸다) */
    private fun comparePre(a: String, b: String): Int {
        val aChunks = CHUNK.findAll(a).map { it.value }.toList()
        val bChunks = CHUNK.findAll(b).map { it.value }.toList()
        for (i in 0 until minOf(aChunks.size, bChunks.size)) {
            val x = aChunks[i]
            val y = bChunks[i]
            val diff = if (x[0].isDigit() && y[0].isDigit()) {
                x.trimStart('0').length.compareTo(y.trimStart('0').length).takeIf { it != 0 } ?: x.trimStart('0').compareTo(y.trimStart('0'))
            } else {
                x.compareTo(y, ignoreCase = true)
            }
            if (diff != 0) return diff
        }
        return aChunks.size.compareTo(bChunks.size).takeIf { it != 0 } ?: -a.compareTo(b)
    }

    /** 응답 속 appVersion. 꼴이 틀리면 null (모름). updateVersion 은 저장소 실행이 아니고 version 보다 높을 때만 남긴다 */
    fun parse(value: Any?): AppVersion? {
        if (value !is JSONObject) return null
        val version = value.opt("version")
        val isRepo = value.opt("isRepo")
        if (!isVersion(version) || isRepo !is Boolean) return null
        version as String
        val updateVersion = value.opt("updateVersion")
        val update = if (!isRepo && isVersion(updateVersion) && compare(updateVersion as String, version) > 0) updateVersion else null
        return AppVersion(version, isRepo, update)
    }

    /** Pray 가 있는 PC 들 중 가장 높은 지금 버전 (받아 둔 업데이트는 넣지 않는다). 아는 버전이 없으면 null */
    fun highest(machines: List<ListedMachine>): String? {
        var highest: String? = null
        for (machine in machines) {
            val version = if (machine.hasPray) machine.appVersion?.version else null
            if (version != null && (highest == null || compare(version, highest) > 0)) highest = version
        }
        return highest
    }
}

/** 링크를 어디서 열지 */
enum class LinkTarget { IN_APP, EXTERNAL }

const val PRAY_PORT = 4710

/** PC 목록·주소·링크 판정 (순수. Android API 를 쓰지 않아 JUnit 으로 본다) */
object Machines {
    private val ADDRESS = Regex("""^(https?)://([^/:?#\s]+)(?::(\d{1,5}))?(?:[/?#].*)?$""", RegexOption.IGNORE_CASE)

    /** 주소의 scheme·host(소문자)·port. http(s) 가 아니거나 꼴이 틀리면 null. java.net.URI 는 `2-office` 처럼 숫자로 시작하는 한 칸 이름의 host 를 null 로 줘서 쓰지 않는다 */
    private fun parts(url: String): Triple<String, String, Int>? {
        val match = ADDRESS.matchEntire(url.trim()) ?: return null
        val scheme = match.groupValues[1].lowercase()
        val host = match.groupValues[2].lowercase()
        val port = match.groupValues[3].takeIf { it.isNotEmpty() }?.toIntOrNull()
            ?: if (scheme == "https") 443 else 80
        return Triple(scheme, host, port)
    }

    /** 사람이 넣은 주소 → `http://host:port`. scheme 이 없으면 http, port 가 없으면 4710. 비었거나 꼴이 틀리면 null */
    fun normalizeAddress(input: String): String? {
        var text = input.trim()
        if (text.isEmpty()) return null
        if (!text.contains("://")) text = "http://$text"
        val match = ADDRESS.matchEntire(text) ?: return null
        val scheme = match.groupValues[1].lowercase()
        val host = match.groupValues[2].lowercase()
        val port = match.groupValues[3].takeIf { it.isNotEmpty() }?.toIntOrNull() ?: PRAY_PORT
        if (port !in 1..65535) return null
        return "$scheme://$host:$port"
    }

    /** 주소의 PC 이름: host 의 첫 칸 (IP 면 IP 그대로). 꼴이 틀리면 url 그대로 */
    fun nameOf(url: String): String {
        val host = parts(url)?.second ?: return url
        return if (isIpv4(host)) host else host.substringBefore('.')
    }

    private fun isIpv4(host: String): Boolean = host.split('.').let { it.size == 4 && it.all { part -> part.toIntOrNull() in 0..255 } }

    /** `/api/machines` 응답 해석. JSON 이 아니거나 machines 배열이 없으면 null */
    fun parsePayload(json: String): List<ListedMachine>? {
        val root = try {
            JSONObject(json)
        } catch (error: Exception) {
            return null
        }
        val array = root.optJSONArray("machines") ?: return null
        return (0 until array.length()).mapNotNull { index ->
            val item = array.optJSONObject(index) ?: return@mapNotNull null
            val name = item.optString("name", "")
            if (name.isEmpty()) return@mapNotNull null
            val url = if (item.isNull("url")) null else item.optString("url", "").trimEnd('/').ifEmpty { null }
            val hostName = if (item.isNull("hostName")) null else item.optString("hostName", "").ifEmpty { null }
            val hasPray = item.optBoolean("hasPray", false)
            // 옛 서버는 appVersion 칸이 없다. 꼴이 틀려도 그 PC 를 빼지 않고 버전만 모름으로. Pray 가 없는 PC 는 버전도 없다
            val appVersion = if (hasPray) AppVersions.parse(item.opt("appVersion")) else null
            ListedMachine(name, url, item.optBoolean("isSelf", false), hasPray, hostName, appVersion)
        }
    }

    /**
     * 받은 목록으로 저장할 PC 목록을 만든다. 주소가 있고 지금 Pray 가 있거나, 전에 알던(previous 에 같은 이름) PC 를 남긴다 —
     * Pray 확인은 1.5초 제한이라 한 번 못 찾았다고 빼면 알림·앱 안 열기가 들쭉날쭉해서다. 이름순.
     * 받은 목록이 비었으면(Tailscale 이 꺼짐 등) 알 수 없으니 previous 그대로
     */
    fun merge(previous: List<Machine>, listed: List<ListedMachine>): List<Machine> {
        if (listed.isEmpty()) return previous
        val known = previous.map { it.name }.toSet()
        return listed
            .filter { it.url != null && (it.hasPray || it.name in known) }
            .map { Machine(it.name, it.url!!, it.hostName) }
            .distinctBy { it.name }
            .sortedBy { it.name }
    }

    /** 이 url 이 저장한 PC 중 어느 것인지. port 가 같고 host 가 같거나, 한쪽이 다른 쪽의 첫 칸(MagicDNS 짧은 이름 `2-office` ↔ `2-office.xxx.ts.net`) */
    fun machineFor(url: String, machines: List<Machine>): Machine? {
        val (_, host, port) = parts(url) ?: return null
        return machines.firstOrNull { machine ->
            val (_, machineHost, machinePort) = parts(machine.url) ?: return@firstOrNull false
            port == machinePort && (host == machineHost || isShortNameOf(host, machineHost) || isShortNameOf(machineHost, host))
        }
    }

    private fun isShortNameOf(short: String, full: String): Boolean = !isIpv4(full) && !short.contains('.') && full.startsWith("$short.")

    /** WebView 가 이동하려는 링크: 저장한 PC 는 앱 안, 그 밖 http(s)·mailto 등은 폰 브라우저·다른 앱. blob·data·about·javascript 는 페이지 안 것이라 앱 안 */
    fun linkTarget(url: String, machines: List<Machine>): LinkTarget {
        val scheme = url.substringBefore(':', "").lowercase()
        return when (scheme) {
            "blob", "data", "about", "javascript" -> LinkTarget.IN_APP
            "http", "https" -> if (machineFor(url, machines) != null) LinkTarget.IN_APP else LinkTarget.EXTERNAL
            else -> LinkTarget.EXTERNAL
        }
    }

    fun toJson(machines: List<Machine>): String =
        JSONArray(machines.map { JSONObject().put("name", it.name).put("url", it.url).put("hostName", it.hostName) }).toString()

    fun fromJson(json: String?): List<Machine> {
        if (json.isNullOrEmpty()) return emptyList()
        val array = try {
            JSONArray(json)
        } catch (error: Exception) {
            return emptyList()
        }
        return (0 until array.length()).mapNotNull { index ->
            val item = array.optJSONObject(index) ?: return@mapNotNull null
            val name = item.optString("name", "")
            val url = item.optString("url", "")
            val hostName = if (item.isNull("hostName")) null else item.optString("hostName", "").ifEmpty { null }
            if (name.isEmpty() || url.isEmpty()) null else Machine(name, url, hostName)
        }
    }
}
