/** 웹을 새로 빌드하면 첫 JS 이름(해시)이 바뀐다. 지금 화면과 서버의 index.html 이 같은 빌드인지 본다 (lazyPart.tsx) */

/** index.html 글의 첫 module script 주소. 없으면 null (Pray 화면이 아닌 응답) */
export function entryScriptOf(html: string): string | null {
  const tag = html.match(/<script\b[^>]*\btype="module"[^>]*>/g)?.find((found) => /\bsrc="/.test(found))
  return tag?.match(/\bsrc="([^"]+)"/)?.[1] ?? null
}

/** 서버에 지금 화면과 다른 빌드가 있는지. 서버에 못 닿거나 알 수 없으면 false (네트워크 실패로 본다) */
export async function isBuildReplaced(signal?: AbortSignal): Promise<boolean> {
  try {
    const current = document.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null
    const response = await fetch('/', { cache: 'no-store', signal })
    const latest = response.ok ? entryScriptOf(await response.text()) : null
    return current !== null && latest !== null && latest !== current
  } catch {
    return false
  }
}
