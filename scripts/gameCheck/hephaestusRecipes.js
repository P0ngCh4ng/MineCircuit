/* global Item, onEvent -- KubeJS が用意する */
// ゲームが読み終えた Hephaestus のレシピを、KubeJS 1802 のログに1行ずつ書き出すスクリプト（docs/hephaestus.md「ゲームと比べる」）。
// 行の形：HEPH <ID>|kind=<種類>|<項目>=<値>|…。物・液体の候補は名前順に「/」でつなぐ。
;(function () {
  function ids(stacks, name) {
    var out = []
    for (var k = 0; k < stacks.length; k++) {
      var s = name(stacks[k])
      if (out.indexOf(s) < 0) out.push(s)
    }
    return out.sort().join('/')
  }
  function list(java) {
    var out = []
    java.forEach(function (x) {
      out.push(x)
    })
    return out
  }
  var item = function (stack) { return String(Item.of(stack).id) }
  var fluidId = function (stack) { return String(stack.getFluid().builtInRegistryHolder().key().location()) }
  var fluid = function (stack) { return fluidId(stack) + '*' + stack.getAmount() }
  // 液体の候補は、量も書く
  var needs = function (stacks) { return ids(list(stacks), fluid) }
  onEvent('server.load', function (event) {
    var n = 0
    event.server.minecraftServer.getRecipeManager().getRecipes().forEach(function (r) {
      var kind = String(r.getType())
      var line = null
      if (/melting$/.test(kind) && typeof r.getInput === 'function' && typeof r.getTime === 'function') {
        var outputs = list(r.getOutputWithByproducts()).map(function (l) { return fluid(l.get(0)) })
        line = 'kind=melting|items=' + ids(r.getInput().getItems(), item) + '|fluid=' + fluid(r.getOutput()) + '|outputs=' + outputs.join(',') + '|temperature=' + r.getTemperature() + '|time=' + r.getTime() + '|rate=' + (typeof r.getOreType === 'function' ? String(r.getOreType()).toLowerCase() : 'null')
      } else if (/alloy/.test(kind) && typeof r.getDisplayInputs === 'function') {
        line = 'kind=alloy|inputs=' + list(r.getDisplayInputs()).map(needs).join(',') + '|fluid=' + fluid(r.getOutput()) + '|temperature=' + r.getTemperature()
      } else if (/fuel/.test(kind) && typeof r.getDuration === 'function') {
        line = 'kind=fuel|inputs=' + needs(r.getInputs()) + '|time=' + r.getDuration() + '|temperature=' + r.getTemperature()
      } else if (/casting/.test(kind) && typeof r.getFluids === 'function' && typeof r.getCast === 'function' && typeof r.hasCast === 'function' && typeof r.getRecipes !== 'function') {
        line = 'kind=' + (/basin/.test(kind) ? 'basin' : 'table') + '|items=' + (r.hasCast() ? ids(r.getCast().getItems(), item) : '') + '|inputs=' + needs(r.getFluids()) + '|result=' + item(r.getOutput()) + '*' + r.getOutput().getCount() + '|consumed=' + r.isConsumed() + '|switch=' + r.switchSlots()
      }
      if (line === null) return
      n++
      console.info('HEPH ' + r.getId() + '|' + line)
    })
    console.info('HEPH-END ' + n)
  })
})()
