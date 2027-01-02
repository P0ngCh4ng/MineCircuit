/* global Java, onEvent, ServerEvents, MINECIRCUIT_BLOCKS -- KubeJS と ae2.mjs が用意する */
// AE2 のネットワークの節を1つずつ KubeJS のログに書き出すスクリプト。ae2.mjs がサーバーの server_scripts/ に置く（KubeJS 1802 と 2001）。
// 目印のブロック（0,90,0 のダイヤモンドブロック）が置かれたときに、1回だけ書き出す。
// 行の形：NODE <x>,<y>,<z>|<面。ケーブルは cable、ブロックは block>|<外側の節か>|<ネットワークの番号>|<使っているチャンネル>|<動いているか>|<待機の消費>
//         GRID <番号>|<使っているチャンネルの合計>|<チャンネルの消費>|<待機の消費の合計>|<コントローラーの状態>
;(function () {
  var done = false
  // 置いてあるブロックの ID と、ブロックエンティティを読む関数を、KubeJS の版ごとに渡す
  function tick(idAt, entityAt, sides) {
    if (done) return
    if (idAt(0, 90, 0) !== 'minecraft:diamond_block') return
    done = true
    var grids = []
    function gridNumber(grid) {
      for (var i = 0; i < grids.length; i++) if (grids[i] === grid || grids[i].equals(grid)) return i
      grids.push(grid)
      return grids.length - 1
    }
    function write(pos, place, outer, node) {
      if (node === null || node === undefined) {
        console.info('NODE ' + pos.join(',') + '|' + place + '|' + outer + '|none')
        return
      }
      console.info(
        'NODE ' + [pos.join(','), place, outer, gridNumber(node.getGrid()), node.getUsedChannels(), node.isActive(), node.getIdlePowerUsage()].join('|'),
      )
    }
    MINECIRCUIT_BLOCKS.forEach(function (pos) {
      try {
        var be = entityAt(pos[0], pos[1], pos[2])
        if (be === null) {
          console.info('NODE ' + pos.join(',') + '|block|false|missing')
          return
        }
        if (!be.getCableBus) {
          write(pos, 'block', false, be.getGridNode())
          return
        }
        var center = be.getPart(null)
        if (center !== null) write(pos, 'cable', false, center.getGridNode())
        ;['down', 'up', 'north', 'south', 'west', 'east'].forEach(function (d) {
          var part = be.getPart(sides[d] || d)
          if (part === null) return
          write(pos, d, false, part.getGridNode())
          var outer = part.getExternalFacingNode()
          if (outer !== null) write(pos, d, true, outer)
        })
      } catch (e) {
        console.info('NODE ' + pos.join(',') + '|block|false|error ' + e)
      }
    })
    grids.forEach(function (grid, i) {
      var energy = grid.getEnergyService()
      var path = grid.getPathingService()
      console.info('GRID ' + [i, path.getUsedChannels(), energy.getChannelPowerUsage(), energy.getIdlePowerUsage(), path.getControllerState()].join('|'))
    })
    console.info('AE2-DONE')
  }
  if (typeof ServerEvents === 'undefined') {
    onEvent('server.tick', function (event) {
      var level = event.server.getOverworld()
      tick(function (x, y, z) { return String(level.getBlock(x, y, z).id) }, function (x, y, z) { return level.getBlock(x, y, z).entity }, {})
    })
  } else {
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos')
    var Direction = Java.loadClass('net.minecraft.core.Direction')
    var sides = { down: Direction.DOWN, up: Direction.UP, north: Direction.NORTH, south: Direction.SOUTH, west: Direction.WEST, east: Direction.EAST }
    ServerEvents.tick(function (event) {
      var level = event.server.overworld()
      tick(function (x, y, z) { return String(level.getBlock(new BlockPos(x, y, z)).id) }, function (x, y, z) { return level.getBlockEntity(new BlockPos(x, y, z)) }, sides)
    })
  }
})()
