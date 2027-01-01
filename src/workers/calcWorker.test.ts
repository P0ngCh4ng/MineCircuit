import { describe, expect, it, vi } from 'vitest'
import { blueprintFixture } from '../../tests/fixtures/blueprintFixture'
import { NOOP_PLUGIN_ID, noopCalcPlugin } from '../../tests/fixtures/noopCalcPlugin'
import { toSnapshot } from '../calc/blueprintSnapshot'
import type { CalcModpack, CalcPlugin } from '../calc/calcPlugin'
import { resolved } from '../calc/provenance'
import { PluginRegistry } from '../calc/pluginRegistry'
import type { FromCalcWorker, ToCalcWorker } from './calcProtocol'
import { WorkerCalcBackend, type CalcWorkerPort } from './calcWorkerClient'
import { createCalcWorkerHost } from './calcWorkerHost'

/**
 * Worker の代わり。メッセージは structured clone で写し、非同期で届ける（本物の postMessage と同じ）。
 */
function fakeWorker(registry: PluginRegistry): CalcWorkerPort & { sent: ToCalcWorker[] } {
  const listeners: ((e: MessageEvent<FromCalcWorker>) => void)[] = []
  const host = createCalcWorkerHost(registry, (message) => {
    const copy = structuredClone(message)
    setTimeout(() => listeners.forEach((fn) => fn({ data: copy } as MessageEvent<FromCalcWorker>)), 0)
  })
  const sent: ToCalcWorker[] = []
  return {
    sent,
    postMessage(message) {
      sent.push(message)
      const copy = structuredClone(message)
      setTimeout(() => host.handle(copy), 0)
    },
    addEventListener(type: 'message' | 'error', fn: (e: never) => void) {
      if (type === 'message') listeners.push(fn as (e: MessageEvent<FromCalcWorker>) => void)
    },
  }
}

const bp = blueprintFixture()
  .place([0, 0, 0], 'create:shaft', { axis: 'x' })
  .place([1, 0, 0], 'minecraft:stone')
  .toBlueprint()

/** 受け取った見方（#243）を合計に出すプラグイン */
function modeEcho(seen: (string | undefined)[] = []): CalcPlugin {
  return {
    ...noopCalcPlugin(),
    run: async (_bp, ctx) => {
      seen.push(ctx.mode)
      return { summary: [{ label: '見方', value: resolved(ctx.mode ?? '', 'builtin') }], issues: [], assumptions: [] }
    },
  }
}

