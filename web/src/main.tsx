// 맨 먼저: 아래 모듈들이 불러올 때 localStorage 를 읽기 전에 옛 키를 옮긴다
import './copyLegacyStorage'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { IsLocalPage } from './ChatPath'
import { DialogHost } from './Dialog'
import { Login } from './Login'
import { hasTitleBar, TitleBar } from './TitleBar'
import { Tooltip } from './Tooltip'
import './theme'
// 터미널 조각(lazyPart.tsx)의 CSS 는 작아서 첫 CSS 에 둔다 — 조각 CSS 를 한 번 못 받으면 Vite 가 다시 받지 않아 터미널이 깨진 채 뜬다
import '@xterm/xterm/css/xterm.css'
// 본문 글꼴 Pretendard (npm pretendard, OFL-1.1). 동적 서브셋이라 화면에 쓰인 글자 범위의 woff2 만 받는다 — Vite 가 파일을 번들해 외부 망 요청이 없다
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './fonts.css'
import './style.css'

interface Me {
  isAuthenticated: boolean
  isLocal: boolean
  canLogin: boolean
}

function Root() {
  const [me, setMe] = useState<Me | null>(null)
  const load = () =>
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then(setMe)
  useEffect(() => {
    void load()
  }, [])
  // 띠의 버튼 자리. App 이 사이드바 헤더 버튼을 여기에 portal 로 그린다
  const [titleBarActions, setTitleBarActions] = useState<HTMLDivElement | null>(null)
  // 트레이 창의 띠는 서버 답을 기다리는 동안에도 그린다 (창을 끌 수 있게)
  const titleBar = hasTitleBar ? <TitleBar actionsRef={setTitleBarActions} /> : null
  let body = null
  if (me && !me.isAuthenticated) body = <Login canLogin={me.canLogin} onLoggedIn={() => void load()} />
  else if (me)
    body = (
      <>
        <IsLocalPage.Provider value={me.isLocal}>
          <App isLocal={me.isLocal} titleBarActions={titleBarActions} />
        </IsLocalPage.Provider>
        <DialogHost />
      </>
    )
  return (
    <>
      {titleBar}
      {body}
      {/* title 툴팁 하나 (로그인 화면 포함) */}
      <Tooltip />
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
