"use strict";

/**
 * rawSvg.js — 裸 `<svg>`（HTML 块经 markdown-it 原样透传进幻灯 DOM）的尺寸规范化。
 *
 * 与文览 muya `utils/svg.ts` 同一策略（2026-11-29 口径）：无 width/height 的 svg
 * 按 SVG1.1 属性默认值撑满含块——幻灯画布 1920 宽，一幅 viewBox="0 0 100 100"
 * 的小画会撑成 1920×1920，把页撑爆（诚实溢出红标就是这么来的）。分页实测靠真
 * 实像素，所以规范化必须在 diagramPass / 分页**之前**跑。
 *
 * 只补「缺」的属性：双缺 → viewBox 尺寸（再无 → 300×150 替换元素默认）；单缺 →
 * 按 viewBox 比例推；已有属性 / % 值永不覆写（无量化基准，与 svgFence/svgHost
 * 同策略）。双 px 尺寸缺 viewBox 时回填，让钳制能按比例缩。
 *
 * 幻灯是硬版式：顺手钉 `max-width:100% + height:auto`（与围栏 img 的 injectDiagram
 * 同款），超宽按比例缩、不变形。**不居中**——居中是围栏插图（md2slides-diagram）
 * 的语义，裸块是正文里的画，保持左对齐。
 */

const pxOf = value => {
  const m = /^(\d+(?:\.\d+)?)(?:\s*px)?$/.exec(String(value ?? "").trim())
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

const viewBoxDims = svg => {
  const dims = (svg.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number)
  if (dims.length !== 4 || !dims.every(Number.isFinite)) return null
  const width = dims[2]
  const height = dims[3]
  return width > 0 && height > 0 ? { width, height } : null
}

const fmt = n => String(Math.round(n * 100) / 100)

const normalizeSvgElement = svg => {
  const hasWidth = svg.hasAttribute("width")
  const hasHeight = svg.hasAttribute("height")
  const width = pxOf(svg.getAttribute("width"))
  const height = pxOf(svg.getAttribute("height"))

  if (hasWidth && hasHeight) {
    // 完整尺寸：缺 viewBox 时回填，max-width 钳制才能缩放而非裁剪。
    if (!svg.getAttribute("viewBox") && width !== null && height !== null)
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
  }
  else {
    const dims = viewBoxDims(svg)
    if (dims === null) {
      // 没有任何量化基准：只有全缺才落到替换元素默认；% 值保持作者意图。
      if (!hasWidth && !hasHeight) {
        svg.setAttribute("width", "300")
        svg.setAttribute("height", "150")
      }
    }
    else if (!hasWidth && !hasHeight) {
      svg.setAttribute("width", fmt(dims.width))
      svg.setAttribute("height", fmt(dims.height))
    }
    else if (!hasWidth) {
      if (height !== null) svg.setAttribute("width", fmt(height * (dims.width / dims.height)))
    }
    else {
      if (width !== null) svg.setAttribute("height", fmt(width * (dims.height / dims.width)))
    }
  }

  svg.style.maxWidth = "100%"
  svg.style.height = "auto"
}

const normalizeRawSvg = doc => {
  const root = doc?.body ?? doc
  for (const svg of root?.querySelectorAll?.("svg") ?? []) normalizeSvgElement(svg)
}

module.exports = { normalizeRawSvg, normalizeSvgElement }
