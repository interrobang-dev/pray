package dev.interrobang.pray

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Base64
import org.json.JSONObject

/**
 * (순수) 음성 입력: wav 만들기·웹에 보낼 이벤트 스크립트·상수. 브리지 `PrayApp` 의 voice* 메서드가 VoiceRecorder(눌러서 말하기)를,
 * voiceLive* 메서드가 VoiceLiveStreamer(Live 계속 듣기)를 쓴다
 */
object Voice {
    const val SAMPLE_RATE = 16000
    const val MAX_SECONDS = 60
    /** Live: 웹에 넘기는 pcm 조각 = 100ms (1600 샘플, 3200 바이트) */
    const val LIVE_CHUNK_SAMPLES = SAMPLE_RATE / 10
    private const val HEADER_SIZE = 44

    /** 16kHz mono 16bit PCM 에 44바이트 RIFF 헤더를 붙인다 */
    fun wav(pcm: ByteArray): ByteArray {
        val buffer = ByteBuffer.allocate(HEADER_SIZE + pcm.size).order(ByteOrder.LITTLE_ENDIAN)
        buffer.put("RIFF".toByteArray(Charsets.US_ASCII))
        buffer.putInt(36 + pcm.size)
        buffer.put("WAVE".toByteArray(Charsets.US_ASCII))
        buffer.put("fmt ".toByteArray(Charsets.US_ASCII))
        buffer.putInt(16) // fmt 덩어리 크기
        buffer.putShort(1) // PCM
        buffer.putShort(1) // mono
        buffer.putInt(SAMPLE_RATE)
        buffer.putInt(SAMPLE_RATE * 2) // byte rate
        buffer.putShort(2) // block align
        buffer.putShort(16) // bits per sample
        buffer.put("data".toByteArray(Charsets.US_ASCII))
        buffer.putInt(pcm.size)
        buffer.put(pcm)
        return buffer.array()
    }

    fun base64(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

    /** 웹에 던지는 `pray-voice` 이벤트를 만드는 스크립트. type = started | stopped | denied | error(message 는 영어 짧은 문구) */
    fun eventScript(type: String, message: String? = null): String {
        val detail = JSONObject().put("type", type)
        if (message != null) detail.put("message", message)
        return "window.dispatchEvent(new CustomEvent('pray-voice',{detail:$detail}))"
    }

    /** 16bit 샘플 앞 count 개 → little-endian 바이트 (wav data 와 같은 꼴) */
    fun pcmBytes(samples: ShortArray, count: Int): ByteArray {
        val buffer = ByteBuffer.allocate(count * 2).order(ByteOrder.LITTLE_ENDIAN)
        buffer.asShortBuffer().put(samples, 0, count)
        return buffer.array()
    }

    /**
     * Live 이벤트 `pray-voice-live` 스크립트. type = started | pcm(pcm = 16kHz mono 16bit LE 조각의 base64) | stopped(앱이 스스로 멈춤) | denied | error(message).
     * started 의 echoCancellation = 에코 제거가 실제로 켜졌다 (웹은 그때만 답을 읽는 동안 마이크를 연다). 아니면 싣지 않는다
     */
    fun liveEventScript(type: String, pcmBase64: String? = null, message: String? = null, echoCancellation: Boolean = false): String {
        val detail = JSONObject().put("type", type)
        if (pcmBase64 != null) detail.put("pcm", pcmBase64)
        if (message != null) detail.put("message", message)
        if (echoCancellation) detail.put("echoCancellation", true)
        return "window.dispatchEvent(new CustomEvent('pray-voice-live',{detail:$detail}))"
    }
}

/**
 * 한 번에 하나만 녹음한다. 읽기는 별도 스레드. 모든 공개 메서드는 어느 스레드에서 불러도 된다.
 * 이벤트(started·stopped·error)는 [emit] 으로 넘긴다 (부른 쪽이 메인 스레드로 옮긴다). 취소하면 이벤트가 없다
 */
class VoiceRecorder(private val emit: (type: String, message: String?) -> Unit) {
    private val lock = Any()
    private var thread: Thread? = null
    private var stopRequested = false
    private var cancelled = false
    private var wav: ByteArray? = null

