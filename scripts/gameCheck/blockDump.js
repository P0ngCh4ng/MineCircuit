/* global java, Java, onEvent, ServerEvents, MINECIRCUIT_NAMESPACES -- KubeJS と blockDump.mjs が用意する */
// ゲームの登録にあるブロックを、KubeJS のログに1行ずつ書き出すスクリプト。blockDump.mjs がサーバーの server_scripts/ に置く。
// 行の形：BLOCK <ID>|<プロパティ=値/値;…>|<ブロックエンティティの種類>|<置き換えられるか>
//         STATE <ID>|<プロパティ=値,…>|item=<面>;fluid=<面>;energy=<面>;solid=<面>
//         SLOTS <ID>|<枠の数>（Minecraft の入れ物（Container）の枠の数。なければ、1.18.2 では Fabric の口が見せる枠の数。枠が 0 個なら、口があっても物は入らない）
// 面は頭文字（d・u・n・s・w・e）。item・fluid・energy は物・液体・電気の口がある面、solid は当たり判定がすき間なく覆う面。状態ごとに1つずつ置いて調べる。
// 1.18.2 の電気の口は、KubeJS が Mod のクラスを読ませないので調べない（energy を書かない）。
// KubeJS 1802・2001・2101 のどれでも動くように書く。
;(function () {
  function dump(level, blocks, entities, load, replaceable, ports, countViews) {
    var BlockPos = load('net.minecraft.core.BlockPos')
    var Block = load('net.minecraft.world.level.block.Block')
    var directions = load('net.minecraft.core.Direction').values()
    var pos = new BlockPos(8, 100, 8)
    var n = 0
    function faces(has) {
      var out = ''
      directions.forEach(function (d) {
        if (has(d)) out += String(d.getName()).charAt(0)
      })
      return out
    }
    blocks.keySet().forEach(function (key) {
      if (MINECIRCUIT_NAMESPACES.indexOf(String(key.getNamespace())) < 0) return
      var block = blocks.get(key)
      var properties = block.getStateDefinition().getProperties()
      var props = []
      properties.forEach(function (p) {
        var values = []
        p.getPossibleValues().forEach(function (v) {
          values.push(String(p.getName(v)))
        })
        props.push(p.getName() + '=' + values.join('/'))
      })
      var type = ''
      var slots = -1
      block.getStateDefinition().getPossibleStates().forEach(function (state) {
        level.setBlock(pos, state, 18)
        var be = level.getBlockEntity(pos)
        if (be !== null) type = String(entities.getKey(be.getType()))
        if (be !== null && typeof be.getContainerSize === 'function') slots = Math.max(slots, Number(be.getContainerSize()))
        else if (be !== null && countViews) slots = Math.max(slots, countViews(pos, directions))
        var found = ports.map(function (port) {
          return port[0] + '=' + faces(function (d) { return port[1](pos, d) !== null })
        })
        var shape = state.getCollisionShape(level, pos)
        found.push('solid=' + faces(function (d) { return Block.isFaceFull(shape, d) }))
        var values = []
        properties.forEach(function (p) {
          values.push(p.getName() + '=' + p.getName(state.getValue(p)))
        })
        console.info('STATE ' + key + '|' + values.join(',') + '|' + found.join(';'))
        // 中身のない生データのまま消すと落ちるブロックがある（0.5.1 の lectern_controller）。生データを先に外す
        level.removeBlockEntity(pos)
        level.removeBlock(pos, false)
      })
      if (slots >= 0) console.info('SLOTS ' + key + '|' + slots)
      console.info('BLOCK ' + key + '|' + props.join(';') + '|' + type + '|' + replaceable(block.defaultBlockState()))
      n++
    })
    console.info('BLOCKS ' + n)
  }
  if (typeof ServerEvents === 'undefined') {
    onEvent('server.load', function (event) {
      var level = event.server.minecraftServer.overworld()
      var Registry = java('net.minecraft.core.Registry')
      var transfer = 'net.fabricmc.fabric.api.transfer.v1.'
      var items = java(transfer + 'item.ItemStorage').SIDED
      var Transaction = java(transfer + 'transaction.Transaction')
      var fluids = java(transfer + 'fluid.FluidStorage').SIDED
      dump(level, Registry.BLOCK, Registry.BLOCK_ENTITY_TYPE, function (name) { return java(name) }, function (state) { return state.getMaterial().isReplaceable() }, [
        ['item', function (pos, d) { return items.find(level, pos, d) }],
        ['fluid', function (pos, d) { return fluids.find(level, pos, d) }],
      ], function (pos, directions) {
        // どの面から見た枠がいちばん多いか。口がなければ -1
        var most = -1
        directions.forEach(function (d) {
          var storage = items.find(level, pos, d)
          if (storage === null) return
          var transaction = Transaction.openOuter()
          var n = 0
          for (var it = storage.iterator(transaction); it.hasNext(); it.next()) n++
          transaction.abort()
          transaction.close()
          most = Math.max(most, n)
        })
        return most
      })
    })
  } else {
    ServerEvents.loaded(function (event) {
      var level = event.server.overworld()
      var Registries = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries')
      // 1.20.1 の Forge は、口をブロックエンティティに聞く
      var forge = Java.tryLoadClass('net.minecraftforge.common.capabilities.ForgeCapabilities')
      var port = function (name, type) {
        if (forge) {
          var old = { ItemHandler: forge.ITEM_HANDLER, FluidHandler: forge.FLUID_HANDLER, EnergyStorage: forge.ENERGY }[type]
          return [name, function (pos, d) {
            var be = level.getBlockEntity(pos)
            return be !== null && be.getCapability(old, d).isPresent() ? be : null
          }]
        }
        var capability = Java.loadClass('net.neoforged.neoforge.capabilities.Capabilities$' + type).BLOCK
        return [name, function (pos, d) { return level.getCapability(capability, pos, d) }]
      }
      dump(level, Registries.BLOCK, Registries.BLOCK_ENTITY_TYPE, function (name) { return Java.loadClass(name) }, function (state) { return state.canBeReplaced() }, [
        port('item', 'ItemHandler'),
        port('fluid', 'FluidHandler'),
        port('energy', 'EnergyStorage'),
      ])
    })
  }
})()
