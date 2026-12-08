package dev.interrobang.pray

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 사례는 web/src/machines.test.ts "appVersion" 과 server/src/appVersion.test.ts 에서 옮겼다 (같은 결과여야 한다) */
class AppVersionTest {
    private fun v(version: String, updateVersion: String? = null, isRepo: Boolean = false) = AppVersion(version, isRepo, updateVersion)

    private fun listed(name: String = "home", hasPray: Boolean = true, appVersion: AppVersion? = null) =
        ListedMachine(name, "http://$name.tail.ts.net:4710", false, hasPray, "$name.tail.ts.net", appVersion)

    private fun json(text: String) = JSONObject(text)

    @Test
    fun compareNumericallyWithPreReleasesFirst() {
        assertTrue(AppVersions.compare("0.5.10", "0.5.9") > 0)
        assertEquals(0, AppVersions.compare("0.5", "0.5.0"))
        assertTrue(AppVersions.compare("1.0.0-beta", "1.0.0") < 0)
        assertTrue(AppVersions.compare("1.0.0-beta.2", "1.0.0-beta.10") < 0)
        assertTrue(AppVersions.compare("1.0.0-alpha", "1.0.0-beta") < 0)
        assertEquals(0, AppVersions.compare("0.5.7", "0.5.7"))
    }

    @Test
    fun parseAcceptsOnlyTheExpectedShape() {
        assertEquals(v("0.5.7", "0.5.8"), AppVersions.parse(json("""{"version":"0.5.7","isRepo":false,"updateVersion":"0.5.8"}""")))
        assertNull(AppVersions.parse(json("""{"version":"0.5.7","isRepo":true,"updateVersion":"0.5.8"}"""))?.updateVersion)
        assertNull(AppVersions.parse(json("""{"version":"0.5.7","isRepo":false,"updateVersion":"0.5.6"}"""))?.updateVersion)
        assertEquals(v("0.5.7"), AppVersions.parse(json("""{"version":"0.5.7","isRepo":false}""")))
        assertNull(AppVersions.parse(json("""{"version":"${"x".repeat(40)}","isRepo":false}""")))
        assertNull(AppVersions.parse(json("""{"version":"0.5.7"}""")))
        assertNull(AppVersions.parse(json("""{"version":7,"isRepo":false}""")))
        assertNull(AppVersions.parse(json("""{"version":"0.5.7","isRepo":"false"}""")))
        assertNull(AppVersions.parse(JSONObject.NULL))
        assertNull(AppVersions.parse(null))
        assertNull(AppVersions.parse("0.5.7"))
    }

    @Test
    fun payloadReadsAppVersionAndTreatsOldOrBadAsUnknown() {
        fun first(machine: String) = Machines.parsePayload("""{"tailscale":"ready","machines":[$machine]}""")!!.single()
        val base = """"name":"home","hostName":"HOME","url":"http://home:4710","isSelf":false,"isOnline":true"""
        // 옛 서버(칸 없음)·꼴이 틀림은 모름이고 그 PC 는 남는다
        assertNull(first("""{$base,"hasPray":true}""").appVersion)
        assertNull(first("""{$base,"hasPray":true,"appVersion":{"version":7}}""").appVersion)
        assertNull(first("""{$base,"hasPray":true,"appVersion":null}""").appVersion)
        assertEquals(v("0.5.7", "0.5.8"), first("""{$base,"hasPray":true,"appVersion":{"version":"0.5.7","isRepo":false,"updateVersion":"0.5.8"}}""").appVersion)
        // Pray 가 없는 PC 는 버전도 없다
        assertNull(first("""{$base,"hasPray":false,"appVersion":{"version":"0.5.7","isRepo":false,"updateVersion":null}}""").appVersion)
    }

    @Test
    fun highestRunningVersionAmongPcsWithPray() {
        val list = listOf(
            listed(appVersion = v("0.5.7", "0.6.0")),
            listed("b", appVersion = v("0.5.10")),
            listed("c", hasPray = false, appVersion = v("9.0.0")),
            listed("d"),
        )
        assertEquals("0.5.10", AppVersions.highest(list))
        assertNull(AppVersions.highest(listOf(listed())))
    }

    @Test
    fun versionNoteFlagsUpdateReadyOlderAndUnknown() {
        assertEquals(VersionNote("0.5.7", null), Landing.versionNote(listed(appVersion = v("0.5.7")), "0.5.7"))
        assertEquals(VersionNote("0.5.7 · repo", null), Landing.versionNote(listed(appVersion = v("0.5.7", null, true)), "0.5.7"))
        assertEquals(
            VersionNote("0.5.6", VersionFlag(VersionFlagKind.UPDATE, "Update ready 0.5.7")),
            Landing.versionNote(listed(appVersion = v("0.5.6", "0.5.7")), "0.5.7"),
        )
        assertEquals(VersionNote("0.5.6", VersionFlag(VersionFlagKind.OLDER, "Older version")), Landing.versionNote(listed(appVersion = v("0.5.6")), "0.5.7"))
        assertEquals(VersionNote(null, VersionFlag(VersionFlagKind.UNKNOWN, "Unknown version")), Landing.versionNote(listed(), "0.5.7"))
        assertNull(Landing.versionNote(listed(hasPray = false), "0.5.7"))
        // 앱만의 경우: 이번 확인에서 받은 목록에 그 PC 가 없음(목록을 못 받음 포함)은 모름이 아니라 줄 없음
        assertNull(Landing.versionNote(null, "0.5.7"))
        assertEquals(VersionNote("0.5.7", null), Landing.versionNote(listed(appVersion = v("0.5.7")), null))
    }
}
