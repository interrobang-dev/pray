package dev.interrobang.pray

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice as TtsVoice
import org.json.JSONArray
import org.json.JSONObject

/**
 * (순수) 비서 답 읽기(TTS): 글 나누기·음성 고르기·속도·웹에 보낼 이벤트 스크립트. 브리지 `PrayApp.ttsSpeak`·`ttsStop` 이 SpeechReader 를 쓴다 (앱 0.2.8 부터).
 * 0.2.9 부터 `ttsVoices`(고를 수 있는 음성 목록)·`ttsSpeak(text, id, voiceName, rate)`(웹 설정 창 Voice 탭에서 고른 것)
 */
object Speech {
    /** 한 번에 엔진에 넘기는 글 길이 (getMaxSpeechInputLength 4000 보다 한참 짧게, 문장 단위로) */
    const val CHUNK_CHARS = 1000
    const val NO_VOICE = "No on-device Korean voice"

    /** 웹이 넘기는 속도의 범위 (setSpeechRate 1.0 = 보통). 벗어나면 이 안으로, 숫자가 아니면 1 */
    const val MIN_RATE = 0.5f
    const val MAX_RATE = 2f

    /** 음성 고르기에 필요한 것만 (테스트용으로 android Voice 와 떼어 둔다) */
    data class VoiceInfo(val language: String, val isNetworkConnectionRequired: Boolean, val isNotInstalled: Boolean, val name: String = "")

    private fun isChoosable(voice: VoiceInfo) = voice.language.equals("ko", ignoreCase = true) && !voice.isNetworkConnectionRequired && !voice.isNotInstalled

    /** 고를 수 있는 음성(기기 안에서 합성하는·설치된 한국어)의 이름. 웹 설정 창 목록, 차례 그대로 (처음 것이 Auto) */
    fun choosableNames(voices: List<VoiceInfo>): List<String> = voices.filter(::isChoosable).map { it.name }

    /**
     * 읽을 음성의 자리: chosen(웹에서 고른 이름)이 고를 수 있는 음성이면 그것, 아니면(빈 글 = Auto·없어진 음성·네트워크 음성) 고를 수 있는 처음 것. 없으면 null
     */
    fun pickVoice(voices: List<VoiceInfo>, chosen: String? = null): Int? {
        if (!chosen.isNullOrEmpty()) voices.indexOfFirst { it.name == chosen && isChoosable(it) }.takeIf { it >= 0 }?.let { return it }
        return voices.indexOfFirst(::isChoosable).takeIf { it >= 0 }
    }

    fun rate(value: Double): Float = if (value.isNaN()) 1f else value.toFloat().coerceIn(MIN_RATE, MAX_RATE)

    /** `ttsVoices()` 의 답 {"ready": 엔진 준비됨, "voices": [이름]}. 준비 전이면 voices 는 빈 목록 */
    fun voicesJson(isReady: Boolean, names: List<String>): String = JSONObject().put("ready", isReady).put("voices", JSONArray(names)).toString()

    /** 줄바꿈·문장 끝(. ! ? 。 …) 뒤에서 나눠 max 안으로 모은다. 그래도 긴 문장은 공백에서, 공백이 없으면 max 에서 자른다 */
    fun chunks(text: String, max: Int = CHUNK_CHARS): List<String> {
        val sentences = Regex("[^\\n.!?。…]*[.!?。…]+|[^\\n.!?。…]+").findAll(text).map { it.value.trim() }.filter { it.isNotEmpty() }
        val result = mutableListOf<String>()
        var current = ""
        fun push(piece: String) {
            val joined = if (current.isEmpty()) piece else "$current $piece"
            if (joined.length <= max) {
                current = joined
                return
            }
            if (current.isNotEmpty()) result += current
            current = piece
        }
        for (sentence in sentences) {
            var rest = sentence
            while (rest.length > max) {
                val cut = rest.lastIndexOf(' ', max).takeIf { it > 0 } ?: max
                push(rest.substring(0, cut).trim())
                rest = rest.substring(cut).trim()
            }
            if (rest.isNotEmpty()) push(rest)
        }
        if (current.isNotEmpty()) result += current
        return result
    }

