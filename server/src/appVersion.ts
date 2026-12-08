import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from '@pray/host/dataDir'
import { compareVersions, isVersion, type AppVersion } from '@pray/host/appVersion'

/**
 * 이 PC 의 Pray 버전·받아 둔 업데이트 (`/api/auth/me`·`/api/machines` 의 appVersion).
 * 버전은 트레이가 서버를 띄울 때 넘기는 환경변수 `PRAY_APP_VERSION`(app.getVersion())·`PRAY_APP_REPO`(저장소 실행이면 '1'),
 * 받아 둔 업데이트는 트레이가 electron-updater 의 update-downloaded 때 쓰는 `<설정 폴더>/app-update.json` `{ "version": "0.5.8" }`.
 * 트레이 없이 뜬 서버(작업 스케줄러·npm run dev)는 환경변수가 없어 null (모름)
 */

export const APP_UPDATE_FILE = 'app-update.json'

/** 순수: 환경변수와 업데이트 파일 내용(없으면 null)으로. 업데이트는 설치판이고 지금 버전보다 높을 때만 (적용 뒤 남은 옛 파일은 버린다) */
export function appVersionOf(env: NodeJS.ProcessEnv, updateFile: string | null): AppVersion | null {
  const version = env.PRAY_APP_VERSION
  if (!isVersion(version)) return null
  const isRepo = env.PRAY_APP_REPO === '1'
  let updateVersion: string | null = null
  if (!isRepo && updateFile !== null) {
    try {
      const parsed = (JSON.parse(updateFile.replace(/^﻿/, '')) as { version?: unknown } | null)?.version
      if (isVersion(parsed) && compareVersions(parsed, version) > 0) updateVersion = parsed
    } catch {
      // 깨진 파일은 업데이트 없음
    }
  }
  return { version, isRepo, updateVersion }
}

/** 지금 값. 파일은 부를 때마다 읽는다 (작은 파일이고 다른 PC 의 probe·화면 요청 때만 부른다) */
export function readAppVersion(env: NodeJS.ProcessEnv = process.env): AppVersion | null {
  if (!isVersion(env.PRAY_APP_VERSION)) return null
  let file: string | null = null
  try {
    file = readFileSync(join(dataDir(), APP_UPDATE_FILE), 'utf8')
  } catch {
    // 없음 = 받아 둔 업데이트 없음
  }
  return appVersionOf(env, file)
}
