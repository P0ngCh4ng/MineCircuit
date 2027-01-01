// 画面側から計算の Worker を使う。CalcBackend の形にして CalcScheduler に渡す。

import { toSnapshot } from '../calc/blueprintSnapshot'
import type { CalcModpack } from '../calc/calcPlugin'
import type { Blueprint } from '../domain/blueprint'
import type { RecipeBook } from '../io/modpack/recipes'
import type { CalcBackend, CalcRequest } from '../calc/calcScheduler'
import type { PluginOutcome } from '../calc/pluginRegistry'
import type { FromCalcWorker, PackInfo, ToCalcWorker } from './calcProtocol'

/** Worker の、ここで使う部分だけ。テストでは Worker の代わりを渡す */
export interface CalcWorkerPort {
  postMessage(message: ToCalcWorker): void
  addEventListener(type: 'message', listener: (e: MessageEvent<FromCalcWorker>) => void): void
  addEventListener(type: 'error', listener: (e: ErrorEvent) => void): void
  terminate?(): void
}

export class WorkerCalcBackend implements CalcBackend {
  private nextRequestId = 1
  /** Modpack のオブジェクトごとの番号（PackInfo.packKey）。Worker はこれでレシピとタグを覚える */
  private readonly packKeys = new WeakMap<CalcModpack, number>()
  private nextPackKey = 1
  private readonly pending = new Map<
    number,
    { resolve: (o: PluginOutcome[]) => void; reject: (e: Error) => void; pack: CalcModpack | null }
  >()

  constructor(private readonly port: CalcWorkerPort) {
    port.addEventListener('message', (e: MessageEvent<FromCalcWorker>) => this.receive(e.data))
    port.addEventListener('error', (e: ErrorEvent) => {
      const error = new Error(e.message || 'Worker が止まりました')
      for (const p of this.pending.values()) p.reject(error)
      this.pending.clear()
    })
  }

  run(request: CalcRequest): Promise<PluginOutcome[]> {
    const requestId = this.nextRequestId++
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject, pack: request.pack })
      this.port.postMessage({
        type: 'run',
        requestId,
        blueprint: toSnapshot(request.blueprint),
        ports: request.ports.map((p) => ({ ...p, pos: [p.pos[0], p.pos[1], p.pos[2]], params: { ...p.params } })),
        mode: request.mode,
        pack: request.pack ? packInfo(request, request.pack, this.packKey(request.pack)) : null,
      })
    })
  }

  private packKey(pack: CalcModpack): number {
    let key = this.packKeys.get(pack)
    if (key === undefined) {
      key = this.nextPackKey++
      this.packKeys.set(pack, key)
    }
    return key
  }

  dispose(): void {
    this.port.terminate?.()
    const error = new Error('計算を止めました')
    for (const p of this.pending.values()) p.reject(error)
    this.pending.clear()
  }

  private receive(message: FromCalcWorker): void {
    switch (message.type) {
      case 'result':
      case 'failed': {
        const p = this.pending.get(message.requestId)
        if (!p) return
        this.pending.delete(message.requestId)
        if (message.type === 'result') p.resolve(message.outcomes)
        else p.reject(new Error(message.message))
        break
      }
      case 'config':
        void this.answerConfig(message.requestId, message.callId, message.path)
        break
      case 'list':
        void this.answerList(message.requestId, message.callId, message.path)
        break
      case 'recipes':
        void this.answerRecipes(message.requestId, message.callId)
        break
    }
  }

  private async answerConfig(requestId: number, callId: number, path: string): Promise<void> {
    const pack = this.pending.get(requestId)?.pack ?? null
    try {
      const text = pack ? await pack.config(path) : null
      this.port.postMessage({ type: 'config-reply', callId, text })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.port.postMessage({ type: 'config-reply', callId, text: null, error })
    }
  }

  private async answerList(requestId: number, callId: number, path: string): Promise<void> {
    const pack = this.pending.get(requestId)?.pack ?? null
    try {
      const entries = pack?.list ? await pack.list(path) : []
      this.port.postMessage({ type: 'list-reply', callId, entries: [...entries] })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.port.postMessage({ type: 'list-reply', callId, entries: [], error })
    }
  }

  private async answerRecipes(requestId: number, callId: number): Promise<void> {
    const pack = this.pending.get(requestId)?.pack ?? null
    try {
      const book = pack?.recipeBook ? await pack.recipeBook() : emptyRecipeBook()
      // structured clone で送れる素のデータにする
      const plain: RecipeBook = {
        recipes: book.recipes.map((r) => ({
          ...r,
          items: [...r.items],
          tags: [...r.tags],
          results: r.results.map((x) => ({ ...x })),
        })),
        scriptsChangeRecipes: book.scriptsChangeRecipes,
        ...(book.scripts ? { scripts: book.scripts } : {}),
        itemTags: Object.fromEntries(Object.entries(book.itemTags).map(([tag, items]) => [tag, [...items]])),
        ...(book.fluidTags ? { fluidTags: Object.fromEntries(Object.entries(book.fluidTags).map(([tag, f]) => [tag, [...f]])) } : {}),
        ...(book.blockTags ? { blockTags: Object.fromEntries(Object.entries(book.blockTags).map(([tag, b]) => [tag, [...b]])) } : {}),
        ...(book.tagOwners ? { tagOwners: [...book.tagOwners] } : {}),
        // レシピの一覧の順（TP-RECIPE-ORDER）とデータパック（TP-RECIPE-DATAPACKS。#334）
        ...(book.order ? { order: { ...book.order, ...(book.order.ids ? { ids: [...book.order.ids] } : {}) } } : {}),
        ...(book.dataPacks
          ? { dataPacks: { ...book.dataPacks, packs: [...book.dataPacks.packs], skipped: [...book.dataPacks.skipped] } }
          : {}),
      }
      this.port.postMessage({ type: 'recipes-reply', callId, book: plain })
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.port.postMessage({ type: 'recipes-reply', callId, book: emptyRecipeBook(), error })
    }
  }
}

function emptyRecipeBook(): RecipeBook {
  return { recipes: [], scriptsChangeRecipes: false, itemTags: {} }
}

function packInfo(request: CalcRequest, pack: CalcModpack, packKey: number): PackInfo {
  const bp = request.blueprint
  return {
    namespaces: [...bp.namespaces].filter((ns) => pack.hasNamespace(ns)),
    packKey,
    ...(pack.modIds ? { mods: [...pack.modIds()] } : {}),
    ...(pack.modVersions ? { modVersions: pack.modVersions() } : {}),
    ...(pack.facesVertically ? { verticalFacing: [...blockIds(bp)].filter((id) => pack.facesVertically!(id)) } : {}),
  }
}

/** 設計図にあるブロックの ID */
function blockIds(bp: Blueprint): Set<string> {
  return new Set(bp.regions.flatMap((r) => r.palette.map((s) => s.id.toString())))
}

/** 計算の Worker を作る。Worker が使えない環境（テストなど）では null */
export function createCalcWorkerBackend(): WorkerCalcBackend | null {
  if (typeof Worker === 'undefined') return null
  const worker = new Worker(new URL('./calcWorker.ts', import.meta.url), { type: 'module' })
  return new WorkerCalcBackend(worker)
}