    val isActive: Boolean get() = synchronized(lock) { thread != null }

    /** 녹음을 시작한다 (RECORD_AUDIO 권한이 있어야 한다). 이미 녹음 중이면 아무것도 안 한다 */
    fun start() {
        val worker = Thread { run() }.apply { isDaemon = true }
        synchronized(lock) {
            if (thread != null) return
            stopRequested = false
            cancelled = false
            wav = null
            thread = worker
        }
        worker.start()
    }

    /** 멈추고 wav 를 준비한 뒤 "stopped" */
    fun stop() = synchronized(lock) { if (thread != null) stopRequested = true }

    /** 멈추고 버린다. [wait] 이면 읽기 스레드가 끝나길 잠깐 기다린다 (바로 다시 시작해도 busy 가 아니게. 메인 스레드에서는 false) */
    fun cancel(wait: Boolean) {
        val worker = synchronized(lock) {
            cancelled = true
            stopRequested = true
            wav = null
            thread
        }
        if (wait && worker != null && worker !== Thread.currentThread()) worker.join(1000)
    }

    /** 마지막 녹음 wav 를 base64(줄바꿈 없음)로. 없으면 "". 한 번 가져가면 비운다 */
    fun takeWavBase64(): String {
        val bytes = synchronized(lock) { wav.also { wav = null } } ?: return ""
        return Voice.base64(bytes)
    }

    @SuppressLint("MissingPermission")
    private fun run() {
        var record: AudioRecord? = null
        try {
            val minBuffer = AudioRecord.getMinBufferSize(Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (minBuffer <= 0) return fail(null, "Recording is not supported")
            val bufferSize = maxOf(minBuffer, Voice.SAMPLE_RATE / 5 * 2) // 0.2초
            record = create(MediaRecorder.AudioSource.VOICE_RECOGNITION, bufferSize)
                ?: create(MediaRecorder.AudioSource.MIC, bufferSize)
            if (record == null) return fail(null, "Can't open the microphone")
            record.startRecording()
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) return fail(record, "Can't start recording")
            if (!isCancelled()) emit("started", null)

            val pcm = ByteArrayOutputStream()
            val chunk = ShortArray(bufferSize / 2)
            val bytes = ByteBuffer.allocate(chunk.size * 2).order(ByteOrder.LITTLE_ENDIAN)
            val limit = Voice.SAMPLE_RATE * Voice.MAX_SECONDS
            var samples = 0
            while (!shouldStop() && samples < limit) {
                val read = record.read(chunk, 0, minOf(chunk.size, limit - samples))
                if (read < 0) return fail(record, "Recording failed")
                bytes.clear()
                bytes.asShortBuffer().put(chunk, 0, read)
                pcm.write(bytes.array(), 0, read * 2)
                samples += read
            }
            record.stop()
            record.release()
            record = null
            val done = synchronized(lock) {
                val keep = !cancelled
                if (keep) wav = Voice.wav(pcm.toByteArray())
                thread = null
                keep
            }
            if (done) emit("stopped", null)
        } catch (error: Exception) {
            fail(record, "Recording failed")
        }
    }

    private fun create(source: Int, bufferSize: Int): AudioRecord? = try {
        val record = AudioRecord(source, Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize)
        if (record.state == AudioRecord.STATE_INITIALIZED) record else record.also { it.release() }.let { null }
    } catch (error: Exception) {
        null
    }

    private fun fail(record: AudioRecord?, message: String) {
        try {
            record?.release()
        } catch (ignored: Exception) {
        }
        val report = synchronized(lock) {
            thread = null
            !cancelled
        }
        if (report) emit("error", message)
    }

