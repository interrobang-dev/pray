package dev.interrobang.pray

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceTest {
    @Test
    fun wavHasRiffHeaderFor16kMono16bit() {
        val pcm = ByteArray(10) { it.toByte() }
        val wav = Voice.wav(pcm)
        assertEquals(44 + 10, wav.size)
        val b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("RIFF", String(wav, 0, 4))
        assertEquals(36 + 10, b.getInt(4))
        assertEquals("WAVEfmt ", String(wav, 8, 8))
        assertEquals(16, b.getInt(16))
        assertEquals(1, b.getShort(20).toInt())
        assertEquals(1, b.getShort(22).toInt())
        assertEquals(16000, b.getInt(24))
        assertEquals(32000, b.getInt(28))
        assertEquals(2, b.getShort(32).toInt())
        assertEquals(16, b.getShort(34).toInt())
        assertEquals("data", String(wav, 36, 4))
        assertEquals(10, b.getInt(40))
        assertEquals(pcm.toList(), wav.drop(44))
    }

    @Test
    fun emptyPcmStillMakesHeaderOnly() {
        assertEquals(44, Voice.wav(ByteArray(0)).size)
    }

    @Test
    fun base64HasNoLineBreaks() {
        assertFalse(Voice.base64(ByteArray(300) { 1 }).contains('\n'))
    }

    @Test
    fun eventScriptCarriesTypeAndEscapedMessage() {
        assertEquals(
            "window.dispatchEvent(new CustomEvent('pray-voice',{detail:{\"type\":\"started\"}}))",
            Voice.eventScript("started"),
        )
        assertTrue(Voice.eventScript("error", "a\"b").contains("\"message\":\"a\\\"b\""))
    }

    @Test
    fun pcmBytesAreLittleEndian() {
        val bytes = Voice.pcmBytes(shortArrayOf(0x0102, -2, 7), 2)
        assertEquals(listOf<Byte>(0x02, 0x01, 0xFE.toByte(), 0xFF.toByte()), bytes.toList())
    }

    @Test
    fun liveChunkIs100ms() {
        assertEquals(1600, Voice.LIVE_CHUNK_SAMPLES)
    }

    @Test
    fun liveEventScriptUsesItsOwnEventName() {
        assertEquals(
            "window.dispatchEvent(new CustomEvent('pray-voice-live',{detail:{\"type\":\"started\"}}))",
            Voice.liveEventScript("started"),
        )
        assertTrue(Voice.liveEventScript("started", echoCancellation = true).contains("\"echoCancellation\":true"))
        val pcm = Voice.liveEventScript("pcm", "AAEC")
        assertTrue(pcm.contains("\"pcm\":\"AAEC\""))
        assertFalse(pcm.contains("message"))
        assertTrue(Voice.liveEventScript("error", message = "Recording failed").contains("\"message\":\"Recording failed\""))
    }
}
