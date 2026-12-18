// 改图任务的两条路径（worker 调度用，纯函数）：
//   - params.mode === "partial_repaint" → 局部重绘（有区域，多区域一次调用）
//   - 其他（不圈区域）→ 整图编辑（provider.edit，指令直接透传）
export type EditPath = "partial_repaint" | "whole_image"

export function resolveEditPath(paramsJson: Record<string, unknown> | null | undefined): EditPath {
  return paramsJson?.mode === "partial_repaint" ? "partial_repaint" : "whole_image"
}
