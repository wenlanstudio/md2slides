"use strict";

/**
 * sequenceHost.js — **浏览器侧**渲染 sequence（js-sequence-diagrams，手绘/简洁两主题）。
 *
 * 与编辑器同库同版本：muya 把 js-sequence-diagrams（bramp, BSD-2）vendor 成 snap.svg
 * 渲染版（sequence-diagram-snap.js），本运行时由 tools/build-diagram-libs.js 从那份
 * 源打包成 IIFE 挂 `globalThis.SequenceDiagram`。主题缺省 `hand`——与文览偏好缺省
 * （sequenceTheme: 'hand'）一致。
 *
 * hand 主题用 danielbd 手写字体：drawSVG 内部经 webfontloader 等字体就绪后才落 SVG，
 * 所以这里必须先注入 @font-face（字体文件在 lib/sequence-fonts/，URL 走
 * `window.__md2slides_assetBase`——pack 形态是包根、e2e 是 /host/lib/），再轮询等
 * SVG 真正出现（drawSVG 是主题回调式的，不返回 Promise）。字体取不到时
 * webfontloader 的 inactive 分支放行、退回等宽字体，图不会缺。
 */

const { rasterizeSvg, svgSize, slideDisplay } = require("../../core/render/diagram")

const FONT_FAMILY = "danielbd"
const WAIT_TIMEOUT_MS = 8000
const WAIT_INTERVAL_MS = 50

let fontInjected = false

/** danielbd 的 @font-face：一处注入，整页生命周期有效。 */
const injectFontFace = () => {
  if (fontInjected) return
  const base = String(globalThis.__md2slides_assetBase ?? "")
  const style = document.createElement("style")
  style.textContent = [
    `@font-face {`,
    `  font-family: ${FONT_FAMILY};`,
    `  src: url('${base}sequence-fonts/danielbd.woff2') format('woff2'),`,
    `       url('${base}sequence-fonts/danielbd.woff') format('woff');`,
    `  font-weight: normal;`,
    `  font-style: normal;`,
    `}`,
  ].join("\n")
  document.head.appendChild(style)
  fontInjected = true
}

/** drawSVG 是回调式的：轮询到容器里出现带尺寸的 SVG 为止（字体就绪才会落）。 */
const waitForSvg = async container => {
  const deadline = Date.now() + WAIT_TIMEOUT_MS
  while (Date.now() < deadline) {
    const svg = container.querySelector("svg")
    if (svg && (svg.getAttribute("width") || svg.getAttribute("viewBox"))) return svg
    await new Promise(resolve => setTimeout(resolve, WAIT_INTERVAL_MS))
  }
  return null
}

// hand 主题的抖线走未加种子的 Math.random（vendored 库内两处调用）：同源码两次
// 渲染像素不同，e2e 的像素基线闸门（1% 阈值）因此掷骰子——2026-11-29 在
// diagram-more 第 10 页连滚三次 >1% 抓个正着。渲染窗口内换成按源码内容定种的
// PRNG（mulberry32）：同源码同抖线，像素基线从此确定；窗口结束恢复原生，
// 不污染页面全局。diagramPass 逐块 await 渲染，窗口不会并发重叠。
const fnv1a = text => {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

const seededRandom = seed => {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * @param {{type: string, source: string}} block
 * @param {object} [opts]
 * @param {string} [opts.theme="hand"]    hand（手绘）/ simple（简洁）
 * @param {number} [opts.scale=2]         栅格倍数（相对 SVG 固有尺寸）
 * @returns {Promise<{dataUrl: string, width?: number, height?: number}>}
 * @throws {Error} 没有运行时 / DSL 解析失败 / 超时没产出 SVG / 栅格空白 —— 一律硬失败
 */
const renderSequence = async (block, opts = {}) => {
  const Diagram = globalThis.SequenceDiagram?.Diagram
  if (!Diagram?.parse) {
    throw new Error("页面里没有 sequence 运行时（globalThis.SequenceDiagram 未定义）——先注入 host/lib/sequence.min.js")
  }

  const text = String(block.source ?? "").trim()
  if (!text) throw new Error("sequence 块是空的")
  const diagram = Diagram.parse(text)

  const host = document.createElement("div")
  host.style.cssText = "position:absolute;left:-99999px;top:0;"
  document.body.appendChild(host)

  const nativeRandom = Math.random
  try {
    injectFontFace()
    // 定种窗口盖住 drawSVG 的异步主题回调（字体就绪后内部才落 SVG、抖线随机数
    // 那时才触发），直到 waitForSvg 确认 SVG 已在 DOM 为止。
    Math.random = seededRandom(fnv1a(text))
    // 编辑器对 sequence 只传主题（render.ts:320-322），deck 同款；hand 是文览的缺省。
    diagram.drawSVG(host, { theme: opts.theme ?? "hand" })
    const svg = await waitForSvg(host)
    if (!svg) {
      throw new Error(`sequence ${WAIT_TIMEOUT_MS}ms 内没画出 SVG（字体就绪等待超时）`)
    }

    // 显示尺寸走 slideDisplay：DSL 没有尺寸声明，固有宽（~250px 级）1x 上幻灯片太小。
    const size = svgSize(svg)
    const box = slideDisplay(size.width, size.height)
    const scale = opts.scale ?? box?.scale ?? 2
    const dataUrl = await rasterizeSvg(svg, scale, opts.fill ?? "#ffffff")
    if (!dataUrl) throw new Error("sequence SVG 栅格失败：画出来是空白")

    return { dataUrl, width: box?.width ?? size?.width, height: box?.height ?? size?.height }
  } finally {
    Math.random = nativeRandom
    host.remove()
  }
}

module.exports = { renderSequence, injectFontFace }
