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
