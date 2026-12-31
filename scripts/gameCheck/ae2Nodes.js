/* global onEvent, MINECIRCUIT_BLOCKS -- KubeJS と ae2.mjs が用意する */
// AE2 のネットワークの節を1つずつ KubeJS のログに書き出すスクリプト。ae2.mjs がサーバーの server_scripts/ に置く（1.18.2 だけ）。
// 目印のブロック（0,90,0 のダイヤモンドブロック）が置かれたときに、1回だけ書き出す。
// 行の形：NODE <x>,<y>,<z>|<面。ケーブルは cable、ブロックは block>|<外側の節か>|<ネットワークの番号>|<使っているチャンネル>|<動いているか>|<待機の消費>
//         GRID <番号>|<使っているチャンネルの合計>|<チャンネルの消費>|<待機の消費の合計>|<コントローラーの状態>
;(function () {
  var done = false
  onEvent('server.tick', function (event) {
    if (done) return
    var mark = event.server.getOverworld().getBlock(0, 90, 0)
    if (String(mark.id) !== 'minecraft:diamond_block') return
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
        var be = event.server.getOverworld().getBlock(pos[0], pos[1], pos[2]).entity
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
          var part = be.getPart(d)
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
  })
})()