    /** 웹에 던지는 `pray-tts` 이벤트 스크립트. type = done | error(message 영어) | voices(엔진 준비됨 — ttsVoices 를 다시 부르라고, id 는 ""). id = 웹이 ttsSpeak 에 준 것 */
    fun eventScript(type: String, id: String, message: String? = null): String {
        val detail = JSONObject().put("type", type).put("id", id)
        if (message != null) detail.put("message", message)
        return "window.dispatchEvent(new CustomEvent('pray-tts',{detail:$detail}))"
    }

    /** 앱 상태를 웹에 알리는 `pray-app` 이벤트 스크립트. type = pause (화면을 떠남 — 웹이 Live 를 끈다) */
    fun appEventScript(type: String): String = "window.dispatchEvent(new CustomEvent('pray-app',{detail:${JSONObject().put("type", type)}}))"
}

/**
 * 한 번에 하나만 읽는다. TextToSpeech 는 처음 읽거나 음성 목록을 물을 때 만든다 (엔진 준비는 비동기라 그동안 온 요청은 기다렸다 읽는다).
 * 음성은 [Speech.pickVoice] 로 기기 안 한국어 음성만 쓴다 — 없으면 읽지 않고 error. 멈추면(stop) 이벤트가 없다.
 * 이벤트는 [emit] 으로 넘긴다 (엔진 스레드에서 불릴 수 있어 부른 쪽이 메인 스레드로 옮긴다)
 */
class SpeechReader(private val context: Context, private val emit: (type: String, id: String, message: String?) -> Unit) {
    /** 읽기 요청. voiceName = 웹에서 고른 이름(null·"" = Auto), rate = 속도(null = 옛 웹, 정하지 않음) */
    private class Request(val text: String, val id: String, val voiceName: String?, val rate: Float?)

    private val lock = Any()
    private var tts: TextToSpeech? = null
    private var isReady = false
    /** 엔진 준비를 기다리는 요청 */
    private var pending: Request? = null
    /** 준비 전에 음성 목록을 물었으면 준비되면 'voices' 이벤트를 보낸다 */
    private var isVoicesWanted = false
    /** setSpeechRate 를 부른 적이 있나 (옛 웹 요청이면 1.0 으로 돌린다) */
    private var isRateSet = false
    /** 지금 읽는 요청 id 와 마지막 조각의 utterance id */
    private var currentId: String? = null
    private var lastUtterance: String? = null

    fun speak(text: String, id: String, voiceName: String? = null, rate: Float? = null) {
        synchronized(lock) {
            stopLocked()
            val request = Request(text, id, voiceName, rate)
            val engine = ensureEngineLocked()
            if (engine == null || !isReady) {
                pending = request
                return
            }
            startLocked(engine, request)
        }
    }

    /** 고를 수 있는 음성 목록 JSON ([Speech.voicesJson]). 엔진이 준비 전이면 ready false 이고, 준비되면 'voices' 이벤트를 보낸다 */
    fun voicesJson(): String {
        synchronized(lock) {
            val engine = ensureEngineLocked()
            if (engine == null || !isReady) {
                isVoicesWanted = true
                return Speech.voicesJson(false, emptyList())
            }
            return Speech.voicesJson(true, Speech.choosableNames(voiceInfos(engine).map { it.second }))
        }
    }

    /** 읽기를 멈춘다 (이벤트 없음) */
    fun stop() {
        synchronized(lock) { stopLocked() }
    }

    fun shutdown() {
        synchronized(lock) {
            stopLocked()
            tts?.shutdown()
            tts = null
            isReady = false
            isRateSet = false
        }
    }

    /** 엔진이 없으면 만든다 (준비는 onInit). 이미 있으면 그것 */
    private fun ensureEngineLocked(): TextToSpeech? {
        val engine = tts
        if (engine != null) return engine
        tts = TextToSpeech(context.applicationContext) { status -> onInit(status) }.also { it.setOnUtteranceProgressListener(listener) }
        return null
    }

