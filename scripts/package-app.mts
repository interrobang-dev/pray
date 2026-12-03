// 트레이 앱 설치 파일(NSIS)을 만든다: npm run package
// 1) 호스트·서버·MCP·검색 worker·PC 목소리 워커를 esbuild 로 묶어 release/resources/pray/ 에 (네이티브 node-pty·onnxruntime-node 는 밖에 두고 win32-x64 바이너리를 같이 복사)
// 2) 트레이 main 을 electron-updater 까지 묶어 release/app/main.js 에 (package.json 은 의존성 없이 — npm workspaces 의 node_modules 를 모으지 않게)
// 3) electron-builder 로 release/dist/Pray-Setup-<버전>.exe. GitHub Releases 에 올리는 것은 .github/workflows/release.yml 이 gh 로 한다
// 웹 빌드(web/dist)는 먼저 npm run build 로 만들어 둔다.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as bundle } from 'esbuild'
import { build as buildApp, Platform } from 'electron-builder'
import { appIconIco } from '../desktop/src/icon.ts'

const root = resolve(import.meta.dirname, '..')
const release = join(root, 'release')
const appDir = join(release, 'app')
const prayDir = join(release, 'resources', 'pray')

const desktopPackage = JSON.parse(readFileSync(join(root, 'desktop', 'package.json'), 'utf8')) as { version: string }
const version = desktopPackage.version
// 태그로 돈 CI 면 태그와 버전이 같아야 한다 (v0.2.0 태그인데 package.json 이 0.1.0 이면 업데이트가 영영 안 잡힌다)
const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined
if (tag && tag !== `v${version}`) throw new Error(`태그 ${tag} 와 desktop/package.json 버전 ${version} 이 다르다`)
if (!existsSync(join(root, 'web', 'dist', 'index.html'))) throw new Error('web/dist 가 없다. npm run build 를 먼저 한다')
const electronVersion = (JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')) as { version: string }).version

rmSync(release, { recursive: true, force: true })
mkdirSync(appDir, { recursive: true })
mkdirSync(prayDir, { recursive: true })

// ESM 묶음 안에서 CommonJS 의존성(express 등)이 require 를 쓸 수 있게
const requireBanner = "import { createRequire as __prayCreateRequire } from 'node:module'; const require = __prayCreateRequire(import.meta.url);"
await bundle({
  entryPoints: {
    host: join(root, 'host', 'src', 'index.ts'),
    server: join(root, 'server', 'src', 'index.ts'),
    workspaceSearchWorker: join(root, 'server', 'src', 'workspaceSearchWorker.ts'),
    ttsWorker: join(root, 'server', 'src', 'ttsWorker.ts'),
    mcp: join(root, 'mcp', 'src', 'index.ts'),
  },
  outdir: prayDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['node-pty', 'onnxruntime-node'],
  banner: { js: requireBanner },
  logLevel: 'warning',
})

// node-pty: 실행에 필요한 것만 (lib + win32-x64 prebuild. N-API 라 Electron node 에서도 다시 빌드하지 않고 돈다)
const ptySource = join(root, 'node_modules', 'node-pty')
const ptyTarget = join(prayDir, 'node_modules', 'node-pty')
cpSync(join(ptySource, 'package.json'), join(ptyTarget, 'package.json'))
cpSync(join(ptySource, 'lib'), join(ptyTarget, 'lib'), { recursive: true })
cpSync(join(ptySource, 'prebuilds', 'win32-x64'), join(ptyTarget, 'prebuilds', 'win32-x64'), { recursive: true })

// onnxruntime-node (PC 목소리 워커만 쓴다): JS 와 win32-x64 바이너리만. 바이너리를 ../bin/napi-v6/<플랫폼>/<arch> 에서 찾아 묶지 못한다.
// DirectML.dll·dxcompiler.dll 은 CPU 만 쓰므로 뺀다 (없는 채로 워커가 도는 것을 확인했다)
const ortSource = join(root, 'node_modules', 'onnxruntime-node')
const ortTarget = join(prayDir, 'node_modules', 'onnxruntime-node')
cpSync(join(ortSource, 'package.json'), join(ortTarget, 'package.json'))
cpSync(join(ortSource, 'dist'), join(ortTarget, 'dist'), { recursive: true })
for (const file of ['onnxruntime_binding.node', 'onnxruntime.dll']) {
  cpSync(join(ortSource, 'bin', 'napi-v6', 'win32', 'x64', file), join(ortTarget, 'bin', 'napi-v6', 'win32', 'x64', file))
}
const ortCommonSource = join(root, 'node_modules', 'onnxruntime-common')
const ortCommonTarget = join(prayDir, 'node_modules', 'onnxruntime-common')
cpSync(join(ortCommonSource, 'package.json'), join(ortCommonTarget, 'package.json'))
cpSync(join(ortCommonSource, 'dist'), join(ortCommonTarget, 'dist'), { recursive: true })

await bundle({
  entryPoints: [join(root, 'desktop', 'src', 'main.ts')],
  outfile: join(appDir, 'main.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  logLevel: 'warning',
})
writeFileSync(
  join(appDir, 'package.json'),
  // name 이 oneClick 사용자 설치 폴더 이름이 된다 (productName 이 아니다). '@pray/desktop' 이면 Programs\@praydesktop
  JSON.stringify({ name: 'pray', productName: 'Pray', version, description: 'Pray tray app', author: 'interrobang-dev', main: 'main.js' }, null, 2),
)
mkdirSync(join(appDir, 'build'), { recursive: true })
writeFileSync(join(appDir, 'build', 'icon.ico'), appIconIco())

await buildApp({
  projectDir: appDir,
  targets: Platform.WINDOWS.createTarget('nsis', 1 /* x64 */),
  publish: 'never', // 올리기는 release.yml. latest.yml 은 아래 publish 설정으로 그대로 만들어진다
  config: {
    appId: 'pray', // 알림 ID(app.setAppUserModelId('pray'))와 같게 — 시작 메뉴 바로가기의 AUMID 가 된다
    productName: 'Pray',
    electronVersion,
    npmRebuild: false,
    asar: true,
    files: ['main.js', 'package.json'],
    directories: { output: join(release, 'dist'), buildResources: 'build' },
    extraResources: [
      // electron-builder 는 extraResources 안의 node_modules 를 기본으로 뺀다 — node-pty 는 따로, 들어갈 자리를 to 로 준다
      { from: prayDir, to: 'pray', filter: ['*.mjs'] },
      { from: ptyTarget, to: 'pray/node_modules/node-pty' },
      { from: ortTarget, to: 'pray/node_modules/onnxruntime-node' },
      { from: ortCommonTarget, to: 'pray/node_modules/onnxruntime-common' },
      { from: join(root, 'web', 'dist'), to: 'web' },
      { from: join(root, 'mod'), to: 'mod', filter: ['**/*', '!tests/**', '!.claude-plugin/types/**'] },
    ],
    win: { target: 'nsis', icon: 'build/icon.ico' },
    nsis: {
      oneClick: true,
      perMachine: false,
      artifactName: 'Pray-Setup-${version}.${ext}',
      shortcutName: 'Pray',
      deleteAppDataOnUninstall: false,
    },
    publish: [{ provider: 'github', owner: 'interrobang-dev', repo: 'pray', releaseType: 'release' }],
  },
})
console.log(`release/dist/Pray-Setup-${version}.exe`)
