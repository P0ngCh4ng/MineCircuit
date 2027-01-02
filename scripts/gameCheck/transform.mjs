// ブロック状態の回転・反転を、ゲームと比べる（docs/create-verification.md「回転・反転をゲームと比べる」）。
//
//   node scripts/gameCheck/transform.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>
//
// - サーバーのフォルダ：setup.mjs が用意したもの。書き出しのフォルダ：tests/verification/transformExport.test.ts が書き出したもの。
// - ストラクチャーブロックで、回転 4 通り × 反転 3 通りに置き、アプリが予想した状態になったかを、同じ tick のうちに調べる。
// - 1つだけで置くと、ゲームがまわりを見て別の状態に直すブロックがある（ドアの上半分など）。
//   石や相手のブロックを添えた置き方も作り、どの置き方でも残らない状態は、比べられないものとして分ける。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/transform.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
/** 1.18.2 では、Create が 9 分ほど、アドオンが 15 分ほどかかる。違いが多いと、もっとかかる */
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 3_000_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const minor = Number(setup.minecraft.split('.')[1])
const modern = minor >= 21
/** 書き出したファイルの組。状態が多いと、いくつかに分かれている（transform.json、transform-2.json …） */
const sheets = readdirSync(resolve(dataArg)).filter((f) => /^transform(-\d+)?\.json$/.test(f)).map((f) => join(resolve(dataArg), f.slice(0, -'.json'.length)))

/** ゲームと違うと分かっていて、そのままにするもの。id のブロックの違いのうち、版（before は、1.<数> より前の Minecraft）・回し方・状態（state）・置き方（how）が合うもの */
const NO_ROTATE = 'ゲームは向きを変えない（rotate・mirror がない）。アプリは向きも回す'
const RAIL_180 = '1.18.2 の本体の不具合。まっすぐなレールを 180° 回すと、90° 回った向きになる。アプリは向きを保つ'
const BELL = '1.21 より前のゲームは向きを変えない（本体の鐘に rotate・mirror がない。1.21.1 では変わる）。アプリは向きも回す'
const PORTAL = 'ゲームはポータルの線路の向き（te・tn・ts・tw）を変えない。回した先にポータルがないので、線路は消える。アプリは、ポータルと一緒に線路の向きも回す'
const PILLAR = 'ゲームは、柱を回してもつながりの名前（north など）を変えず、次の tick に柱の列を見てつなぎ直す。アプリは、つながりも回す'
const GIRDER = '横に並べた縦の桁どうしのつながりは、ゲームでは x の向きだけ残り、z の向きは消える（回さずに置いても同じ）。アプリは、つながりをそのまま回す。桁の先をつないだ置き方では違いがない'
const GIRDER_TURN = 'Create の回し方の不具合で、90° 回すと z のつながりが元のまま残る（GirderBlock.rotate）。ふつうは、置いたあとの形の直しで消えるので比べていない。形の直しが遅れる Modpack（Desolate Planet）では残って見える。アプリは、つながりをそのまま回す'
const SCAFFOLD = '足場の bottom は、まわりの支えで決まり、向きによらない。形の直しが遅れる Modpack（Desolate Planet）では、調べる時によって変わる'
const KNOWN = [
  { id: 'create:metal_girder', rotation: 'CLOCKWISE_90', reason: GIRDER_TURN, how: /^(alone|floor|held1)$/ },
  { id: 'create:metal_girder', rotation: 'COUNTERCLOCKWISE_90', reason: GIRDER_TURN, how: /^(alone|floor|held1)$/ },
  { id: 'create:andesite_scaffolding', how: 'alone', reason: SCAFFOLD },
  { id: 'create:metal_girder', how: 'held0', reason: GIRDER },
  { id: /^create:\w+_pillar$/, how: /^held\d$/, reason: PILLAR },
  { id: 'create:track', state: /shape=t[ensw]\b/, reason: PORTAL },
  { id: 'create:basin', reason: 'ゲームは向きを変えない（BasinBlock に rotate・mirror がない）。アプリは、できた物の出る先が変わらないように向きも回す' },
  ...['createbigcannons:autocannon_ammo_container', 'createbigcannons:creative_autocannon_ammo_container', 'createbigcannons:cannon_carriage', 'createaddition:barbed_wire', 'createaddition:tesla_coil', 'custommachinery:custom_machine_block'].map((id) => ({ id, reason: NO_ROTATE })),
  { id: 'create:crushing_wheel_controller', reason: `${NO_ROTATE}。回さないと、粉砕ホイールの並びと合わなくなる` },
  { id: 'create:water_wheel_structure', reason: `${NO_ROTATE}。回さないと、大きい水車の中心を指さなくなる` },
  { id: 'create:minecart_anchor', reason: NO_ROTATE },
  { id: 'create_connected:inventory_bridge', reason: `${NO_ROTATE}。回さないと、両側の入れ物から外れる` },
  { id: 'create:haunted_bell', before: 21, reason: BELL },
  { id: 'create:peculiar_bell', before: 21, reason: BELL },
  { id: 'create:controller_rail', before: 20, rotation: 'CLOCKWISE_180', reason: RAIL_180 },
  { id: 'create:cart_assembler', before: 20, rotation: 'CLOCKWISE_180', reason: RAIL_180 },
]
const isId = (k, state) => (typeof k.id === 'string' ? k.id === state.split('[')[0] : k.id.test(state.split('[')[0]))
const isKnown = (state, how, c) => KNOWN.some((k) => isId(k, state) && (!k.before || minor < k.before) && (!k.rotation || k.rotation === c.rotation) && (!k.state || k.state.test(state)) && (!k.how || (k.how instanceof RegExp ? k.how.test(how) : k.how === how)))