describe('計算の Worker', () => {
  it('設計図を写して送り、Worker の中のプラグインの結果を受け取る', async () => {
    const backend = new WorkerCalcBackend(fakeWorker(new PluginRegistry([noopCalcPlugin()])))
    const outcomes = await backend.run({
      blueprint: bp,
      pack: null,
      ports: [{ id: 'p1', pos: [0, 0, 0], pluginId: NOOP_PLUGIN_ID, kind: 'test-source', params: { amount: 1 } }],
    })
    expect(outcomes).toHaveLength(1)
    const o = outcomes[0]
    expect(o.status).toBe('ok')
    if (o.status !== 'ok') return
    expect(o.result.summary[0]).toEqual({ label: 'ブロック数', value: { value: '2', source: 'blueprint' } })
    expect(o.result.assumptions.map((a) => a.message)).toContain('仮の入出力 test-source を使った')
  })

  it('見方（#243）を Worker の中のプラグインに渡す', async () => {
    const seen: (string | undefined)[] = []
    const backend = new WorkerCalcBackend(fakeWorker(new PluginRegistry([modeEcho(seen)])))
    await backend.run({ blueprint: bp, pack: null, ports: [], mode: 'running' })
    await backend.run({ blueprint: bp, pack: null, ports: [] })
    expect(seen).toEqual(['running', 'saved'])
  })

  it('Worker の中から Modpack の設定ファイルを画面側に問い合わせる', async () => {
    const asked: string[] = []
    const pack: CalcModpack = {
      hasNamespace: (ns) => ns === 'create',
      config: async (path) => {
        asked.push(path)
        return '5'
      },
    }
    const worker = fakeWorker(new PluginRegistry([noopCalcPlugin()]))
    const outcomes = await new WorkerCalcBackend(worker).run({ blueprint: bp, pack, ports: [] })
    expect(asked).toEqual(['config/test.txt'])
    expect(outcomes[0].status === 'ok' && outcomes[0].result.summary[1].value).toEqual({ value: '5', source: 'modpack' })
    // 設計図に出てくる namespace のうち、Modpack にあるものだけを送る
    const run = worker.sent.find((m) => m.type === 'run')
    expect(run?.type === 'run' && run.pack).toEqual({ namespaces: ['create'], packKey: 1 })
  })

  it('Modpack の Mod の ID と、設計図のブロックのうち上下にも向くものを Worker に渡す', async () => {
    const seen: unknown[] = []
    const asking: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => {
        seen.push(ctx.pack?.modIds?.(), ctx.pack?.modVersions?.(), ctx.pack?.facesVertically?.([...bp.regions[0]!.palette][0]!.id.toString()), ctx.pack?.facesVertically?.('x:none'))
        return { summary: [], issues: [], assumptions: [] }
      },
    }
    const pack: CalcModpack = { hasNamespace: () => true, config: async () => null, modIds: () => ['create'], modVersions: () => ({ create: '0.5.1-i' }), facesVertically: () => true }
    const backend = new WorkerCalcBackend(fakeWorker(new PluginRegistry([asking])))
    await backend.run({ blueprint: bp, pack, ports: [] })
    await backend.run({ blueprint: bp, pack: { hasNamespace: () => true, config: async () => null }, ports: [] })
    expect(seen).toEqual([['create'], { create: '0.5.1-i' }, true, false, undefined, undefined, undefined, undefined])
  })

  it('Worker の中から Modpack のフォルダの一覧を画面側に問い合わせる', async () => {
    const asked: string[] = []
    const pack: CalcModpack = {
      hasNamespace: () => true,
      config: async () => null,
      list: async (dir) => {
        asked.push(dir)
        return ['World/']
      },
    }
    const listing: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => ({
        summary: [{ label: '一覧', value: resolved((await ctx.pack?.list?.('saves/'))?.join() ?? '', 'modpack') }],
        issues: [],
        assumptions: [],
      }),
    }
    const [o] = await new WorkerCalcBackend(fakeWorker(new PluginRegistry([listing]))).run({ blueprint: bp, pack, ports: [] })
    expect(asked).toEqual(['saves/'])
    expect(o.status === 'ok' && o.result.summary[0].value.value).toBe('World/')

    // list を持たない Modpack では空の一覧
    const noList: CalcModpack = { hasNamespace: () => true, config: async () => null }
    const [o2] = await new WorkerCalcBackend(fakeWorker(new PluginRegistry([listing]))).run({ blueprint: bp, pack: noList, ports: [] })
    expect(o2.status === 'ok' && o2.result.summary[0].value.value).toBe('')
  })

  it('設定ファイルを読めなかったら、そのプラグインの error になる', async () => {
    const pack: CalcModpack = {
      hasNamespace: () => false,
      config: async () => {
        throw new Error('読めません')
      },
    }
    const backend = new WorkerCalcBackend(fakeWorker(new PluginRegistry([noopCalcPlugin()])))
    const [o] = await backend.run({ blueprint: bp, pack, ports: [] })
    expect(o.status).toBe('error')
    expect(o.status === 'error' && o.message).toMatch(/読めません/)
  })

  it('Worker の中から Modpack のレシピを画面側に問い合わせる', async () => {
    let asked = 0
    const pack: CalcModpack = {
      hasNamespace: () => true,
      config: async () => null,
      recipeBook: async () => {
        asked++
        return {
          recipes: [
            {
              id: 'create:milling/wheat',
              type: 'create:milling',
              items: ['minecraft:wheat'],
              tags: [],
              duration: 150,
              results: [{ item: 'create:wheat_flour', count: 1, chance: 1 }],
            },
          ],
          scriptsChangeRecipes: true,
          itemTags: { 'forge:crops/wheat': ['minecraft:wheat'] },
        }
      },
    }
    const recipes: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => {
        const book = await ctx.pack?.recipeBook?.()
        const text = book
          ? `${book.recipes.map((r) => `${r.id}=${r.duration}>${r.results.map((x) => x.item).join('+')}`).join()}/${book.scriptsChangeRecipes}` +
            `/${Object.entries(book.itemTags).map(([tag, items]) => `${tag}=${items.join('+')}`).join()}`
          : ''
        return { summary: [{ label: 'レシピ', value: resolved(text, 'modpack') }], issues: [], assumptions: [] }
      },
    }
    const [o] = await new WorkerCalcBackend(fakeWorker(new PluginRegistry([recipes]))).run({ blueprint: bp, pack, ports: [] })
    expect(asked).toBe(1)
    expect(o.status === 'ok' && o.result.summary[0].value.value).toBe('create:milling/wheat=150>create:wheat_flour/true/forge:crops/wheat=minecraft:wheat')

    // recipeBook を持たない Modpack では空のレシピ
    const noRecipes: CalcModpack = { hasNamespace: () => true, config: async () => null }
    const [o2] = await new WorkerCalcBackend(fakeWorker(new PluginRegistry([recipes]))).run({ blueprint: bp, pack: noRecipes, ports: [] })
    expect(o2.status === 'ok' && o2.result.summary[0].value.value).toBe('/false/')
  })

  it('レシピを読めなかったら、そのプラグインの error になる', async () => {
    const pack: CalcModpack = {
      hasNamespace: () => true,
      config: async () => null,
      recipeBook: async () => {
        throw new Error('レシピを読めません')
      },
    }
    const recipes: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => {
        await ctx.pack?.recipeBook?.()
        return { summary: [], issues: [], assumptions: [] }
      },
    }
    const [o] = await new WorkerCalcBackend(fakeWorker(new PluginRegistry([recipes]))).run({ blueprint: bp, pack, ports: [] })
    expect(o.status === 'error' && o.message).toMatch(/レシピを読めません/)
  })

  it('同じ Modpack のレシピとタグは、Worker が覚えて1回だけ問い合わせる（#316）', async () => {
    const asked: string[] = []
    const packOf = (name: string): CalcModpack => ({
      hasNamespace: () => true,
      config: async () => null,
      recipeBook: async () => {
        asked.push(name)
        return {
          recipes: [],
          scriptsChangeRecipes: false,
          itemTags: {},
          blockTags: { 'create:fan_transparent': [`${name}:bars`] },
          fluidTags: { 'c:water': ['minecraft:water'] },
          tagOwners: ['create', 'minecraft'],
          // 順（TP-RECIPE-ORDER）とデータパック（TP-RECIPE-DATAPACKS）も渡す（#334）
          order: { minecraft: '1.21.1', kubejs: false, files: 1, ids: [`${name}:x`] },
          dataPacks: { world: 'W', worlds: 1, packs: ['file/p'], skipped: [] },
        }
      },
    })
    const plugin: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => {
        const book = await ctx.pack?.recipeBook?.()
        const text = `${book?.blockTags?.['create:fan_transparent']?.join()}/${book?.fluidTags?.['c:water']?.join()}/${book?.tagOwners?.join()}/${book?.order?.ids?.join()}/${book?.dataPacks?.packs.join()}`
        return { summary: [{ label: 'タグ', value: resolved(text, 'modpack') }], issues: [], assumptions: [] }
      },
    }
    const worker = fakeWorker(new PluginRegistry([plugin]))
    const backend = new WorkerCalcBackend(worker)
    const a = packOf('a')
    const value = (o: Awaited<ReturnType<typeof backend.run>>) => (o[0]?.status === 'ok' ? o[0].result.summary[0].value.value : null)
    expect(value(await backend.run({ blueprint: bp, pack: a, ports: [] }))).toBe('a:bars/minecraft:water/create,minecraft/a:x/file/p')
    expect(value(await backend.run({ blueprint: bp, pack: a, ports: [] }))).toBe('a:bars/minecraft:water/create,minecraft/a:x/file/p')
    expect(asked).toEqual(['a'])
    // Modpack が変われば問い合わせ直し、前のものは捨てる
    const b = packOf('b')
    expect(value(await backend.run({ blueprint: bp, pack: b, ports: [] }))).toBe('b:bars/minecraft:water/create,minecraft/b:x/file/p')
    expect(value(await backend.run({ blueprint: bp, pack: a, ports: [] }))).toBe('a:bars/minecraft:water/create,minecraft/a:x/file/p')
    expect(asked).toEqual(['a', 'b', 'a'])
    expect(worker.sent.filter((m) => m.type === 'recipes-reply')).toHaveLength(3)
  })

  it('読めなかったレシピは覚えず、次の計算で問い合わせ直す。packKey がなければ毎回問い合わせる', async () => {
    let calls = 0
    const pack: CalcModpack = {
      hasNamespace: () => true,
      config: async () => null,
      recipeBook: async () => {
        calls++
        if (calls === 1) throw new Error('まだ読めません')
        return { recipes: [], scriptsChangeRecipes: false, itemTags: {} }
      },
    }
    const plugin: CalcPlugin = {
      ...noopCalcPlugin(),
      run: async (_bp, ctx) => {
        await ctx.pack?.recipeBook?.()
        return { summary: [], issues: [], assumptions: [] }
      },
    }
    const backend = new WorkerCalcBackend(fakeWorker(new PluginRegistry([plugin])))
    const [o1] = await backend.run({ blueprint: bp, pack, ports: [] })
    expect(o1.status).toBe('error')
    const [o2] = await backend.run({ blueprint: bp, pack, ports: [] })
    expect(o2.status).toBe('ok')
    await backend.run({ blueprint: bp, pack, ports: [] })
    expect(calls).toBe(2)

    // packKey のない run（古い画面側）は覚えない
    const posted: FromCalcWorker[] = []
    const host = createCalcWorkerHost(new PluginRegistry([plugin]), (m) => {
      posted.push(m)
      if (m.type === 'recipes') host.handle({ type: 'recipes-reply', callId: m.callId, book: { recipes: [], scriptsChangeRecipes: false, itemTags: {} } })
    })
    const snapshot = toSnapshot(bp)
    for (const requestId of [1, 2]) host.handle({ type: 'run', requestId, blueprint: snapshot, ports: [], pack: { namespaces: [] } })
    await vi.waitFor(() => expect(posted.filter((m) => m.type === 'result')).toHaveLength(2))
    expect(posted.filter((m) => m.type === 'recipes')).toHaveLength(2)
  })
})
