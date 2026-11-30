// 안드로이드 앱을 이 PC 에서 빌드해(debug 키) GitHub 릴리스 `android` 에 올린다: npm run android:release [-- --dry-run]
// 앱은 이 릴리스의 latest.json 을 보고 새 버전을 안다 (android AppUpdates.kt). 데스크톱 릴리스(v*)와 따로인 고정 태그다.
// 반드시 prerelease + --latest=false — Latest 가 되면 데스크톱 electron-updater 가 이 릴리스에서 latest.yml 을 찾다 깨진다.
// 순서: 빌드 → 릴리스 확인(없으면 만들기) → 올라간 versionCode 확인 → APK → latest.json 은 맨 마지막(올리다 멈춰도 앱이 없는 파일을 받지 않게)
// --dry-run: 빌드와 판정까지만 하고 GitHub 에 쓰지 않는다
import { execSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO = 'interrobang-dev/pray'
const TAG = 'android'
const DEFAULT_JAVA_HOME = 'C:\\Programs\\jdk-21.0.13.1+2'

const unknownArgs = process.argv.slice(2).filter((arg) => arg !== '--dry-run')
if (unknownArgs.length > 0) throw new Error(`모르는 인자: ${unknownArgs.join(' ')}`)
const isDryRun = process.argv.includes('--dry-run')

const root = resolve(import.meta.dirname, '..')
const apkDir = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug')

function gh(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync('gh', args, { encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}

function ghOrThrow(...args: string[]): string {
  const result = gh(...args)
  if (result.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} 실패: ${result.stderr}`)
  return result.stdout
}

// 1) 빌드
execSync('android\\gradlew.bat -p android assembleDebug', {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, JAVA_HOME: process.env.JAVA_HOME || DEFAULT_JAVA_HOME },
})
const metadata = JSON.parse(readFileSync(join(apkDir, 'output-metadata.json'), 'utf8')) as {
  elements: { versionCode: number; versionName: string; outputFile: string }[]
}
if (metadata.elements.length !== 1) throw new Error(`output-metadata.json 의 APK 가 하나가 아니다 (${metadata.elements.length}개)`)
const { versionCode, versionName, outputFile } = metadata.elements[0]
// 앱(AppUpdate.kt)이 받는 꼴
if (!Number.isInteger(versionCode) || !/^[0-9A-Za-z.]{1,32}$/.test(versionName)) throw new Error(`앱이 받지 못하는 버전: ${versionCode} / ${versionName}`)
const apkName = `Pray-${versionName}.apk`
console.log(`빌드: versionCode ${versionCode}, ${apkName}`)

// 2) 릴리스와 올라간 버전
const view = gh('release', 'view', TAG, '--repo', REPO, '--json', 'isPrerelease,isDraft,assets')
const hasRelease = view.status === 0
if (!hasRelease && !view.stderr.includes('release not found')) throw new Error(`릴리스 확인 실패: ${view.stderr}`)
if (hasRelease) {
  const release = JSON.parse(view.stdout) as { isPrerelease: boolean; isDraft: boolean; assets: { name: string }[] }
  if (!release.isPrerelease || release.isDraft) throw new Error(`릴리스 ${TAG} 가 공개된 prerelease 가 아니다. GitHub 에서 고친 뒤 다시 한다`)
  if (release.assets.some((asset) => asset.name === 'latest.json')) {
    const latest = JSON.parse(ghOrThrow('release', 'download', TAG, '--repo', REPO, '--pattern', 'latest.json', '--output', '-')) as {
      versionCode: number
      file: string
    }
    if (!Number.isInteger(latest.versionCode)) throw new Error('올라간 latest.json 의 versionCode 를 읽을 수 없다')
    console.log(`올라간 것: versionCode ${latest.versionCode}, ${latest.file}`)
    if (latest.versionCode >= versionCode) throw new Error(`올라간 versionCode ${latest.versionCode} 가 같거나 크다. build.gradle.kts 의 versionCode 를 올린다`)
    // 같은 이름으로 덮으면 latest.json 을 바꾸기 전까지 옛 버전을 받는 앱이 다른 APK 를 받는다
    if (latest.file === apkName) throw new Error(`${apkName} 은 이미 올라가 있다. build.gradle.kts 의 versionName 도 올린다`)
  }
}

if (isDryRun) {
  console.log(`--dry-run: 올리지 않았다. 할 일: ${hasRelease ? '' : `릴리스 ${TAG} 만들기(prerelease, latest 아님) → `}${apkName} → latest.json`)
  process.exit(0)
}

// 3) 올리기
if (!hasRelease) {
  ghOrThrow('release', 'create', TAG, '--repo', REPO, '--prerelease', '--latest=false', '--title', 'Android app', '--notes', 'Pray for Android. Updated by npm run android:release.')
}
const uploadDir = join(root, 'android', 'app', 'build', 'upload')
mkdirSync(uploadDir, { recursive: true })
const apkPath = join(uploadDir, apkName)
copyFileSync(join(apkDir, outputFile), apkPath)
// --clobber: APK 까지 올리고 멈춘 것을 다시 할 때 (latest.json 이 가리키는 파일은 위에서 걸렀다)
ghOrThrow('release', 'upload', TAG, apkPath, '--repo', REPO, '--clobber')
const latestPath = join(uploadDir, 'latest.json')
writeFileSync(latestPath, JSON.stringify({ versionCode, versionName, file: apkName }))
ghOrThrow('release', 'upload', TAG, latestPath, '--repo', REPO, '--clobber')
console.log(`올림: https://github.com/${REPO}/releases/tag/${TAG} (${apkName})`)
