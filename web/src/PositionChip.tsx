/** 이름 앞 작은 회색 역할 칩. 역할이 없으면 아무것도 그리지 않는다. 비서 세션은 강조색 칩 */
export function PositionChip({ position, isAssistant = false }: { position: string | null; isAssistant?: boolean }) {
  if (!position) return null
  return <span className={isAssistant ? 'position-chip assistant' : 'position-chip'}>{position}</span>
}