/** 1つの関数で調べる状態の数。関数の1行でも読めないとその関数は全部動かないので、小さく分ける */
const PER_FUNCTION = 200
const Y = -50
/** 1つの組み合わせのあと、置いた範囲がメモリから下りるのを待つ時間。待たずに続けると、状態が多いときにメモリが足りなくなる */
const UNLOAD_WAIT_MS = 5000
/** 1つの組を、サーバーを起動して比べる。組ごとに起動し直すのは、置いた数が増えるとメモリが足りなくなるため */
async function runSheet(sheet) {
  const data = JSON.parse(readFileSync(`${sheet}.json`, 'utf8'))
  /** 組み合わせどうしの間。どの向きに回しても重ならない */
  const SPACING = 2 * Math.max(data.size[0], data.size[2]) + 32

  /** 置いた位置。ストラクチャーは、角を中心に、先に反転し、次に回す */
  function placed([x, y, z], c, k) {
    let [a, b] = [c.mirror === 'FRONT_BACK' ? -x : x, c.mirror === 'LEFT_RIGHT' ? -z : z]
    const turns = { NONE: 0, CLOCKWISE_90: 1, CLOCKWISE_180: 2, COUNTERCLOCKWISE_90: 3 }[c.rotation]
    for (let i = 0; i < turns; i++) [a, b] = [-b, a]
    return [k * SPACING + a, Y + y, b]
  }

  rmSync(join(server, WORLD), { recursive: true, force: true })
  writeVoidWorld(join(server, WORLD))
  const pack = join(server, WORLD, 'datapacks', 'rigs')
  const root = join(pack, 'data', 'rigs')
  const structures = join(root, modern ? 'structure' : 'structures')
  const functions = join(root, modern ? 'function' : 'functions')
  mkdirSync(structures, { recursive: true })
  mkdirSync(functions, { recursive: true })
  writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
  copyFileSync(`${sheet}.nbt`, join(structures, 'transform.nbt'))
  const parts = Math.ceil(data.states.length / PER_FUNCTION)
  data.cases.forEach((c, k) => {
    const x = k * SPACING
    // 置いたのと同じ tick に全部を調べる。あとの tick では、まわりを見て壊れるブロックがある
    const run = [
      `setblock ${x} ${Y - 2} 0 minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:transform",posX:0,posY:2,posZ:0,rotation:"${c.rotation}",mirror:"${c.mirror}",integrity:1.0f,ignoreEntities:1b}`,
      `setblock ${x + 1} ${Y - 2} 0 minecraft:redstone_block`,
      ...Array.from({ length: parts }, (_, n) => `function rigs:check${k}_${n}`),
    ]
    writeFileSync(join(functions, `run${k}.mcfunction`), run.join('\n'))
    for (let n = 0; n < parts; n++) {
      const lines = data.positions.slice(n * PER_FUNCTION, (n + 1) * PER_FUNCTION).map((p, j) => {
        const i = n * PER_FUNCTION + j
        return `execute unless block ${placed(p, c, k).join(' ')} ${c.expected[i]} run say minecircuit-miss-${k}-${i}-`
      })
      writeFileSync(join(functions, `check${k}_${n}.mcfunction`), [...lines, `say minecircuit-checked-${k}-${n}-`].join('\n'))
    }
  })
  writeFileSync(
    join(server, 'server.properties'),
    [
      `level-name=${WORLD}`,
      'level-type=flat',
      'generator-settings={"layers":[],"biome":"minecraft:the_void"}',
      'generate-structures=false',
      'online-mode=false',
      'server-ip=127.0.0.1',
      `server-port=${process.env.GAME_PORT ?? 25565}`,
      'max-tick-time=-1',
      // 1.21.1 は、続けて起きる隣の更新を 100 万回で打ち切る。打ち切ると、直るはずの状態が残ることがある
      'max-chained-neighbor-updates=-1',
      'view-distance=2',
      'simulation-distance=2',
    ].join('\n') + '\n',
  )

  const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
  const log = []
  const waiters = new Set()
  createInterface({ input: child.stdout }).on('line', (line) => {
    log.push(line)
    for (const w of waiters) if (w.test(line)) w.done()
  })
  const exited = new Promise((r) => child.on('exit', (code) => r(code)))
  const killer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
  const send = (cmd) => child.stdin.write(cmd + '\n')
  /** test に合う行が出るまで待つ。サーバーが先に終わったら失敗にする */
  function waitLine(test) {
    const w = { test }
    const line = new Promise((r) => (w.done = r))
    waiters.add(w)
    return Promise.race([line, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
  }

  /** 同じブロックの、とりうる状態（一覧にあるもの） */
  const sameBlock = Map.groupBy([...new Set(data.states)], (s) => s.split('[')[0])

  try {
    await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
    send('gamerule maxCommandChainLength 1000000')
    send('gamerule randomTickSpeed 0')
    const differ = []
    const known = []
    const kept = new Set()
    /** 回さずに置いて、そのまま残った状態 */
    let survives = new Set()
    let compared = 0
    for (const [k, c] of data.cases.entries()) {
      const far = placed([data.size[0] - 1, 0, data.size[2] - 1], c, k)
      const x = k * SPACING
      const range = `${Math.min(x, far[0])} ${Math.min(0, far[2])} ${Math.max(x + 1, far[0])} ${Math.max(0, far[2])}`
      const from = log.length
      const finish = async (mark) => {
        send(`say minecircuit-${mark}-${k}-`)
        await waitLine((l) => l.includes(`minecircuit-${mark}-${k}-`))
        return log.slice(from).join('\n')
      }
      send(`forceload add ${range}`)
      send(`function rigs:run${k}`)
      const text = await finish('end')
      const checked = new Set([...text.matchAll(/minecircuit-checked-\d+-(\d+)-/g)].map((m) => Number(m[1])))
      if (checked.size < parts) throw new Error(`調べる命令が動かなかった所があります：${c.mirror}・${c.rotation} の ${parts} か所のうち ${parts - checked.size} か所`)
      const misses = new Set([...text.matchAll(/minecircuit-miss-\d+-(\d+)-/g)].map((m) => Number(m[1])))
      if (k === 0) survives = new Set(data.states.flatMap((s, i) => (misses.has(i) ? [] : [`${data.how[i]} ${s}`])))
      else {
        const wrong = []
        c.expected.forEach((e, i) => {
          // 回す前か、回した先の状態が、同じ置き方で残るものを比べる。回す前だけが残るときは、回した先の計算が違うか、ゲームが向きで扱いを変えている
          if (survives.has(`${data.how[i]} ${e}`) || survives.has(`${data.how[i]} ${data.states[i]}`)) {
            kept.add(e)
            compared++
            if (misses.has(i)) wrong.push(i)
          }
        })
        // 違ったものは、もう一度置いて、ゲームでどの状態になったかを調べる。命令をまとめて送り、同じ tick のうちに終わらせる
        if (wrong.length > 0) {
          const lines = [`setblock ${x + 1} ${Y - 2} 0 minecraft:air`, `setblock ${x + 1} ${Y - 2} 0 minecraft:redstone_block`]
          for (const i of wrong) {
            sameBlock.get(data.states[i].split('[')[0]).forEach((s, n) => lines.push(`execute if block ${placed(data.positions[i], c, k).join(' ')} ${s} run say minecircuit-is-${i}-${n}-`))
          }
          send(lines.join('\n'))
          const found = new Map([...(await finish('is')).matchAll(/minecircuit-is-(\d+)-(\d+)-/g)].map((m) => [Number(m[1]), Number(m[2])]))
          for (const i of wrong) {
            const n = found.get(i)
            // 支えなしで置いたものが消えるのは、向きの計算と関係がない
            if (n === undefined && data.how[i] === 'alone') {
              kept.delete(c.expected[i])
              compared--
              continue
            }
            const actual = n === undefined ? null : sameBlock.get(data.states[i].split('[')[0])[n]
            ;(isKnown(data.states[i], data.how[i], c) ? known : differ).push({ how: data.how[i], rotation: c.rotation, mirror: c.mirror, state: data.states[i], expected: c.expected[i], actual })
          }
        }
      }
      // 次の組み合わせが遅くならないよう、置いたものを動かさない。置いた範囲をメモリから下ろすまで、少し待つ
      send(`forceload remove ${range}`)
      await new Promise((r) => setTimeout(r, UNLOAD_WAIT_MS))
    }
    return { states: [...new Set(data.states)], kept, compared, differ, known }
  } catch (e) {
    throw new Error(`${e}\n${log.filter((l) => !l.includes('minecircuit-')).slice(-40).join('\n')}`, { cause: e })
  } finally {
    if (child.exitCode === null) send('stop')
    await serverEnd(child, exited)
    clearTimeout(killer)
  }
}

try {
  const results = []
  for (const sheet of sheets) results.push(await runSheet(sheet))
  const cases = JSON.parse(readFileSync(`${sheets[0]}.json`, 'utf8')).cases.length
  const compared = results.reduce((n, r) => n + r.compared, 0)
  const differ = results.flatMap((r) => r.differ)
  const known = results.flatMap((r) => r.known)
  const states = results.flatMap((r) => r.states)
  const unstable = results.flatMap((r) => r.states.filter((s) => !r.kept.has(s))).sort()
  writeFileSync(resolve(reportArg), JSON.stringify({ states: states.length, compared, differ, known, unstable }, null, 1))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  console.log(`状態 ${states.length} 個を ${cases - 1} 通りに回し、${compared} 回比べた。違い ${differ.length} 個`)
  for (const d of differ.slice(0, 40)) console.log(`- ${d.state} を ${d.mirror}・${d.rotation}：計算は ${d.expected}、ゲームは ${d.actual ?? '一覧にない状態'}`)
  for (const { id, reason } of KNOWN) {
    const n = known.filter((d) => isId({ id }, d.state)).length
    if (n > 0) console.log(`分かっている違い ${id} ${n} 個：${reason}`)
  }
  console.log(`置いても残らないので比べていない状態 ${unstable.length} 個`)
  if (differ.length > 0) process.exitCode = 1
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 2
}
