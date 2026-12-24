import { useEffect, useState } from 'react'

/** 미디어 쿼리 일치 여부. 창 폭이 바뀌면 따라간다 */
export function useMediaQuery(query: string): boolean {
  const [isMatched, setIsMatched] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const onChange = () => setIsMatched(list.matches)
    onChange()
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return isMatched
}
