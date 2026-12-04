import { useEffect, useState, useSyncExternalStore } from 'react'
import { Modal, Segmented } from './Modal'
import { ACCENT_PRESETS, PALETTES } from './palettes'
import { DEFAULT_APPEARANCE, FONT_SIZE_OPTIONS, accentBase, accentSurface, accentVars, normalizeHex, paletteVars, type Appearance, type FontSize, type ThemeChoice } from './appearance'
import { appearance, setAppearance, setThemeChoice, subscribeTheme, themeChoice, themeMode } from './theme'
import { ChatStyleTab } from './ChatStyleTab'
import { NotificationsTab } from './NotificationsTab'
import { AssistantTab } from './AssistantTab'
import type { AssistantCharacterId } from '@pray/host/dotCharacter'
import { fetchVoiceAvailable } from './voiceInput'
import { liveKind } from './voiceLiveInput'

/** 이 웹 화면을 빌드한 앱 버전·커밋 ("0.2.0 · d36e293", vite.config.ts 의 define) */
declare const __APP_VERSION__: string

declare global {
  interface Window {
    /** 안드로이드 앱이 WebView 에 넣는 브리지 (앱 0.2.5 부터). voice* 는 음성 입력 녹음·Live 듣기 (계약 → .claude/rules/voice.md, 없는 앱도 있다) */
    PrayApp?: {
      version(): string
      voiceStart?(): string
      voiceStop?(): void
      voiceCancel?(): void
      voiceTakeWav?(): string
      /** Live 계속 듣기 (앱 0.2.7 부터, 앱 전체 Live 가 쓴다). 'pray-voice-live' 이벤트로 pcm 조각을 보낸다 */
      voiceLiveStart?(): string
      voiceLiveStop?(): void
      /** 비서 답 읽기 (앱 0.2.8 부터). 기기 내장 한국어 음성으로 읽고 'pray-tts' {type: done·error, id} 로 알린다 → speech.ts. voiceName·rate 는 0.2.9 부터 */
      ttsSpeak?(text: string, id: string, voiceName?: string, rate?: number): string
      ttsStop?(): void
      /** 고를 수 있는 기기 안 한국어 음성 (앱 0.2.9 부터) → JSON {ready, voices: [이름]}. 준비 전이면 ready false 이고 준비되면 'pray-tts' {type: 'voices'} */
      ttsVoices?(): string
    }
  }
}

const MODE_OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

type Tab = 'app' | 'chat' | 'assistant' | 'notifications'

const TAB_LABEL: Record<Tab, string> = { app: 'App', chat: 'Chat', assistant: 'Assistant', notifications: 'Notifications' }

/**
 * 설정 창 "Settings" (목록 헤더 톱니 버튼). 탭 App(앱 전체) · Chat(대화 모양, ChatStyleTab.tsx) · Assistant(비서 인물 + Live 답 읽기 목소리·속도, AssistantTab.tsx) · Notifications(이 PC 트레이 알림, NotificationsTab.tsx).
 * App·Chat 은 바꾸면 바로 걸리고 이 브라우저에 저장된다 (theme.ts). 비서 인물·Notifications 는 서버, 목소리는 이 기기 (speechSettings.ts) 에 저장된다.
 * Assistant 탭은 늘 있고, 그 안 Voice 구역만 헤더 Live 버튼이 보이는 때(GET /api/voice true + Live 마이크 경로)만 있다.
 * 열 때는 늘 App 탭이다
 */
export function AppearanceModal({ onClose, isLiveOn, assistantCharacter }: { onClose: () => void; isLiveOn: boolean; assistantCharacter: AssistantCharacterId | null }) {
  const [tab, setTab] = useState<Tab>('app')
  const [hasVoice, setHasVoice] = useState(false)
  useEffect(() => {
    let isCurrent = true
    void fetchVoiceAvailable().then((isAvailable) => {
      if (isCurrent) setHasVoice(isAvailable && liveKind() !== null)
    })
    return () => {
      isCurrent = false
    }
  }, [])
  const tabs: Tab[] = ['app', 'chat', 'assistant', 'notifications']
  // Chat 탭은 미리보기를 왼쪽에 다 보이게 창을 넓힌다 (.is-chat)
  return (
    <Modal title="Settings" onClose={onClose} className={tab === 'chat' ? 'appearance-modal is-chat' : 'appearance-modal'} hasCloseButton>
      <div className="appearance-tabs" role="tablist" aria-label="Settings">
        {tabs.map((value) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>
            {TAB_LABEL[value]}
          </button>
        ))}
      </div>
      {tab === 'app' ? <AppTab /> : tab === 'chat' ? <ChatStyleTab /> : tab === 'assistant' ? <AssistantTab assistantCharacter={assistantCharacter} hasVoice={hasVoice} isLiveOn={isLiveOn} /> : <NotificationsTab />}
    </Modal>
  )
}

