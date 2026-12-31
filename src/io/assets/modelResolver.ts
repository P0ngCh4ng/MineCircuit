// ブロック状態から、描くモデル（要素とテクスチャ）を確定する（#82）。
// 1. blockstates（assets/<ns>/blockstates/<path>.json）の variants / multipart から使うモデルを選ぶ（blockStateSelector）
// 2. モデルの parent をたどり、テクスチャの変数（#side）と要素を確定する
//    OBJ のモデル（`"loader": "forge:obj"`）なら、.obj と .mtl を読んで三角形にする（objModel）
// 3. 描画のコードが部品のモデルを選ぶブロック（Create のベルトなど）は、表の部品を重ねる（partialModels）
// 4. 形がなく particle が液体のテクスチャ（…_still）なら、液体の箱にする（fluidModel）
// 5. ほかの形のないモデルは、particle のテクスチャを貼った箱にする（particleBoxModel。#215）
//    アイテムの絵が平らな1枚絵なら、その絵の板を立てる（itemSpriteModel。#223）
//    チェスト・シュルカーボックスは、本来の絵があれば、面ごとに切り出して貼った箱にする（chestModel・shulkerModel。#219・#221）
// 読むのは AssetReader だけ。jar をどう読むかは知らない。
// 結果はブロック状態ごと・モデルごとに覚えておき、同じものは2度読まない。

import type { BlockAppearance, ModelElement, ModelFace, ModelMesh, PlacedModel, ResolvedModel, TextureId } from '../../domain/blockModel'
import type { BlockState } from '../../domain/blockState'
import type { Direction } from '../../domain/direction'
import type { ResourceLocation } from '../../domain/resourceLocation'
import { parseLenientJson, type JsonValue } from '../modpack/jarScanner'
import type { AssetReader } from './assetTypes'
import { selectModels } from './blockStateSelector'
import { BUILTIN_CHEST_TEXTURES } from './builtinPartialModels'
import { chestAppearance, type EntityTextureAppearance } from './chestModel'
import { shulkerAppearance } from './shulkerModel'
import { itemModelCandidates, itemSpriteAppearance } from './itemSpriteModel'
import { builtinParentModel, UNDRAWABLE_BUILTIN_MODELS } from './builtinParentModels'
import { modelPath, parseModelJson, withNamespace, type ObjModelRef, type UnbakedElement, type UnbakedModel } from './modelJson'
import { objModelPath, parseMtl, parseObj, siblingPath, type ParsedObj } from './objModel'
import { fluidModel, isFluidTexture } from './fluidModel'
import { partialModelsFor } from './partialModels'
import { particleBoxModel } from './particleBoxModel'

/**
 * テクスチャの変数が決まらなかった面に使う ID（Minecraft と同じ名前）。
 * 資産にはないので、アトラスでは見つからないテクスチャ（紫と黒）になる
 */
export const MISSING_TEXTURE: TextureId = 'minecraft:missingno'

/** アイテムの平らな1枚絵のモデル */
const BUILTIN_GENERATED_MODEL = 'minecraft:builtin/generated'

/** ゲームの描画のコードで描くモデル。親がこれなら形のないモデルにする */
const BUILTIN_ENTITY_MODEL = 'minecraft:builtin/entity'

/** チェスト・シュルカーボックスの絵の大きさ（ピクセル） */
const ENTITY_TEXTURE_SIZE = 64

/** PNG の幅と高さ（IHDR）。PNG でなければ null */
function pngSize(bytes: Uint8Array): [number, number] | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return [view.getUint32(16), view.getUint32(20)]
}

/** 何もない見た目にするブロック。blockstates がなくても空にする */
const AIR_IDS: readonly string[] = ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']

/** 親をたどる深さの上限。これより深いものは循環とみなす */
const MAX_PARENT_DEPTH = 64

/** テクスチャの変数（#a → #b → ...）をたどる上限 */
const MAX_TEXTURE_HOPS = 32

type JsonFile = { readonly json: JsonValue } | 'missing' | 'invalid'

