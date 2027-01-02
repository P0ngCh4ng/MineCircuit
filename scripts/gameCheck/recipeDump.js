/* global Item, onEvent, ServerEvents -- KubeJS が用意する */
// ゲームが読み終えたレシピの中身を、KubeJS のログに1行ずつ書き出すスクリプト。recipeContents.mjs がサーバーの server_scripts/ に置く。
// どのレシピも、ID と種類を「KIND <ID>|<種類>」と書く。種類は RecipeType を文字にしたもの（本体は smelting・crafting など）。Create のレシピは中身も書く。
// 行の形：RECIPE <ID>|type=<種類>|<項目>=<値>|…。持たない項目は書かない。物・液体の並びは「,」、材料の1マスの中の候補は「/」で区切る。
// KubeJS 1802・2001・2101 のどれでも動くように書く。Rhino 1802 は、catch で受けたエラーを作れずに止まるので、関数があるかを先に調べる。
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
    // KubeJS 2001 は getItems を見せない
    if (typeof i.getItems !== 'function' && typeof i.getItemIds === 'function') return each(i.getItemIds(), '/', String) || '-'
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
  // Create のほかの、アプリが読む種類（作業台・精錬・石切り・アドオンの機械・Custom Machinery）
  var OTHERS = /^(?:minecraft:)?(?:smelting|blasting|smoking|crafting|stonecutting)$|^create:mechanical_crafting$|createaddition|^(?:rolling|charging|liquid_burning)$|^estrogen:centrifuging$|^createbigcannons:melting$|custommachinery/
  function requirement(q) {
    return String(q.getType().getId ? q.getType().getId() : q.getType()) + '@' + String(q.getMode()).toLowerCase()
  }
  function other(recipe, id, type, access) {
    var line = 'OTHER ' + id + '|type=' + type
    if (typeof recipe.getMachineId === 'function' || typeof recipe.getMachine === 'function') {
      line += '|machine=' + String(typeof recipe.getMachineId === 'function' ? recipe.getMachineId() : recipe.getMachine())
      line += '|time=' + recipe.getRecipeTime() + '|priority=' + recipe.getPriority() + '|requirements=' + each(recipe.getRequirements(), ',', requirement)
      return line
    }
    var ingredients = recipe.getIngredients()
    // Crafts & Additions の充電は、材料を ingredient だけに持つ（getIngredients は空）
    var single = ingredients.isEmpty() ? (typeof recipe.getIngredient === 'function' ? recipe.getIngredient() : recipe.ingredient) : null
    var result = access === null ? recipe.getResultItem() : recipe.getResultItem(access)
    line += '|ingredients=' + (single ? ingredient(single) : each(ingredients, ',', ingredient)) + '|result=' + (result.isEmpty() ? '' : item(result) + '*' + result.getCount())
    if (typeof recipe.getWidth === 'function') line += '|size=' + recipe.getWidth() + 'x' + recipe.getHeight()
    if (typeof recipe.getCookingTime === 'function') line += '|time=' + recipe.getCookingTime()
    // Create の処理と同じ形のもの（アドオンの機械）は、できる物と液体も書く
    if (typeof recipe.getRollableResults === 'function') {
      FIELDS.forEach(function (f) {
        if (/^(?:time|results|fluids|fluidResults)$/.test(f[0])) line += '|' + f[0] + '=' + f[2](recipe[f[1]]())
      })
    }
    if (typeof recipe.getFluidIngredient === 'function') line += '|fluids=' + FLUID_INGREDIENT(recipe.getFluidIngredient())
    if (typeof recipe.getEnergy === 'function') line += '|energy=' + recipe.getEnergy()
    if (typeof recipe.getBurnTime === 'function') line += '|time=' + recipe.getBurnTime()
    return line
  }
  function FLUID_INGREDIENT(f) {
    if (typeof f.getMatchingFluidStacks === 'function') return each(f.getMatchingFluidStacks(), '/', fluid) + '*' + f.getRequiredAmount()
    var ids = []
    var stacks = f.getFluids()
    for (var k = 0; k < stacks.length; k++) ids.push(fluid(stacks[k]))
    return ids.join('/') + '*' + f.amount()
  }
  // 種類を読むと、catch でも finally でも止まらない Java のエラー（AbstractMethodError）を出すレシピ。Create Mechanical Extruder の jar が、ほかの Mod の版と合わないとき。クラスの名前で先に見分ける
  var BROKEN = /^com\.oierbravo\.createmechanicalextruder\./
  /** KubeJS 2001 の getType は、RecipeType でなく、ファイルに書く種類（crafting_shaped など）を返す。種類を読めないレシピは null */
  function typeOf(recipe) {
    return BROKEN.test(String(recipe)) ? null : String(recipe.getType())
  }
  function dump(recipes, access) {
    var n = 0
    recipes.forEach(function (r) {
      var modern = typeof r.value === 'function'
      var recipe = modern ? r.value() : r
      var kind = typeOf(recipe)
      if (kind === null) return console.info('BROKEN ' + (modern ? r.id() : r.getId()))
      var type = kind.replace(/^minecraft:crafting_\w+$|^create:(?:item_copying|toolbox_dyeing)$|^kubejs:shape(?:d|less)$|^mantle:crafting_shaped_retextured$/, 'minecraft:crafting')
      console.info('KIND ' + (modern ? r.id() : r.getId()) + '|' + type)
      if (OTHERS.test(type)) return console.info(other(recipe, modern ? r.id() : r.getId(), type, access))
      if (type.indexOf('create:') !== 0) return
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
  if (typeof ServerEvents === 'undefined') onEvent('server.load', function (event) { dump(event.server.minecraftServer.getRecipeManager().getRecipes(), null) })
  else ServerEvents.loaded(function (event) { dump(event.server.getRecipeManager().getRecipes(), event.server.registryAccess()) })
})()
