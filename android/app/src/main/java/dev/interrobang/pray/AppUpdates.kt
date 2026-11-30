package dev.interrobang.pray

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * 앱 업데이트: GitHub 릴리스(고정 태그 `android`)의 latest.json 확인 → 알림 한 번·랜딩 줄 → [update] 로 받아 시스템 설치 창.
 * 상태는 메모리에만 있고 메인 스레드에서만 바꾼다. 판정·글자는 [AppUpdate] (→ .claude/rules/android.md "앱 업데이트")
 */
object AppUpdates {
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 30_000
    private const val MAX_REDIRECTS = 5

    private val handler = Handler(Looper.getMainLooper())

    /** 지금 앱보다 새 버전. 없으면 null */
    var available: AppRelease? = null
        private set
    var status: UpdateStatus = UpdateStatus.Idle
        private set

    /** 랜딩이 보이는 동안만 건다. null 이면 다 받아도 설치 창을 띄우지 않는다 (웹을 보는 동안 끼어들지 않게) */
    var onChanged: (() -> Unit)? = null

    private var lastSuccessAt: Long? = null
    private var isChecking = false

    /** 화면에 그대로 보일 짧은 이유 */
    private class UpdateError(message: String) : IOException(message)

    // ── 확인 ──

    /** 앱이 앞에 올 때·NotifyService 10분 주기. 1시간 안에 확인했으면 건너뛰고, 실패는 조용히 넘긴다 */
    fun check(context: Context) {
        if (isChecking || !AppUpdate.shouldCheck(lastSuccessAt, SystemClock.elapsedRealtime())) return
        isChecking = true
        val appContext = context.applicationContext
        Thread {
            val release = fetchLatest()
            handler.post {
                isChecking = false
                if (release != null) onLatest(appContext, release)
            }
        }.apply { isDaemon = true }.start()
    }

    private fun fetchLatest(): AppRelease? = try {
        val bytes = ByteArrayOutputStream()
        fetch(AppUpdate.LATEST_URL, AppUpdate.MAX_JSON_BYTES, bytes) {}
        AppUpdate.parse(bytes.toString("UTF-8"))
    } catch (error: IOException) {
        null
    } catch (error: RuntimeException) {
        null
    }

    private fun onLatest(context: Context, release: AppRelease) {
        lastSuccessAt = SystemClock.elapsedRealtime()
        val isDownloading = status is UpdateStatus.Downloading
        if (AppUpdate.isNewer(release, currentVersionCode(context))) {
            if (release != available && !isDownloading) status = UpdateStatus.Idle
            available = release
            notifyOnce(context, release)
        } else {
            available = null
            NotificationManagerCompat.from(context).cancel(NoticeText.UPDATE_NOTIFICATION_ID)
            // 설치가 끝났거나 새 버전이 없다: 받은 APK 를 지운다
            if (!isDownloading) folder(context).listFiles()?.forEach { it.delete() }
        }
        onChanged?.invoke()
    }

    private fun currentVersionCode(context: Context): Long =
        context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode

