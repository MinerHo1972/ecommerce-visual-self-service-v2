// 改图提交参数构造（纯函数，便于自检）
//
// 两条路径：
//   - 不圈区域 → 整图编辑：edit_instruction_text 直接透传整图指令（不套 [区域N] / <bbox> 模板），
//     后端 worker 走 plain edit → provider.edit。
//   - 圈了区域 → 局部重绘：params.mode = "partial_repaint"，带上各区域 bbox_norm，
//     后端 worker 走多区域一次调用（provider.multiRegionEdit）。
import type { RegionInstruction } from "@/components/RegionInstructionList"
import { buildMultiRegionSubmitPayload } from "@/lib/multiregion"

export interface EditSubmitInput {
  baseAssetId?: string
  baseImageId?: string
  instructions: RegionInstruction[]
  /** 整图指令：不圈区域时作为 edit_instruction_text 直接透传；圈了区域时不使用 */
  wholeInstruction: string
  n: number
  /** 底图尺寸，整图编辑时传给 provider 决定输出尺寸档位（1K/2K） */
  width?: number
  height?: number
}

export interface EditSubmitPayload {
  task_type: "edit"
  n: number
  edit_instruction_text: string
  params: {
    mode?: "partial_repaint"
    count: number
    width?: number
    height?: number
    regions?: Array<{
      id: string
      index: number
      instruction: string
      bbox_norm: { x1: number; y1: number; x2: number; y2: number }
      referenceAssetId?: string
    }>
  }
  base_asset_id?: string
  source_generated_image_id?: string
}

/** 不圈区域 = 整图编辑；圈了区域 = 局部重绘 */
export function isWholeImageEdit(instructions: RegionInstruction[]): boolean {
  return instructions.length === 0
}

export function buildEditSubmitPayload(input: EditSubmitInput): EditSubmitPayload {
  const { instructions, baseAssetId, baseImageId, n } = input
  let payload: EditSubmitPayload

  if (isWholeImageEdit(instructions)) {
    const instruction = input.wholeInstruction.trim()
    if (!instruction) throw new Error("整图指令不能为空")
    payload = {
      task_type: "edit",
      n,
      // 整图编辑：指令原样透传，不套 [区域N] / <bbox> 模板
      edit_instruction_text: instruction,
      params: { count: n },
    }
    if (input.width && input.height) {
      payload.params.width = input.width
      payload.params.height = input.height
    }
  } else {
    const builtRegions = buildMultiRegionSubmitPayload(instructions)
    const allInstructionText = builtRegions
      .map(r => `[区域${r.index}] ${r.instruction}`)
      .join("\n")
    payload = {
      task_type: "edit",
      n,
      edit_instruction_text: allInstructionText,
      params: {
        mode: "partial_repaint",
        count: n,
        regions: builtRegions.map(r => ({
          id: r.id,
          index: r.index,
          instruction: r.instruction,
          bbox_norm: r.bbox_norm,
          referenceAssetId: r.referenceAssetId,
        })),
      },
    }
  }

  if (baseAssetId) payload.base_asset_id = baseAssetId
  else if (baseImageId) payload.source_generated_image_id = baseImageId
  return payload
}