/**
 * App 탭: 모드·팔레트·강조색·글자 크기.
 * 견본 색은 그 팔레트·강조색의 실제 값(palettes.ts·appearance.ts)을 인라인 style 로 칠한다 — 지금 화면 변수가 아니라 고를 것의 색이라서
 */
function AppTab() {
  const choice = useSyncExternalStore(subscribeTheme, themeChoice)
  const mode = useSyncExternalStore(subscribeTheme, themeMode)
  const current = useSyncExternalStore(subscribeTheme, appearance)
  const vars = paletteVars(current.palette, mode)
  const isCustomAccent = current.accent.startsWith('#')
  const [hexDraft, setHexDraft] = useState(isCustomAccent ? current.accent : '')
  const androidVersion = window.PrayApp?.version()

  function update(change: Partial<Appearance>) {
    setAppearance({ ...current, ...change })
  }

  /** 프리셋·팔레트 강조색을 고르면 직접 입력 칸은 비운다 (칸의 글이 지금 강조색처럼 보이지 않게) */
  function chooseAccent(accent: string) {
    setHexDraft('')
    update({ accent })
  }

  function applyHex(text: string) {
    setHexDraft(text)
    const hex = normalizeHex(text)
    if (hex) update({ accent: hex })
  }

  /** App 탭 것만 기본으로 (모드는 시스템). 대화 모양은 Chat 탭의 Reset chat style 이 따로 한다 */
  function reset() {
    setAppearance({ ...DEFAULT_APPEARANCE, chat: current.chat })
    setThemeChoice('system')
    setHexDraft('')
  }

  /** 강조색 칩의 색: 지금 팔레트·모드에서 실제로 쓰일 값 (파생 뒤) */
  function chipColor(accent: string): string {
    return accentVars(accentBase(accent, current.palette, mode), mode, accentSurface(vars, mode)).accent
  }

  return (
    <div className="appearance-scroll">
      <section className="appearance-section">
        <span className="appearance-label">Mode</span>
        <Segmented value={choice} options={MODE_OPTIONS} onChange={setThemeChoice} />
      </section>
      <section className="appearance-section">
        <span className="appearance-label">Palette</span>
        <div className="palette-grid" role="radiogroup" aria-label="Palette">
          {PALETTES.map((palette) => {
            const swatch = paletteVars(palette.id, mode)
            const isSelected = palette.id === current.palette
            return (
              <button
                key={palette.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`palette-chip${isSelected ? ' is-selected' : ''}`}
                onClick={() => update({ palette: palette.id })}
              >
                <span className="palette-swatch" style={{ background: swatch.bg, borderColor: swatch.line }} aria-hidden="true">
                  <span className="palette-swatch-panel" style={{ background: swatch.panel, borderColor: swatch.line }}>
                    <span className="palette-swatch-text" style={{ background: swatch.text }} />
                    <span className="palette-swatch-muted" style={{ background: swatch.muted }} />
                  </span>
                  <span className="palette-swatch-accent" style={{ background: swatch.accent }} />
                </span>
                <span className="palette-name">{palette.label}</span>
              </button>
            )
          })}
        </div>
      </section>
      <section className="appearance-section">
        <span className="appearance-label">Accent</span>
        <div className="accent-row" role="radiogroup" aria-label="Accent">
          <button
            type="button"
            role="radio"
            aria-checked={current.accent === 'palette'}
            className={`accent-chip accent-chip-palette${current.accent === 'palette' ? ' is-selected' : ''}`}
            title="Palette accent"
            aria-label="Palette accent"
            onClick={() => chooseAccent('palette')}
          >
            <span style={{ background: chipColor('palette') }} />
          </button>
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={current.accent === preset.id}
              className={`accent-chip${current.accent === preset.id ? ' is-selected' : ''}`}
              title={preset.label}
              aria-label={preset.label}
              onClick={() => chooseAccent(preset.id)}
            >
              <span style={{ background: chipColor(preset.id) }} />
            </button>
          ))}
        </div>
        <div className="accent-custom">
          <input
            type="color"
            value={isCustomAccent ? current.accent : chipColor(current.accent)}
            onChange={(event) => applyHex(event.target.value)}
            title="Pick a custom accent"
            aria-label="Pick a custom accent"
          />
          <input
            type="text"
            className={hexDraft && !normalizeHex(hexDraft) ? 'is-invalid' : ''}
            value={hexDraft}
            placeholder="Custom #rrggbb"
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            onChange={(event) => applyHex(event.target.value)}
            aria-label="Custom accent hex"
          />
        </div>
      </section>
      <section className="appearance-section">
        <span className="appearance-label">Font size</span>
        <Segmented<FontSize>
          value={current.fontSize}
          options={FONT_SIZE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={(fontSize) => update({ fontSize })}
        />
      </section>
      <div className="appearance-actions">
        <button type="button" onClick={reset}>
          Reset to defaults
        </button>
      </div>
      <span className="appearance-hint">
        Pray {__APP_VERSION__}
        {androidVersion && ` · Android ${androidVersion}`}
      </span>
    </div>
  )
}