    private fun isCancelled() = synchronized(lock) { cancelled }
    private fun shouldStop() = synchronized(lock) { stopRequested }
}

/**
 * Live 계속 듣기: 멈출 때까지 AudioRecord 를 읽어 100ms 조각마다 [emit]("pcm", base64) 한다 (말 감지·받아쓰기는 웹이 한다).
 * 마이크가 열리면 [onStarted](에코 제거가 실제로 켜졌는지), 그 밖의 이벤트 pcm·stopped·error 는 [emit] 으로 (부른 쪽이 메인 스레드로 옮긴다). 웹이 부른 stop 은 이벤트가 없다.
 * 답을 읽는 스피커 소리가 되돌아오지 않게 통화용 소스(VOICE_COMMUNICATION)에 AcousticEchoCanceler 를 붙인다
 */
class VoiceLiveStreamer(
    private val onStarted: (echoCancellation: Boolean) -> Unit,
    private val emit: (type: String, pcmBase64: String?, message: String?) -> Unit,
) {
    private val lock = Any()
    private var thread: Thread? = null
    private var stopRequested = false

    val isActive: Boolean get() = synchronized(lock) { thread != null }

    /** 듣기를 시작한다 (RECORD_AUDIO 권한이 있어야 한다). 이미 듣는 중이면 아무것도 안 한다 */
    fun start() {
        val worker = Thread { run() }.apply { isDaemon = true }
        synchronized(lock) {
            if (thread != null) return
            stopRequested = false
            thread = worker
        }
        worker.start()
    }

    /** 멈춘다. [notify] 면 웹에 "stopped" (앱이 스스로 멈출 때 — 화면을 떠남). [wait] 이면 읽기 스레드가 끝나길 1초까지 기다린다 */
    fun stop(notify: Boolean, wait: Boolean) {
        val worker = synchronized(lock) {
            val running = thread ?: return
            stopRequested = true
            running
        }
        if (notify) emit("stopped", null, null)
        if (wait && worker !== Thread.currentThread()) worker.join(1000)
    }

    @SuppressLint("MissingPermission")
    private fun run() {
        var record: AudioRecord? = null
        var canceler: AcousticEchoCanceler? = null
        try {
            val minBuffer = AudioRecord.getMinBufferSize(Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            if (minBuffer <= 0) return fail(null, "Recording is not supported")
            val bufferSize = maxOf(minBuffer, Voice.LIVE_CHUNK_SAMPLES * 2 * 4)
            record = create(MediaRecorder.AudioSource.VOICE_COMMUNICATION, bufferSize)
            if (record != null) canceler = enableEchoCanceler(record.audioSessionId)
            else record = create(MediaRecorder.AudioSource.VOICE_RECOGNITION, bufferSize) ?: create(MediaRecorder.AudioSource.MIC, bufferSize)
            if (record == null) return fail(null, "Can't open the microphone")
            record.startRecording()
            if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) return fail(record, "Can't start recording")
            if (!shouldStop()) onStarted(canceler != null)
            val chunk = ShortArray(Voice.LIVE_CHUNK_SAMPLES)
            while (!shouldStop()) {
                var filled = 0
                while (filled < chunk.size && !shouldStop()) {
                    val read = record.read(chunk, filled, chunk.size - filled)
                    if (read < 0) return fail(record, "Recording failed")
                    filled += read
                }
                if (filled > 0 && !shouldStop()) emit("pcm", Voice.base64(Voice.pcmBytes(chunk, filled)), null)
            }
            record.stop()
            record.release()
            record = null
            synchronized(lock) { thread = null }
        } catch (error: Exception) {
            fail(record, "Recording failed")
        } finally {
            canceler?.release()
        }
    }

    /** 에코 제거를 켠다. 기기가 지원하지 않거나 켜지지 않으면 null */
    private fun enableEchoCanceler(sessionId: Int): AcousticEchoCanceler? = try {
        AcousticEchoCanceler.create(sessionId)?.let { effect ->
            effect.enabled = true
            if (effect.enabled) effect else effect.release().let { null }
        }
    } catch (error: Exception) {
        null
    }

    private fun create(source: Int, bufferSize: Int): AudioRecord? = try {
        val record = AudioRecord(source, Voice.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize)
        if (record.state == AudioRecord.STATE_INITIALIZED) record else record.also { it.release() }.let { null }
    } catch (error: Exception) {
        null
    }

    private fun fail(record: AudioRecord?, message: String) {
        try {
            record?.release()
        } catch (ignored: Exception) {
        }
        val report = synchronized(lock) {
            val keep = !stopRequested
            thread = null
            keep
        }
        if (report) emit("error", null, message)
    }

    private fun shouldStop() = synchronized(lock) { stopRequested }
}
