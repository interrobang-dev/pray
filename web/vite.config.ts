import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 설정 창 App 탭의 버전: 앱 버전은 릴리스 때만 바뀌므로 빌드한 커밋도 붙인다
const { version } = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8')) as { version: string }
const commit = execSync('git rev-parse --short=7 HEAD', { encoding: 'utf8', windowsHide: true }).trim()

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(`${version} · ${commit}`) },
  server: {
    port: 4711,
    proxy: { '/api': 'http://127.0.0.1:4710' },
  },
})
