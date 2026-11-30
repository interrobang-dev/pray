package dev.interrobang.pray

import org.json.JSONObject
import java.net.MalformedURLException
import java.net.URL

/** 올라간 앱 하나 (`latest.json`) */
data class AppRelease(val versionCode: Long, val versionName: String, val file: String)

/** 랜딩 Update 줄의 상태 */
sealed class UpdateStatus {
    object Idle : UpdateStatus()

    /** percent 는 크기를 모르면 null */
    data class Downloading(val percent: Int?) : UpdateStatus()

    /** 받는 사이 랜딩을 떠났다. 다시 누르면 설치 창 */
    object Ready : UpdateStatus()

    /** "설치 허용" 설정 화면으로 보냈다. 돌아와 다시 누르면 설치 창 */
    object NeedsPermission : UpdateStatus()
    data class Failed(val reason: String) : UpdateStatus()
}

/** 앱 업데이트 판정·글자 (순수. JUnit 으로 본다). 받기·알림·설치는 AppUpdates.kt */
object AppUpdate {
    /** 고정 태그 `android` 릴리스의 자산 앞부분. 파일 이름은 늘 여기에 붙인다 (API 가 아니라 횟수 제한이 없다) */
    private const val BASE_URL = "https://github.com/interrobang-dev/pray/releases/download/android/"
    const val LATEST_URL = BASE_URL + "latest.json"
    const val MAX_JSON_BYTES = 64L * 1024
    const val MAX_APK_BYTES = 50L * 1024 * 1024

    private const val CHECK_INTERVAL_MS = 60 * 60_000L

    // 올리는 쪽(scripts/release-android.mts)도 같은 꼴인지 보고 올린다
    private val FILE_NAME = Regex("""Pray-[0-9A-Za-z.]+\.apk""")
    private val VERSION_NAME = Regex("""[0-9A-Za-z.]{1,32}""")

    /** 깨졌거나 모르는 꼴이면 null */
    fun parse(text: String): AppRelease? {
        val json = try {
            JSONObject(text)
        } catch (error: Exception) {
            return null
        }
        val versionCode = when (val value = json.opt("versionCode")) {
            is Int -> value.toLong()
            is Long -> value
            else -> return null
        }
        val versionName = json.opt("versionName") as? String ?: return null
        val file = json.opt("file") as? String ?: return null
        if (versionCode <= 0 || !VERSION_NAME.matches(versionName) || !isFileName(file)) return null
        return AppRelease(versionCode, versionName, file)
    }

    fun isFileName(file: String): Boolean = file.length <= 100 && FILE_NAME.matches(file)

    fun apkUrl(release: AppRelease): String = BASE_URL + release.file

    fun isNewer(release: AppRelease, currentVersionCode: Long): Boolean = release.versionCode > currentVersionCode

    /** 마지막으로 확인에 성공한 시각(없으면 null)에서 1시간이 지났는지. 실패는 세지 않아 다음 기회에 바로 다시 본다 */
    fun shouldCheck(lastSuccessAt: Long?, now: Long): Boolean = lastSuccessAt == null || now - lastSuccessAt >= CHECK_INTERVAL_MS

    /** 알림은 versionCode 마다 한 번 */
    fun shouldNotify(release: AppRelease, lastNotifiedCode: Long): Boolean = release.versionCode > lastNotifiedCode

    /** redirect 로 갈 주소. https 가 아니면 null (따라가지 않는다) */
    fun redirectTarget(currentUrl: String, location: String?): String? {
        if (location.isNullOrBlank()) return null
        val target = try {
            URL(URL(currentUrl), location)
        } catch (error: MalformedURLException) {
            return null
        }
        return if (target.protocol.equals("https", ignoreCase = true)) target.toString() else null
    }

    /** 받은 APK 가 이 앱의 그 버전인지 (서명은 안드로이드가 설치할 때 본다) */
    fun isExpectedApk(packageName: String?, versionCode: Long?, ownPackage: String, release: AppRelease): Boolean =
        packageName == ownPackage && versionCode == release.versionCode

    fun percent(received: Long, total: Long): Int? = if (total <= 0) null else (received * 100 / total).toInt().coerceIn(0, 100)

    fun title(release: AppRelease): String = "Pray ${release.versionName} is ready"

    /** 제목 밑 작은 줄. 없으면 null */
    fun detail(status: UpdateStatus): String? = when (status) {
        UpdateStatus.Idle -> null
        is UpdateStatus.Downloading -> if (status.percent == null) "Downloading…" else "Downloading… ${status.percent}%"
        UpdateStatus.Ready -> "Downloaded. Tap Update to install"
        UpdateStatus.NeedsPermission -> "Allow installs, then tap Update again"
        is UpdateStatus.Failed -> "Update failed · ${status.reason}"
    }
}