type RawModel = { readonly model: UnbakedModel } | 'missing' | 'invalid' | 'undrawable'

type ModelResult = { readonly model: ResolvedModel } | { readonly error: string }

/** OBJ を読んだ結果。materials は材質の名前 → テクスチャ（map_Kd） */
type ObjResult = { readonly obj: ParsedObj; readonly materials: Readonly<Record<string, string>> } | { readonly error: string }

/** ブロックの ID → blockstates のパス。create:shaft → assets/create/blockstates/shaft.json */
export function blockStatePath(id: ResourceLocation): string {
  return `assets/${id.namespace}/blockstates/${id.path}.json`
}

/**
 * ブロック状態 → 見た目。AppearanceProvider の中身として使う。
 * 見た目が分からないときは null を返し、理由を problems に書く（同じ内容は1回だけ）。
 */
export class ModelResolver {
  private readonly problemList: string[] = []
  private readonly problemSet = new Set<string>()
  private readonly byState = new Map<string, Promise<BlockAppearance | null>>()
  private readonly byModel = new Map<string, Promise<ModelResult>>()
  private readonly rawModels = new Map<string, Promise<RawModel>>()
  private readonly definitions = new Map<string, Promise<JsonFile>>()
  private readonly objs = new Map<string, Promise<ObjResult>>()
  /** モデルの ID → particle のテクスチャ（決まらなければ null）。形のないブロックの見た目に使う */
  private readonly particles = new Map<string, TextureId | null>()

  constructor(private readonly reader: AssetReader) {}

  /** これまでに見つかった問題（読めないファイル、決まらない変数など）。日本語で、そのまま画面に出せる */
  get problems(): readonly string[] {
    return this.problemList
  }

  /** 1つのブロック状態の見た目。分からなければ null */
  resolve(state: BlockState): Promise<BlockAppearance | null> {
    const key = state.key
    let p = this.byState.get(key)
    if (!p) {
      p = this.resolveState(state)
      this.byState.set(key, p)
    }
    return p
  }

  /** 複数のブロック状態の見た目。鍵は BlockState.key */
  async resolveAll(states: readonly BlockState[]): Promise<Record<string, BlockAppearance | null>> {
    const out: Record<string, BlockAppearance | null> = {}
    const results = await Promise.all(states.map((s) => this.resolve(s)))
    states.forEach((s, i) => {
      out[s.key] = results[i] ?? null
    })
    return out
  }

  /** モデル1つを、親をたどって確定する。描けなければ null（理由は problems） */
  async resolveModel(modelId: string): Promise<ResolvedModel | null> {
    const result = await this.bake(withNamespace(modelId))
    return 'model' in result ? result.model : null
  }

  private problem(message: string): void {
    if (this.problemSet.has(message)) return
    this.problemSet.add(message)
    this.problemList.push(message)
  }

  /** シュルカーボックス・チェストの見た目。絵（64 × 64 の PNG）がなければ null */
  private async entityTextureAppearance(state: BlockState): Promise<BlockAppearance | null> {
    const candidate: EntityTextureAppearance = shulkerAppearance(state) ?? chestAppearance(state, BUILTIN_CHEST_TEXTURES)
    return (await this.isEntityTexture(candidate.texturePath)) ? candidate.appearance : null
  }

  /**
   * ブロックのアイテムのモデルが平らな1枚絵（親が builtin/generated）なら、その絵（layer0）。
   * アイテムのモデルがない、平らでないなら null。問題には書かない（なければ particle の箱で描くだけ）
   */
  private async flatItemSprite(state: BlockState): Promise<TextureId | null> {
    for (const id of itemModelCandidates(state)) {
      const chain: UnbakedModel[] = []
      let current: string | null = id
      while (current !== null && current !== BUILTIN_GENERATED_MODEL && chain.length < MAX_PARENT_DEPTH) {
        const raw: RawModel = await this.loadRaw(current)
        if (typeof raw === 'string') break
        chain.push(raw.model)
        current = raw.model.parent
      }
      if (chain.length === 0) continue // このアイテムのモデルはない。次の候補へ
      if (current !== BUILTIN_GENERATED_MODEL) return null
      const textures: Record<string, string> = {}
      for (let i = chain.length - 1; i >= 0; i--) Object.assign(textures, chain[i]!.textures)
      return resolveTextureReference('#layer0', textures)
    }
    return null
  }