    private fun stopLocked() {
        pending = null
        currentId = null
        lastUtterance = null
        if (isReady) tts?.stop()
    }

    private fun onInit(status: Int) {
        synchronized(lock) {
            val engine = tts ?: return
            val request = pending
            pending = null
            val isVoicesEvent = isVoicesWanted
            isVoicesWanted = false
            if (status != TextToSpeech.SUCCESS) {
                tts = null
                engine.shutdown()
                if (request != null) emit("error", request.id, "Text-to-speech isn't available")
                if (isVoicesEvent) emit("voices", "", null)
                return
            }
            isReady = true
            if (isVoicesEvent) emit("voices", "", null)
            if (request != null) startLocked(engine, request)
        }
    }

    /** 엔진의 음성과 고르기용 정보 */
    private fun voiceInfos(engine: TextToSpeech): List<Pair<TtsVoice, Speech.VoiceInfo>> {
        val voices: List<TtsVoice> = try {
            engine.voices?.toList().orEmpty()
        } catch (_: Exception) {
            emptyList()
        }
        return voices.map {
            it to Speech.VoiceInfo(
                language = it.locale.language,
                isNetworkConnectionRequired = it.isNetworkConnectionRequired,
                isNotInstalled = it.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) == true,
                name = it.name,
            )
        }
    }

    /** 기기 안 한국어 음성을 건다 (고른 이름이 있으면 그것). 네트워크 음성(isNetworkConnectionRequired)은 고르지 않는다 — 답 글이 밖으로 나가지 않게 */
    private fun chooseVoice(engine: TextToSpeech, voiceName: String?): Boolean {
        val infos = voiceInfos(engine)
        val index = Speech.pickVoice(infos.map { it.second }, voiceName) ?: return false
        return engine.setVoice(infos[index].first) == TextToSpeech.SUCCESS
    }

    private fun startLocked(engine: TextToSpeech, request: Request) {
        val id = request.id
        // 읽을 때마다 고른다 (고른 음성이 바뀌었거나 그사이 음성 데이터를 받았을 수 있다)
        if (!chooseVoice(engine, request.voiceName)) {
            emit("error", id, Speech.NO_VOICE)
            return
        }
        if (request.rate != null) {
            engine.setSpeechRate(request.rate)
            isRateSet = true
        } else if (isRateSet) {
            engine.setSpeechRate(1f)
            isRateSet = false
        }
        val parts = Speech.chunks(request.text)
        if (parts.isEmpty()) {
            emit("done", id, null)
            return
        }
        currentId = id
        lastUtterance = "$id#${parts.size - 1}"
        parts.forEachIndexed { index, part ->
            val result = engine.speak(part, if (index == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, Bundle(), "$id#$index")
            if (result != TextToSpeech.SUCCESS) {
                stopLocked()
                emit("error", id, "Couldn't read aloud")
                return
            }
        }
    }
    private val listener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String?) = Unit

        override fun onDone(utteranceId: String?) {
            val id = synchronized(lock) {
                if (utteranceId == null || utteranceId != lastUtterance) return
                currentId.also {
                    currentId = null
                    lastUtterance = null
                }
            } ?: return
            emit("done", id, null)
        }

        @Deprecated("API 21 부터 onError(String, Int)")
        override fun onError(utteranceId: String?) = onError(utteranceId, TextToSpeech.ERROR)

        override fun onError(utteranceId: String?, errorCode: Int) {
            val id = synchronized(lock) {
                val current = currentId ?: return
                if (utteranceId == null || !utteranceId.startsWith("$current#")) return
                currentId = null
                lastUtterance = null
                tts?.stop()
                current
            }
            emit("error", id, if (errorCode == TextToSpeech.ERROR_NETWORK || errorCode == TextToSpeech.ERROR_NETWORK_TIMEOUT) Speech.NO_VOICE else "Couldn't read aloud ($errorCode)")
        }
    }
}
