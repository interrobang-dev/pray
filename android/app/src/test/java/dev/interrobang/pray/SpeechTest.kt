package dev.interrobang.pray

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTest {
    private fun voice(language: String, network: Boolean = false, notInstalled: Boolean = false) = Speech.VoiceInfo(language, network, notInstalled)

    @Test
    fun picksInstalledOnDeviceKoreanVoiceOnly() {
        val voices = listOf(voice("en"), voice("ko", network = true), voice("ko", notInstalled = true), voice("ko"))
        assertEquals(3, Speech.pickVoice(voices))
    }

    @Test
    fun noOnDeviceKoreanVoiceIsNull() {
        assertNull(Speech.pickVoice(listOf(voice("ko", network = true), voice("en"))))
        assertNull(Speech.pickVoice(emptyList()))
    }

    private fun named(name: String, language: String = "ko", network: Boolean = false, notInstalled: Boolean = false) = Speech.VoiceInfo(language, network, notInstalled, name)

    @Test
    fun choosableNamesAreOnDeviceKoreanInOrder() {
        val voices = listOf(named("en-us-x-a", "en"), named("ko-kr-x-net", network = true), named("ko-kr-x-ism"), named("ko-kr-x-gone", notInstalled = true), named("ko-kr-x-kob"))
        assertEquals(listOf("ko-kr-x-ism", "ko-kr-x-kob"), Speech.choosableNames(voices))
    }

    @Test
    fun pickVoiceUsesChosenNameOnlyWhenChoosable() {
        val voices = listOf(named("ko-kr-x-net", network = true), named("ko-kr-x-ism"), named("ko-kr-x-kob"))
        assertEquals(2, Speech.pickVoice(voices, "ko-kr-x-kob"))
        // 없어진 음성·네트워크 음성·빈 글(Auto)은 처음 것
        assertEquals(1, Speech.pickVoice(voices, "ko-kr-x-gone"))
        assertEquals(1, Speech.pickVoice(voices, "ko-kr-x-net"))
        assertEquals(1, Speech.pickVoice(voices, ""))
        assertNull(Speech.pickVoice(listOf(named("ko-kr-x-net", network = true)), "ko-kr-x-net"))
    }

    @Test
    fun rateIsClampedAndNanIsNormal() {
        assertEquals(0.79f, Speech.rate(0.79), 0.0001f)
        assertEquals(Speech.MIN_RATE, Speech.rate(0.1), 0f)
        assertEquals(Speech.MAX_RATE, Speech.rate(9.0), 0f)
        assertEquals(1f, Speech.rate(Double.NaN), 0f)
    }

    @Test
    fun voicesJsonShape() {
        val json = JSONObject(Speech.voicesJson(true, listOf("ko-kr-x-ism")))
        assertTrue(json.getBoolean("ready"))
        assertEquals("ko-kr-x-ism", json.getJSONArray("voices").getString(0))
        assertEquals(0, JSONObject(Speech.voicesJson(false, emptyList())).getJSONArray("voices").length())
    }

    @Test
    fun chunksSplitAtSentencesWithinMax() {
        assertEquals(listOf("하나입니다. 둘입니다. 셋"), Speech.chunks("하나입니다. 둘입니다.\n셋", 100))
        assertEquals(listOf("하나입니다. 둘입니다.", "셋입니다."), Speech.chunks("하나입니다. 둘입니다. 셋입니다.", 12))
    }

    @Test
    fun longSentenceIsCutAtSpacesOrMax() {
        val long = List(50) { "가나다" }.joinToString(" ")
        val parts = Speech.chunks(long, 40)
        assertTrue(parts.all { it.length <= 40 })
        assertEquals(long, parts.joinToString(" "))
        assertEquals(listOf("a".repeat(10), "a".repeat(10), "a".repeat(5)), Speech.chunks("a".repeat(25), 10))
        assertEquals(emptyList<String>(), Speech.chunks("  \n "))
    }

    @Test
    fun eventScriptsUseOwnEventNames() {
        val done = Speech.eventScript("done", "s1")
        assertTrue(done.startsWith("window.dispatchEvent(new CustomEvent('pray-tts',{detail:"))
        val detail = JSONObject(done.substringAfter("detail:").removeSuffix("}))"))
        assertEquals("done", detail.getString("type"))
        assertEquals("s1", detail.getString("id"))
        val error = JSONObject(Speech.eventScript("error", "s2", "No on-device Korean voice").substringAfter("detail:").removeSuffix("}))"))
        assertEquals("No on-device Korean voice", error.getString("message"))
        assertEquals("window.dispatchEvent(new CustomEvent('pray-app',{detail:{\"type\":\"pause\"}}))", Speech.appEventScript("pause"))
    }
}
