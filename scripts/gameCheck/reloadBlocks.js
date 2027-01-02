/* global Java, ServerEvents, BlockPos -- KubeJS が用意する */
// 試験用。置いたブロックのブロックエンティティを、ワールドを開き直したときと同じに作り直す
const $MCBlockEntity = Java.loadClass('net.minecraft.world.level.block.entity.BlockEntity')
ServerEvents.commandRegistry(event => {
  const { commands: Commands, arguments: Arguments } = event
  const pos = Arguments.BLOCK_POS
  event.register(Commands.literal('minecircuit_reload').requires(s => s.hasPermission(2))
    .then(Commands.argument('from', pos.create(event)).then(Commands.argument('to', pos.create(event)).executes(ctx => {
      const level = ctx.source.level
      const a = pos.getResult(ctx, 'from'), b = pos.getResult(ctx, 'to')
      for (let y = a.y; y <= b.y; y++) for (let x = a.x; x <= b.x; x++) for (let z = a.z; z <= b.z; z++) {
        let p = new BlockPos(x, y, z)
        let be = level.getBlockEntity(p)
        if (!be) continue
        let tag = be.saveWithFullMetadata()
        level.removeBlockEntity(p)
        level.getChunkAt(p).addAndRegisterBlockEntity($MCBlockEntity.loadStatic(p, level.getBlockState(p), tag))
      }
      return 1
    }))))
})
