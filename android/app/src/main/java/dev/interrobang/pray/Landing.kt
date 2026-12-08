package dev.interrobang.pray

import org.json.JSONObject

/** 랜딩 카드의 Pray 응답 확인 (`GET <pc>/api/auth/me`) */
enum class ProbeState { CHECKING, ANSWERS, NO_ANSWER }

/** 랜딩 맨 위 Tailscale 줄 */
enum class TailscaleBanner(val title: String, val detail: String?, val hasButton: Boolean) {
    OFF("Tailscale is off", "Turn it on to reach your PCs", true),
    CONNECTED("Tailscale connected", null, false),
    /** VPN 은 켜졌는데 확인한 PC 가 하나도 답하지 않음. 다른 VPN 은 TRANSPORT_VPN 으로 구분할 수 없어서 PC 응답과 같이 본다 */
    NO_PC_ANSWERS("Connected, but no PC answers", "Check that Tailscale is on (not another VPN) and Pray is running", true),
}

/** 카드 버전 줄의 눈에 띄는 표시 (웹 PC 메뉴 `versionNote` 의 flag 와 같은 종류·글자) */
enum class VersionFlagKind { UPDATE, OLDER, UNKNOWN }

data class VersionFlag(val kind: VersionFlagKind, val label: String)

/** 카드 버전 줄: text = 회색 "0.5.7"·"0.5.7 · repo" (모르면 null), flag = 눈에 띄는 표시 하나 (없으면 null) */
data class VersionNote(val text: String?, val flag: VersionFlag?)

/** 앱 화면 */
enum class Screen { LANDING, SETUP, WEB }

/** 뒤로 가기 */
enum class BackAction { WEB_BACK, TO_LANDING, CLOSE, NONE }

/** 랜딩 화면의 판정·글자 (순수) */
object Landing {
    const val TAILSCALE_PACKAGE = "com.tailscale.ipn"

    /** `/api/auth/me` 응답이 Pray 인지: JSON 의 app 이 'pray' (서버 tailscale.ts 의 probePray 와 같은 기준) */
    fun isPrayAnswer(body: String): Boolean = try {
        JSONObject(body).optString("app") == "pray"
    } catch (error: Exception) {
        false
    }

    /** VPN 이 꺼졌으면 OFF. 켜졌고 확인할 PC 가 있는데 모두 확인이 끝나 하나도 답하지 않으면 NO_PC_ANSWERS. 그 밖(확인 중 포함)은 CONNECTED */
    fun banner(isVpnOn: Boolean, probes: Collection<ProbeState>): TailscaleBanner = when {
        !isVpnOn -> TailscaleBanner.OFF
        probes.isNotEmpty() && probes.all { it == ProbeState.NO_ANSWER } -> TailscaleBanner.NO_PC_ANSWERS
        else -> TailscaleBanner.CONNECTED
    }

    /** Tailscale 앱이 있으면 열고, 없으면 Play 스토어 */
    fun tailscaleButtonLabel(isInstalled: Boolean): String = if (isInstalled) "Open Tailscale" else "Get Tailscale"

    /** 카드 순서: Tailscale 이름순, 대소문자 무시 (웹 PC 메뉴 `compareNames` 와 같다) */
    fun sorted(machines: List<Machine>): List<Machine> = machines.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })

    /** 이름 밑 작은 줄: OS 이름(이름과 다를 때), 없으면 주소의 host:port */
    fun subtitle(machine: Machine): String {
        val hostName = machine.hostName?.trim()
        if (!hostName.isNullOrEmpty() && !hostName.equals(machine.name, ignoreCase = true)) return hostName
        return machine.url.substringAfter("://")
    }

    fun dot(probe: ProbeState): String = if (probe == ProbeState.ANSWERS) "●" else "○"

    fun probeLabel(probe: ProbeState): String = when (probe) {
        ProbeState.CHECKING -> "Checking…"
        ProbeState.ANSWERS -> "Pray answers"
        ProbeState.NO_ANSWER -> "No answer"
    }

    /** 알림 스트림 상태 (NotifyService 가 AppState.streamStates 에 둔 것). 서비스가 안 떠 있으면 null */
    fun streamLabel(state: StreamState?): String = when (state) {
        StreamState.CONNECTED -> "Notifications connected"
        StreamState.OUTDATED -> "Notifications: update Pray"
        StreamState.UNAUTHORIZED -> "Notifications: sign in"
        StreamState.DISCONNECTED, null -> "Notifications not connected"
    }

    /** 카드 둘째 줄: "Pray answers · Notifications connected" */
    fun statusLine(probe: ProbeState, stream: StreamState?): String = "${probeLabel(probe)} · ${streamLabel(stream)}"

    /**
     * 카드 버전 줄 (웹 `web/src/machines.ts` 의 `versionNote` 와 같은 규칙). listed = 이번 확인에서 받은 `/api/machines` 의 그 PC 줄,
     * highest = 그 응답의 [AppVersions.highest]. 그 PC 가 응답에 없거나(응답을 아직 못 받음 포함) Pray 가 없다고 왔으면 null — 줄을 숨긴다.
     * flag 는 받아 둔 업데이트 → 가장 높은 지금 버전보다 낮음 → Pray 는 있는데 버전 모름 순으로 하나
     */
    fun versionNote(listed: ListedMachine?, highest: String?): VersionNote? {
        if (listed == null || !listed.hasPray) return null
        val info = listed.appVersion ?: return VersionNote(null, VersionFlag(VersionFlagKind.UNKNOWN, "Unknown version"))
        val text = if (info.isRepo) "${info.version} · repo" else info.version
        if (info.updateVersion != null) return VersionNote(text, VersionFlag(VersionFlagKind.UPDATE, "Update ready ${info.updateVersion}"))
        if (highest != null && AppVersions.compare(info.version, highest) < 0) return VersionNote(text, VersionFlag(VersionFlagKind.OLDER, "Older version"))
        return VersionNote(text, null)
    }

    /** 뒤로: 랜딩이면 앱 닫기, 주소 입력·못 붙음 화면이면 랜딩, 웹은 기록이 있으면 뒤로 없으면 랜딩 */
    fun back(screen: Screen, isErrorShown: Boolean, canGoBack: Boolean): BackAction = when (screen) {
        Screen.LANDING -> BackAction.CLOSE
        Screen.SETUP -> BackAction.TO_LANDING
        Screen.WEB -> if (!isErrorShown && canGoBack) BackAction.WEB_BACK else BackAction.TO_LANDING
    }

    /** 뒤로 길게 누르기: 어느 화면이든 바로 랜딩. 랜딩에서는 아무것도 하지 않는다 (앱을 닫지 않는다) */
    fun longBack(screen: Screen): BackAction = if (screen == Screen.LANDING) BackAction.NONE else BackAction.TO_LANDING
}
