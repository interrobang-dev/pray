// shot.mjs 가 띄운 Chrome 을 임시 프로필 경로로 찾는다 (관리자 권한이면 처음 PID 가 사라져 PID 로는 못 찾는다)
import { spawnSync } from 'node:child_process'

// 명령줄의 --user-data-dir 값이 정확히 이 폴더인가 (따옴표는 있어도 없어도 된다. 앞부분만 같은 폴더는 아니다)
export function usesProfile(commandLine, profileDir) {
  if (!commandLine || !profileDir) return false
  const values = commandLine.matchAll(/\s(?:"--user-data-dir=([^"]*)"|--user-data-dir=(?:"([^"]*)"|(\S*)))/g)
  return [...values].some((m) => (m[1] ?? m[2] ?? m[3]).toLowerCase() === profileDir.toLowerCase())
}

// 이 프로필을 쓰는 chrome.exe PID 들
export function chromePidsOfProfile(profileDir) {
  const script =
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Select-Object ProcessId,CommandLine)"
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) {
    console.error(`warning: could not list Chrome processes: ${r.error?.message ?? r.stderr}`)
    return []
  }
  return JSON.parse(r.stdout || '[]')
    .filter((p) => usesProfile(p.CommandLine, profileDir))
    .map((p) => p.ProcessId)
}
