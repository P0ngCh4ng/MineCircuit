/* global Item, onEvent, ServerEvents -- KubeJS が用意する */
// ゲームが読み終えたレシピの中身を、KubeJS のログに1行ずつ書き出すスクリプト。recipeContents.mjs がサーバーの server_scripts/ に置く。
// どのレシピも、ID と種類を「KIND <ID>|<種類>」と書く。種類は RecipeType を文字にしたもの（本体は smelting・crafting など）。Create のレシピは中身も書く。
// 行の形：RECIPE <ID>|type=<種類>|<項目>=<値>|…。持たない項目は書かない。物・液体の並びは「,」、材料の1マスの中の候補は「/」で区切る。
// KubeJS 1802 と 2101 の両方で動くように書く。Rhino 1802 は、catch で受けたエラーを作れずに止まるので、関数があるかを先に調べる。
// 値は文字をつなげて作る（Rhino の JSON.stringify は、Java の値と空の配列を正しく書けない）。
;(function () {
  function item(stack) {
    return String(Item.of(stack).id)
  }
  function each(list, separator, f) {
    var out = []
    list.forEach(function (x) {
      out.push(f(x))
    })
    return out.join(separator)
  }
  function ingredient(i) {
    var ids = []
    var stacks = typeof i.getItems === 'function' ? i.getItems() : i.getStackArray()
    for (var k = 0; k < stacks.length; k++) ids.push(item(stacks[k]))
    // 当てはまる物のない材料（空のタグ）は「-」
    return ids.length > 0 ? ids.join('/') : '-'
  }
  function fluid(stack) {
    return String(stack.getFluid().builtInRegistryHolder().key().location())
  }
  function output(o) {
    return item(o.getStack()) + '*' + o.getStack().getCount() + '@' + o.getChance()
  }
  // 項目の名前、レシピの関数の名前、その値を文字にする関数
  var FIELDS = [
    ['ingredients', 'getIngredients', function (v) { return each(v, ',', ingredient) }],
    ['time', 'getProcessingDuration', String],
    ['results', 'getRollableResults', function (v) { return each(v, ',', output) }],
    ['heat', 'getRequiredHeat', function (v) { return String(v).toLowerCase() }],
    ['fluids', 'getFluidIngredients', function (v) { return each(v, ',', FLUID_INGREDIENT) }],
    ['fluidResults', 'getFluidResults', function (v) { return each(v, ',', function (s) { return fluid(s) + '*' + s.getAmount() }) }],
    ['keepHeldItem', 'shouldKeepHeldItem', String],
    ['ingredient', 'getIngredient', ingredient],
    ['loops', 'getLoops', String],
    ['transitionalItem', 'getTransitionalItem', item],
    ['steps', 'getSequence', function (v) { return each(v, ',', function (s) { return String(s.getRecipe().getType()) }) }],
  ]
  function FLUID_INGREDIENT(f) {
    if (typeof f.getMatchingFluidStacks === 'function') return each(f.getMatchingFluidStacks(), '/', fluid) + '*' + f.getRequiredAmount()
    var ids = []
    var stacks = f.getFluids()
    for (var k = 0; k < stacks.length; k++) ids.push(fluid(stacks[k]))
    return ids.join('/') + '*' + f.amount()
  }
  function dump(recipes) {
    var n = 0
    recipes.forEach(function (r) {
      var modern = typeof r.value === 'function'
      var recipe = modern ? r.value() : r
      var type = String(recipe.getType())
      console.info('KIND ' + (modern ? r.id() : r.getId()) + '|' + type)
      // メカニカルクラフターは作業台と同じ形なので、並びを比べる道具では扱わない
      if (type.indexOf('create:') !== 0 || type === 'create:mechanical_crafting') return
      var line = 'RECIPE ' + (modern ? r.id() : r.getId()) + '|type=' + type
      FIELDS.forEach(function (f) {
        if (typeof recipe[f[1]] === 'function') line += '|' + f[0] + '=' + f[2](recipe[f[1]]())
      })
      // 組み立て工程のできる物の重み。public の項目
      if (recipe.resultPool !== undefined) line += '|results=' + each(recipe.resultPool, ',', output)
      n++
      console.info(line)
    })
    // 登録にある物と液体の一覧。アプリは持たないので、比べる側が、ない物を外すのに使う（1.18.2 だけ）
    if (typeof Item.getTypeList === 'function') console.info('ITEMS ' + each(Item.getTypeList(), ',', String))
    console.info('RECIPES ' + n)
  }
  if (typeof ServerEvents === 'undefined') onEvent('server.load', function (event) { dump(event.server.minecraftServer.getRecipeManager().getRecipes()) })
  else ServerEvents.loaded(function (event) { dump(event.server.getRecipeManager().getRecipes()) })
})()
