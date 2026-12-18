// 自检：改图两条路径（不圈区域 = 整图编辑；圈了区域 = 局部重绘）
// 运行：npm run selfcheck:edit
//
// 覆盖：
//   1) 前端提交参数构造（src/lib/edit-submit.ts）：0 区域 → 整图编辑，指令直接透传、不套
//      [区域N] / <bbox> 模板、不带 mode/regions；有区域 → partial_repaint + regions（与原来一致）；
//      整图指令为空 / 全是空白 → 抛错（不允许空提交）。
//   2) worker 调度（src/lib/worker/edit-mode.ts）：0 区域 payload 路由到 whole_image（→ executePlainEdit
//      → provider.edit），有区域 payload 路由到 partial_repaint（→ multiRegion 一次调用）。
//   3) provider 层（stub fetch，不联网）：SeedreamProvider.edit 把整图指令原样当 prompt（无 <bbox>）；
//      runSeedreamMultiRegion → multiRegionEdit 的 prompt 带 <bbox>；模型取 SEEDREAM_MODEL（不是写死的）；
//      multiRegion 的 0 区域抛错语义未动。
import assert from "node:assert/strict"
import { buildEditSubmitPayload } from "../src/lib/edit-submit"
import { resolveEditPath } from "../src/lib/worker/edit-mode"
import { SeedreamProvider } from "../src/lib/providers/seedream-provider"
import { runSeedreamMultiRegion } from "../src/lib/worker/seedream-multiregion"
import type { RegionInstruction } from "../src/components/RegionInstructionList"

const pass = (name: string) => console.log(`  ✓ ${name}`)

