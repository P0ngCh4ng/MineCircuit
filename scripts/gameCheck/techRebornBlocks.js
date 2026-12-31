/* global onEvent, MINECIRCUIT_DEVICES, MINECIRCUIT_CABLES -- KubeJS と techReborn.mjs が用意する */
// TechReborn のブロックの値を1つずつ KubeJS のログに書き出すスクリプト。techReborn.mjs がサーバーの server_scripts/ に置く（1.18.2 だけ）。
// 目印のブロック（0,90,0 のダイヤモンドブロック）が置かれてから SETTLE tick 待ち、WINDOW tick の間の動きを数えて、1回だけ書き出す。
// 行の形：DEV <x>,<y>,<z>|<ためられる量>|<面ごとの入力の上限>|<面ごとの出力の上限>|<形ができているか>|<熱>|<レシピ>|<要る tick>|<1 tick の電気>|<始めの量>|<終わりの量>|<進んだ tick の数>|<電気を出す面か>
//         ITEMS <x>,<y>,<z>|<中の物の生データ>
//         CABLES <x>,<y>,<z>|<始めの量>|<終わりの量>
;(function () {
  var SETTLE = 240
  var WINDOW = 200
  var FACES = ['down', 'up', 'north', 'south', 'west', 'east']
  var devices = MINECIRCUIT_DEVICES
  var cables = MINECIRCUIT_CABLES
  var tick = -1
  var rows = null
  var wires = null

  function progress(be) {
    if (be.crafter) return be.crafter.currentTickTime
    if (be.getCookTime) return be.getCookTime()
    if (be.getBurnTime && be.balanceSlot !== undefined) return be.getBurnTime()
    if (be.maxProgress !== undefined) return be.progress
    return 0
  }
  /** 動かしているレシピを覚える。測り終える前に材料がなくなる機械があるので、最後に動かしていたものを残す */
  function remember(row) {
    var be = row.be
    if (be.crafter) {
      var current = be.crafter.currentRecipe
      if (!current) return
      row.recipe = String(current.getId())
      row.needed = be.crafter.currentNeededTicks
      row.power = be.crafter.getEuPerTick(current.getPower())
    } else if (be.getCookTimeTotal && be.getCookTimeTotal() > 0) row.needed = be.getCookTimeTotal()
  }
  function cableEnergy(level, pos) {
    var data = level.getBlock(pos[0], pos[1], pos[2]).entityData
    return data === null ? 0 : Number(data.energy)
  }
  function write(level, row) {
    var be = row.be
    var fields = [
      row.pos.join(','),
      be.getMaxStoredPower(),
      FACES.map(function (f) { return be.getMaxInput(f) }).join(','),
      FACES.map(function (f) { return be.getMaxOutput(f) }).join(','),
      // player_detector は向きを持たないので、形を調べるとゲームが例外を出す
      row.id === 'techreborn:player_detector' ? '' : be.isMultiblockValid(),
      be.getHeat ? be.getHeat() : '',
      row.recipe,
      row.needed,
      row.power,
      row.start,
      be.getStored(),
      row.ran,
      // adjustable_su は、出さない面でも出力の上限を返す
      FACES.map(function (f) { return !be.getMaxConfigOutput || be.canProvideEnergy(f) ? 1 : 0 }).join(','),
    ]
    console.info('DEV ' + fields.join('|'))
    if (be.getCookTime || be.balanceSlot !== undefined) console.info('ITEMS ' + row.pos.join(',') + '|' + level.getBlock(row.pos[0], row.pos[1], row.pos[2]).entityData)
  }
  onEvent('server.tick', function (event) {
    var level = event.server.getOverworld()
    if (tick < 0) {
      if (String(level.getBlock(0, 90, 0).id) === 'minecraft:diamond_block') tick = 0
      return
    }
    tick++
    if (tick === 1) {
      rows = []
      devices.forEach(function (pos) {
        var be = level.getBlock(pos[0], pos[1], pos[2]).entity
        if (be === null || !be.getStored) console.info('DEV ' + pos.join(',') + '|missing ' + level.getBlock(pos[0], pos[1], pos[2]).id)
        else rows.push({ pos: pos, id: String(level.getBlock(pos[0], pos[1], pos[2]).id), be: be, start: 0, last: 0, ran: 0, recipe: '', needed: '', power: '' })
      })
    }
    if (tick % 10 === 1) rows.forEach(remember)
    if (tick === SETTLE) {
      rows.forEach(function (row) {
        row.start = row.be.getStored()
        row.last = progress(row.be)
      })
      wires = cables.map(function (pos) { return cableEnergy(level, pos) })
    } else if (tick > SETTLE && tick <= SETTLE + WINDOW) {
      rows.forEach(function (row) {
        var now = progress(row.be)
        if (now !== row.last && now > 0) row.ran++
        row.last = now
      })
    }
    if (tick !== SETTLE + WINDOW) return
    rows.forEach(function (row) {
      try {
        write(level, row)
      } catch (e) {
        console.info('DEV ' + row.pos.join(',') + '|error ' + e)
      }
    })
    cables.forEach(function (pos, i) { console.info('CABLES ' + pos.join(',') + '|' + wires[i] + '|' + cableEnergy(level, pos)) })
    console.info('TECHREBORN-DONE')
  })
})()
