package dev.interrobang.pray

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {
    private val release = AppRelease(8, "0.2.5", "Pray-0.2.5.apk")

    @Test
    fun parsesLatestJson() {
        assertEquals(release, AppUpdate.parse("""{"versionCode":8,"versionName":"0.2.5","file":"Pray-0.2.5.apk"}"""))
        // 모르는 칸은 넘긴다
        assertEquals(release, AppUpdate.parse("""{"versionCode":8,"versionName":"0.2.5","file":"Pray-0.2.5.apk","notes":["x"]}"""))
    }

    @Test
    fun brokenOrUnknownShapeIsNull() {
        listOf(
            "", "null", "[]", "Not Found", "<html></html>", "{",
            "{}",
            """{"versionCode":"8","versionName":"0.2.5","file":"Pray-0.2.5.apk"}""",
            """{"versionCode":8.5,"versionName":"0.2.5","file":"Pray-0.2.5.apk"}""",
            """{"versionCode":0,"versionName":"0.2.5","file":"Pray-0.2.5.apk"}""",
            """{"versionCode":-1,"versionName":"0.2.5","file":"Pray-0.2.5.apk"}""",
            """{"versionName":"0.2.5","file":"Pray-0.2.5.apk"}""",
            """{"versionCode":8,"file":"Pray-0.2.5.apk"}""",
            """{"versionCode":8,"versionName":5,"file":"Pray-0.2.5.apk"}""",
            """{"versionCode":8,"versionName":"0.2.5\nx","file":"Pray-0.2.5.apk"}""",
            """{"versionCode":8,"versionName":"0.2.5"}""",
            """{"versionCode":8,"versionName":"0.2.5","file":null}""",
            """{"versionCode":8,"versionName":"0.2.5","file":"../Pray-0.2.5.apk"}""",
        ).forEach { assertNull(it, AppUpdate.parse(it)) }
    }

    @Test
    fun fileName() {
        assertTrue(AppUpdate.isFileName("Pray-0.2.5.apk"))
        assertTrue(AppUpdate.isFileName("Pray-1.0beta2.apk"))
        listOf(
            "", "Pray-.apk", "Pray-0.2.5.ap", "Pray-0.2.5.exe", "pray-0.2.5.apk", "Pray-0.2.5.apk\n", "Pray-0.2.5.apk?x=1", "a/Pray-0.2.5.apk",
            "Pray-a/../b.apk", "Pray-a\\b.apk", "Pray-%2e.apk", "Pray-0 2.apk", "https://evil.example/Pray-0.2.5.apk",
            "Pray-" + "1".repeat(200) + ".apk",
        ).forEach { assertFalse(it, AppUpdate.isFileName(it)) }
    }

    @Test
    fun urlIsFixedPrefixPlusFile() {
        assertEquals("https://github.com/interrobang-dev/pray/releases/download/android/latest.json", AppUpdate.LATEST_URL)
        assertEquals("https://github.com/interrobang-dev/pray/releases/download/android/Pray-0.2.5.apk", AppUpdate.apkUrl(release))
    }

    @Test
    fun newerOnlyWhenCodeIsLarger() {
        assertTrue(AppUpdate.isNewer(release, 7))
        assertFalse(AppUpdate.isNewer(release, 8))
        assertFalse(AppUpdate.isNewer(release, 9))
    }

    @Test
    fun checksOncePerHourAfterSuccess() {
        val hour = 60 * 60_000L
        // 성공한 적이 없으면(실패만 했으면) 늘 확인
        assertTrue(AppUpdate.shouldCheck(null, 0))
        assertFalse(AppUpdate.shouldCheck(1_000, 1_000))
        assertFalse(AppUpdate.shouldCheck(1_000, 1_000 + hour - 1))
        assertTrue(AppUpdate.shouldCheck(1_000, 1_000 + hour))
    }

    @Test
    fun notifiesOncePerVersionCode() {
        assertTrue(AppUpdate.shouldNotify(release, 0))
        assertTrue(AppUpdate.shouldNotify(release, 7))
        assertFalse(AppUpdate.shouldNotify(release, 8))
        // 잠깐 옛 latest.json 이 와도 다시 울리지 않는다
        assertFalse(AppUpdate.shouldNotify(release, 9))
    }

    @Test
    fun followsHttpsRedirectsOnly() {
        val from = AppUpdate.LATEST_URL
        assertEquals("https://cdn.example/x?a=1", AppUpdate.redirectTarget(from, "https://cdn.example/x?a=1"))
        assertEquals("https://github.com/other", AppUpdate.redirectTarget(from, "/other"))
        listOf("http://github.com/x", "ftp://github.com/x", "file:///etc/hosts", "javascript:1", "", null).forEach {
            assertNull(it, AppUpdate.redirectTarget(from, it))
        }
    }

    @Test
    fun apkMustBeThisAppAndThatVersion() {
        val own = "dev.interrobang.pray"
        assertTrue(AppUpdate.isExpectedApk(own, 8, own, release))
        assertFalse(AppUpdate.isExpectedApk("dev.other", 8, own, release))
        assertFalse(AppUpdate.isExpectedApk(own, 7, own, release))
        // 받다 만 파일·APK 가 아님
        assertFalse(AppUpdate.isExpectedApk(null, null, own, release))
    }

    @Test
    fun texts() {
        assertEquals("Pray 0.2.5 is ready", AppUpdate.title(release))
        assertNull(AppUpdate.detail(UpdateStatus.Idle))
        assertEquals("Downloading…", AppUpdate.detail(UpdateStatus.Downloading(AppUpdate.percent(10, -1))))
        assertEquals("Downloading… 50%", AppUpdate.detail(UpdateStatus.Downloading(AppUpdate.percent(5, 10))))
        assertEquals("Allow installs, then tap Update again", AppUpdate.detail(UpdateStatus.NeedsPermission))
        assertEquals("Update failed · HTTP 404", AppUpdate.detail(UpdateStatus.Failed("HTTP 404")))
    }
}
