import { describe, expect, it } from 'vitest'
import { LatestLoader } from './screenFrame'

function setup() {
  const pending: { resolve: (value: string) => void; reject: (error: Error) => void }[] = []
  const values: (string | null)[] = []
  const discarded: string[] = []
  const loader = new LatestLoader<string>(
    () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    (value) => values.push(value),
    (value) => discarded.push(value),
  )
  const flush = () => new Promise((resolve) => setTimeout(resolve))
  return { loader, pending, values, discarded, flush }
}

describe('LatestLoader', () => {
  it('받는 사이 여러 번 바뀌면 끝난 뒤 한 번만 더 받는다', async () => {
    const { loader, pending, values, flush } = setup()
    loader.want('1')
    loader.want('1')
    loader.want('2')
    loader.want('3')
    expect(pending).toHaveLength(1)
    pending[0].resolve('a')
    await flush()
    expect(pending).toHaveLength(2)
    pending[1].resolve('b')
    await flush()
    expect(pending).toHaveLength(2)
    expect(values).toEqual(['a', 'b'])
  })

  it('비우면 바로 알리고, 받던 그림은 다음 조작이 시작됐어도 버린다', async () => {
    const { loader, pending, values, discarded, flush } = setup()
    loader.want('1')
    loader.want(null)
    expect(values).toEqual([null])
    loader.want('2')
    pending[0].resolve('old')
    await flush()
    expect(discarded).toEqual(['old'])
    pending[1].resolve('new')
    await flush()
    expect(values).toEqual([null, 'new'])
  })

  it('못 받으면 앞 그림을 두고, 다음 번호에 다시 받는다', async () => {
    const { loader, pending, values, flush } = setup()
    loader.want('1')
    pending[0].reject(new Error('404'))
    await flush()
    expect(pending).toHaveLength(1)
    expect(values).toEqual([])
    loader.want('2')
    pending[1].resolve('b')
    await flush()
    expect(values).toEqual(['b'])
  })
})