    private fun notifyOnce(context: Context, release: AppRelease) {
        val store = MachineStore(context)
        val manager = NotificationManagerCompat.from(context)
        // 알림이 꺼져 있으면 띄운 것으로 치지 않는다 (나중에 켜면 그때 한 번)
        if (!AppUpdate.shouldNotify(release, store.notifiedUpdateCode) || !manager.areNotificationsEnabled()) return
        // PC 가 없으면 서비스가 안 떠 채널이 아직 없을 수 있다
        NotifyService.createChannels(context)
        val open = PendingIntent.getActivity(
            context,
            NoticeText.UPDATE_NOTIFICATION_ID,
            MainActivity.landingIntent(context),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val notification = NotificationCompat.Builder(context, NoticeChannel.UPDATE.id)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(ContextCompat.getColor(context, R.color.logo_accent))
            .setContentTitle(AppUpdate.title(release))
            .setContentText("Tap to update")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try {
            manager.notify(NoticeText.UPDATE_NOTIFICATION_ID, notification)
            store.notifiedUpdateCode = release.versionCode
        } catch (error: SecurityException) {
            // 알림 권한 없음
        }
    }

    // ── 받기·설치 ──

    /** [Update]: 받아서(이미 받은 것이 맞으면 그대로) 설치 창. "설치 허용" 이 없으면 그 설정 화면으로 보내고, 돌아와 다시 누르면 이어진다 */
    fun update(activity: Activity) {
        val release = available ?: return
        if (status is UpdateStatus.Downloading) return
        setStatus(UpdateStatus.Downloading(null))
        val context = activity.applicationContext
        Thread {
            val error = prepare(context, release)
            handler.post {
                when {
                    error != null -> setStatus(UpdateStatus.Failed(error))
                    onChanged == null || activity.isDestroyed -> setStatus(UpdateStatus.Ready)
                    else -> install(activity, release)
                }
            }
        }.apply { isDaemon = true }.start()
    }

    private fun setStatus(next: UpdateStatus) {
        status = next
        onChanged?.invoke()
    }

    /** 받는 폴더 (FileProvider `update`. 공유·카메라와 따로) */
    private fun folder(context: Context): File = File(context.cacheDir, "update")

    /** 받아서 확인까지. 실패하면 짧은 이유, 되면 null. 백그라운드 스레드에서 */
    private fun prepare(context: Context, release: AppRelease): String? {
        val folder = folder(context).apply { mkdirs() }
        val file = File(folder, release.file)
        // 받다 만 것이 APK 이름으로 남지 않게 다 받고 이름을 바꾼다
        val partial = File(folder, "download.part")
        return try {
            if (isExpected(context, file, release)) return null
            folder.listFiles()?.forEach { it.delete() }
            var lastPercent: Int? = null
            partial.outputStream().use { output ->
                fetch(AppUpdate.apkUrl(release), AppUpdate.MAX_APK_BYTES, output) { percent ->
                    if (percent != lastPercent) {
                        lastPercent = percent
                        handler.post { setStatus(UpdateStatus.Downloading(percent)) }
                    }
                }
            }
            if (!partial.renameTo(file)) throw UpdateError("can't save the file")
            if (!isExpected(context, file, release)) {
                file.delete()
                throw UpdateError("wrong file")
            }
            null
        } catch (error: UpdateError) {
            partial.delete()
            error.message
        } catch (error: IOException) {
            partial.delete()
            "can't download"
        } catch (error: RuntimeException) {
            partial.delete()
            "can't download"
        }
    }

    private fun isExpected(context: Context, file: File, release: AppRelease): Boolean {
        if (!file.isFile) return false
        val info = context.packageManager.getPackageArchiveInfo(file.path, 0)
        return AppUpdate.isExpectedApk(info?.packageName, info?.longVersionCode, context.packageName, release)
    }

    /** 시스템 설치 창 (FileProvider + ACTION_VIEW). 결과는 받지 않는다 — 취소하면 다시 누르면 된다 */
    private fun install(activity: Activity, release: AppRelease) {
        try {
            if (!activity.packageManager.canRequestPackageInstalls()) {
                // 먼저 바꾼다: 설정에서 켜면 안드로이드가 이 앱 프로세스를 끝낼 수 있다 (받은 파일은 남아 다시 누르면 바로 설치 창)
                setStatus(UpdateStatus.NeedsPermission)
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
                return
            }
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", File(folder(activity), release.file))
            activity.startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
            )
            setStatus(UpdateStatus.Idle)
        } catch (error: ActivityNotFoundException) {
            setStatus(UpdateStatus.Failed("can't open the installer"))
        }
    }

    // ── HTTP ──

    /** GitHub 에서 받는다. PrayHttp 를 쓰지 않는다 (WebView 쿠키를 붙이지 않게). redirect 는 https 만 직접 따라간다. 크기를 넘으면 끊는다 */
    private fun fetch(url: String, maxBytes: Long, output: OutputStream, onPercent: (Int?) -> Unit) {
        var current = url
        for (hop in 0..MAX_REDIRECTS) {
            val connection = URL(current).openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = CONNECT_TIMEOUT_MS
                connection.readTimeout = READ_TIMEOUT_MS
                connection.useCaches = false
                connection.instanceFollowRedirects = false
                // gzip 으로 오면 크기를 몰라 진행률이 안 나온다
                connection.setRequestProperty("Accept-Encoding", "identity")
                val code = connection.responseCode
                if (code in 300..399) {
                    current = AppUpdate.redirectTarget(current, connection.getHeaderField("Location")) ?: throw UpdateError("bad redirect")
                    continue
                }
                if (code != HttpURLConnection.HTTP_OK) throw UpdateError("HTTP $code")
                val length = connection.contentLengthLong
                if (length > maxBytes) throw UpdateError("file too large")
                connection.inputStream.use { input ->
                    val buffer = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        total += read
                        if (total > maxBytes) throw UpdateError("file too large")
                        output.write(buffer, 0, read)
                        onPercent(AppUpdate.percent(total, length))
                    }
                }
                return
            } finally {
                connection.disconnect()
            }
        }
        throw UpdateError("bad redirect")
    }
}