async function main() {
  // ---------- 1. 前端提交参数 ----------
  console.log("1) 不圈区域 = 整图编辑（0 区域）")
  const whole = buildEditSubmitPayload({
    baseAssetId: "asset-1",
    instructions: [],
    wholeInstruction: "  把整张图的背景换成米白色，产品主体不变  ",
    n: 1,
    width: 1024,
    height: 1024,
  })
  assert.equal(whole.task_type, "edit")
  assert.equal(whole.edit_instruction_text, "把整张图的背景换成米白色，产品主体不变")
  assert.ok(!whole.edit_instruction_text.includes("<bbox>"))
  assert.ok(!whole.edit_instruction_text.includes("[区域"))
  assert.equal(whole.params.mode, undefined)
  assert.equal(whole.params.regions, undefined)
  assert.equal(whole.params.count, 1)
  assert.equal(whole.params.width, 1024)
  assert.equal(whole.params.height, 1024)
  assert.equal(whole.base_asset_id, "asset-1")
  assert.equal(whole.source_generated_image_id, undefined)
  assert.equal(resolveEditPath(whole.params), "whole_image")
  pass("payload 不带 mode/regions、指令原样透传（无 bbox 模板）；worker 路由 = whole_image")

  const wholeFromGi = buildEditSubmitPayload({ baseImageId: "gi-1", instructions: [], wholeInstruction: "去掉水印", n: 1 })
  assert.equal(wholeFromGi.source_generated_image_id, "gi-1")
  assert.equal(wholeFromGi.base_asset_id, undefined)
  pass("底图是生成图时带 source_generated_image_id（底图是资产时带 base_asset_id）")

  assert.throws(
    () => buildEditSubmitPayload({ instructions: [], wholeInstruction: "   ", n: 1 }),
    /整图指令不能为空/,
  )
  pass("整图指令为空 / 只有空白 → 抛错（不允许空提交）")

  console.log("2) 圈了区域 = 局部重绘（有区域）")
  const regions: RegionInstruction[] = [
    {
      id: "r1", index: 1,
      rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      instruction: " 把文字改成红色 ",
      bbox_norm: { x1: 100, y1: 100, x2: 300, y2: 300 },
    },
    {
      id: "r2", index: 2,
      rect: { x: 0.5, y: 0.5, width: 0.25, height: 0.25 },
      instruction: "删掉水印",
    },
  ]
  const partial = buildEditSubmitPayload({
    baseAssetId: "asset-1", instructions: regions, wholeInstruction: "这个整图指令不应生效", n: 1, width: 1024, height: 1024,
  })
  assert.equal(partial.params.mode, "partial_repaint")
  assert.equal(partial.params.regions?.length, 2)
  assert.deepEqual(partial.params.regions?.[0].bbox_norm, { x1: 100, y1: 100, x2: 300, y2: 300 })
  assert.deepEqual(partial.params.regions?.[1].bbox_norm, { x1: 500, y1: 500, x2: 749, y2: 749 })
  assert.equal(partial.edit_instruction_text, "[区域1] 把文字改成红色\n[区域2] 删掉水印")
  assert.equal(partial.params.width, undefined)
  assert.equal(partial.params.height, undefined)
  assert.equal(resolveEditPath(partial.params), "partial_repaint")
  pass("payload 带 mode=partial_repaint + regions（bbox_norm 与原来一致）；worker 路由 = partial_repaint")
  pass("圈了区域时整图指令不参与（与原来行为一致）")

  // ---------- 2. provider 层（stub fetch，不联网） ----------
  console.log("3) provider 层（stub fetch）")
  process.env.SEEDREAM_API_KEY = "test-key"
  process.env.SEEDREAM_MODEL = "selfcheck-model-from-env"
  const calls: Array<{ url: string; body: any }> = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: any, init?: any) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ data: [{ url: "https://example.invalid/out.png" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })
  }) as any

  try {
    const provider = new SeedreamProvider()

    const editRes = await provider.edit({
      sourceImageUrl: "data:image/png;base64,AAAA",
      editInstructionText: "把整张图的背景换成米白色",
      params: { count: 1, width: 1024, height: 1024 },
    })
    assert.equal(editRes.success, true)
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /\/images\/generations$/)
    assert.equal(calls[0].body.prompt, "把整张图的背景换成米白色")
    assert.ok(!calls[0].body.prompt.includes("<bbox>"))
    assert.equal(calls[0].body.model, "selfcheck-model-from-env")
    assert.equal(calls[0].body.image.length, 1)
    pass("整图编辑：provider.edit 直接把指令当 prompt（无 <bbox>），模型读 SEEDREAM_MODEL")

    const multiRes = await runSeedreamMultiRegion(provider, {
      parentImageUrl: "data:image/png;base64,AAAA",
      width: 1024,
      height: 1024,
      regions: [{ id: "r1", index: 1, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, instruction: "把文字改成红色" }],
      n: 1,
    })
    assert.equal(multiRes.images.length, 1)
    assert.equal(calls.length, 2)
    const p2 = calls[1].body
    assert.ok(p2.prompt.includes("<bbox>100 100 300 300</bbox>"), p2.prompt)
    assert.ok(p2.prompt.includes("把文字改成红色"))
    assert.equal(p2.model, "selfcheck-model-from-env")
    pass("局部重绘：runSeedreamMultiRegion → multiRegionEdit，prompt 带 <bbox>，模型读 SEEDREAM_MODEL")

    await assert.rejects(
      () => runSeedreamMultiRegion(provider, { parentImageUrl: "data:image/png;base64,AAAA", width: 1024, height: 1024, regions: [] }),
      /regions 不能为空/,
    )
    await assert.rejects(
      () => provider.multiRegionEdit({ parentImageUrl: "data:image/png;base64,AAAA", regions: [] }),
      /regions 不能为空/,
    )
    pass("multiRegionEdit / runSeedreamMultiRegion 的 0 区域抛错语义未改动")
  } finally {
    globalThis.fetch = realFetch
  }

  console.log("\n全部通过：整图编辑（0 区域 → provider.edit）与局部重绘（有区域 → multiRegionEdit）两条路径")
}

main().catch((err) => {
  console.error("自检失败：", err)
  process.exit(1)
})
