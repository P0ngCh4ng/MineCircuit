/* global onEvent, java -- KubeJS が用意する */
// 流しの水の使われ方を調べる KubeJS のスクリプト（CB-SINK。docs/cooking-for-blockheads.md「ゲームと比べる」）。
// 検証用のサーバーの kubejs/server_scripts/ に置き、kubejs/config/common.properties を disableClassFilter=true にして動かす。結果はログの SINK の行。
// 設定の sinkRequiresWater を true と false にして、2 回動かす。
;(function () {
  var rows = [[0, 500], [4, 3000], [8, 16000]], ticks = 0
  onEvent('server.tick', function (event) {
    ticks++
    var server = event.server
    if (ticks === 20) server.runCommandSilent('forceload add 0 0 31 31')
    if (ticks === 60) rows.forEach(function (r) {
      server.runCommandSilent('setblock ' + r[0] + ' 100 0 cookingforblockheads:cooking_table')
      server.runCommandSilent('setblock ' + r[0] + ' 100 1 cookingforblockheads:sink{FluidTank:{Fluid:"minecraft:water",Amount:' + r[1] + '}}')
    })
    if (ticks !== 80) return
    var Kitchen = java('net.blay09.mods.cookingforblockheads.KitchenMultiBlock')
    var Inventory = java('net.minecraft.class_1661')
    var ArrayList = java('java.util.ArrayList')
    rows.forEach(function (r) {
      var block = server.getOverworld().getBlock(r[0], 100, 0)
      var sink = server.getOverworld().getBlock(r[0], 100, 1)
      var k = Kitchen.buildFromLocation(block.entity.getLevel ? block.entity.getLevel() : block.level.minecraftLevel, block.pos)
      var list = k.getItemProviders(new Inventory(null))
      var p = null
      for (var i = 0; i < list.size(); i++) if (String(list.get(i).getClass().getName()).indexOf('Sink') >= 0) p = list.get(i)
      var n = 0
      while (n < 20 && String(p.useItemStack(0, 1, false, new ArrayList(), false)).indexOf('water_bucket') >= 0) n++
      console.info('SINK start ' + r[1] + ' used ' + n + ' left ' + sink.entityData)
    })
    console.info('KITCHEN-DONE')
  })
})()