  /** そのパスに 64 × 64 の PNG があるか（読めなければ false） */
  private async isEntityTexture(path: string): Promise<boolean> {
    let bytes: Uint8Array | null
    try {
      bytes = await this.reader.readBytes(path)
    } catch {
      return false
    }
    const size = bytes ? pngSize(bytes) : null
    return size !== null && size[0] === ENTITY_TEXTURE_SIZE && size[1] === ENTITY_TEXTURE_SIZE
  }

  private async readJson(path: string): Promise<JsonFile> {
    let text: string | null
    try {
      text = await this.reader.readText(path)
    } catch (e) {
      this.problem(`${path} を読めませんでした（${e instanceof Error ? e.message : String(e)}）`)
      return 'invalid'
    }
    if (text === null) return 'missing'
    try {
      return { json: parseLenientJson(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as JsonValue }
    } catch {
      this.problem(`${path} は JSON として読めません。ファイルが壊れていないか確かめてください`)
      return 'invalid'
    }
  }

  private loadDefinition(id: ResourceLocation): Promise<JsonFile> {
    const key = id.toString()
    let p = this.definitions.get(key)
    if (!p) {
      const path = blockStatePath(id)
      p = this.readJson(path).then((file) => {
        if (file === 'missing') this.problem(`${key}: blockstates が見つかりません（${path}）。この Mod の jar が Modpack にあるか確かめてください`)
        return file
      })
      this.definitions.set(key, p)
    }
    return p
  }

  private async resolveState(state: BlockState): Promise<BlockAppearance | null> {
    const id = state.id.toString()
    if (AIR_IDS.includes(id)) return { parts: [] }
    const file = await this.loadDefinition(state.id)
    if (file === 'missing' || file === 'invalid') return null

    const key = state.key
    const selection = selectModels(file.json, state.properties)
    for (const note of selection.notes) this.problem(`${key}: ${note}`)
    if (selection.refs === null) return null

    const parts: PlacedModel[] = []
    const results = await Promise.all(selection.refs.map((ref) => this.bake(ref.model)))
    for (let i = 0; i < selection.refs.length; i++) {
      const ref = selection.refs[i]!
      const result = results[i]!
      if ('error' in result) return null // 理由はモデルの問題として書いてある
      parts.push({ model: result.model, x: ref.x, y: ref.y, uvlock: ref.uvlock })
    }
    // 部品のモデルは、読めなくてもほかの部分は描く（理由はモデルの問題として書いてある）
    const partials = partialModelsFor(state)
    const partialResults = await Promise.all(partials.map((p) => this.bake(withNamespace(p.model))))
    partials.forEach((p, i) => {
      const result = partialResults[i]!
      if ('model' in result) parts.push({ model: result.model, x: 0, y: 0, uvlock: false, matrix: p.matrix })
    })
    if (parts.every((p) => p.model.elements.length === 0 && p.model.meshes.length === 0)) {
      // 液体は、ゲームでは液体の描画のコードが描く。still のテクスチャで高さのある箱にする
      const particles = parts.map((p) => this.particles.get(p.model.id) ?? null).filter((t): t is TextureId => t !== null)
      const fluid = particles.find(isFluidTexture)
      if (fluid) return { parts: [{ model: fluidModel(id, fluid, state.properties.level), x: 0, y: 0, uvlock: false }] }
      // ゲームでは BlockEntityRenderer などのプログラムで描くブロック。形は持たず、
      // チェストとシュルカーボックスは本来の絵を面ごとに貼った箱、ほかは particle のテクスチャを貼った箱にする
      const entity = await this.entityTextureAppearance(state)
      if (entity) return entity
      // 看板など、アイテムの絵が平らな1枚絵なら、その絵の板を立てる
      const sprite = await this.flatItemSprite(state)
      if (sprite) return itemSpriteAppearance(state, sprite)
      const particle = particles[0]
      if (particle) return { parts: [{ model: particleBoxModel(id, particle), x: 0, y: 0, uvlock: false }] }
      this.problem(`${key}: モデルに描く要素も particle のテクスチャもありません（ゲームではプログラムで描くブロックです）`)
      return null
    }
    return { parts }
  }

  private loadRaw(id: string): Promise<RawModel> {
    let p = this.rawModels.get(id)
    if (!p) {
      p = this.readRaw(id)
      this.rawModels.set(id, p)
    }
    return p
  }

  private async readRaw(id: string): Promise<RawModel> {
    if (UNDRAWABLE_BUILTIN_MODELS.includes(id)) return 'undrawable'
    const path = modelPath(id)
    const file = await this.readJson(path)
    if (file === 'invalid') return 'invalid'
    if (file === 'missing') {
      // 利用者の資産になければ、よく使うバニラの親を内蔵の形で使う
      const builtin = builtinParentModel(id)
      return builtin ? { model: builtin } : 'missing'
    }
    const model = parseModelJson(file.json, (m) => this.problem(`モデル ${id}: ${m}`))
    if (!model) {
      this.problem(`モデル ${id}: 形が分かりません（${path}）`)
      return 'invalid'
    }
    return { model }
  }

  private bake(id: string): Promise<ModelResult> {
    let p = this.byModel.get(id)
    if (!p) {
      p = this.bakeModel(id).then((result) => {
        if ('error' in result) this.problem(result.error)
        return result
      })
      this.byModel.set(id, p)
    }
    return p
  }

  // 親をたどる。たどる途中の親を待つだけで、ほかのモデルの結果は待たない（循環しても止まらない）
  private async bakeModel(id: string): Promise<ModelResult> {
    const chain: UnbakedModel[] = []
    const visited: string[] = []
    let current: string | null = id
    while (current !== null) {
      if (visited.includes(current) || visited.length >= MAX_PARENT_DEPTH) {
        return { error: `モデル ${id}: 親モデルが循環しています（${[...visited, current].join(' → ')}）` }
      }
      visited.push(current)
      // builtin/entity はゲームの描画のコードで描くモデル。そこまでのテクスチャで形のないモデルにする（particle の箱になる。#217）
      if (current === BUILTIN_ENTITY_MODEL) break
      const raw: RawModel = await this.loadRaw(current)
      const via = current === id ? '' : `（${id} の親）`
      if (raw === 'undrawable') return { error: `モデル ${id}: ${current} はゲームのプログラムで描くモデルなので、描けません` }
      if (raw === 'missing') return { error: `モデル ${current}${via} が見つかりません（${modelPath(current)}）` }
      if (raw === 'invalid') return { error: `モデル ${current}${via} を読めません` }
      chain.push(raw.model)
      current = raw.model.parent
    }

    // 子が書いたものが優先。テクスチャの変数は根から順に上書きする
    const textures: Record<string, string> = {}
    for (let i = chain.length - 1; i >= 0; i--) Object.assign(textures, chain[i]!.textures)
    // 形は、一番子に近い「elements か OBJ を持つモデル」のものを使う
    const shape = chain.find((m) => m.elements !== null || m.obj !== null)
    const ambientOcclusion = chain.find((m) => m.ambientOcclusion !== null)?.ambientOcclusion ?? true

    const missing = new Set<string>()
    let baked: ModelElement[] = []
    let meshes: ModelMesh[] = []
    if (shape?.obj) {
      const result = await this.loadObj(shape.obj)
      if ('error' in result) return { error: `モデル ${id}: ${result.error}` }
      meshes = this.bakeMeshes(result, textures, missing)
    } else {
      baked = (shape?.elements ?? []).map((e) => this.bakeElement(e, textures, missing))
    }
    for (const ref of missing) this.problem(`モデル ${id}: テクスチャの変数 ${ref} が決まっていません`)
    this.particles.set(id, resolveTextureReference('#particle', textures))
    return { model: { id, elements: baked, meshes, ambientOcclusion } }
  }

  /** OBJ と、そこから読む MTL を読む。同じ OBJ は1回だけ読む */
  private loadObj(ref: ObjModelRef): Promise<ObjResult> {
    const key = `${ref.model}|${ref.flipV}`
    let p = this.objs.get(key)
    if (!p) {
      p = this.readObj(ref)
      this.objs.set(key, p)
    }
    return p
  }

  private async readObj(ref: ObjModelRef): Promise<ObjResult> {
    const path = objModelPath(ref.model)
    let text: string | null
    try {
      text = await this.reader.readText(path)
    } catch (e) {
      return { error: `${path} を読めませんでした（${e instanceof Error ? e.message : String(e)}）` }
    }
    if (text === null) return { error: `OBJ のファイルが見つかりません（${path}）` }
    const obj = parseObj(text, ref.flipV, (m) => this.problem(`${path}: ${m}`))
    if (obj.groups.length === 0) return { error: `${path} に描く面がありません` }
    const materials: Record<string, string> = {}
    for (const lib of obj.materialLibraries) {
      const mtlPath = siblingPath(path, lib)
      try {
        const mtl = await this.reader.readText(mtlPath)
        if (mtl === null) this.problem(`${path}: 材質のファイルが見つかりません（${mtlPath}）`)
        else Object.assign(materials, parseMtl(mtl))
      } catch (e) {
        this.problem(`${mtlPath} を読めませんでした（${e instanceof Error ? e.message : String(e)}）`)
      }
    }
    return { obj, materials }
  }

  /** OBJ の材質ごとの三角形に、テクスチャを決める。材質のテクスチャが決まらなければ missing にする */
  private bakeMeshes(
    result: { readonly obj: ParsedObj; readonly materials: Readonly<Record<string, string>> },
    textures: Readonly<Record<string, string>>,
    missing: Set<string>,
  ): ModelMesh[] {
    return result.obj.groups.map((g) => {
      const reference = g.material === null ? undefined : result.materials[g.material]
      let texture = reference === undefined ? null : resolveTextureReference(reference, textures)
      if (texture === null) {
        missing.add(reference ?? `（材質 ${g.material ?? 'なし'}）`)
        texture = MISSING_TEXTURE
      }
      return { texture, positions: g.positions, uvs: g.uvs, normals: g.normals }
    })
  }

  private bakeElement(element: UnbakedElement, textures: Readonly<Record<string, string>>, missing: Set<string>): ModelElement {
    const faces: Partial<Record<Direction, ModelFace>> = {}
    for (const [dir, face] of Object.entries(element.faces) as [Direction, NonNullable<UnbakedElement['faces'][Direction]>][]) {
      let texture = resolveTextureReference(face.texture, textures)
      if (texture === null) {
        missing.add(face.texture)
        texture = MISSING_TEXTURE
      }
      faces[dir] = { texture, uv: face.uv, rotation: face.rotation, cullface: face.cullface, tintIndex: face.tintIndex }
    }
    return { from: element.from, to: element.to, rotation: element.rotation, shade: element.shade, faces }
  }
}

/**
 * 面のテクスチャ（"#side"）を、変数をたどってテクスチャの ID にする。決まらなければ null。
 * "#" のない値も変数名として探し（Minecraft と同じ）、なければ ID（"create:block/x"）とみなす
 */
export function resolveTextureReference(reference: string, textures: Readonly<Record<string, string>>): TextureId | null {
  let current = reference
  for (let hop = 0; hop < MAX_TEXTURE_HOPS; hop++) {
    const isVariable = current.startsWith('#')
    const name = isVariable ? current.slice(1) : current
    const value = Object.hasOwn(textures, name) ? textures[name] : undefined
    if (value === undefined) {
      if (!isVariable && (name.includes(':') || name.includes('/'))) return withNamespace(name)
      return null
    }
    if (!value.startsWith('#')) return value
    current = value
  }
  return null // 変数が循環している
}
