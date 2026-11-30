"use strict";

/**
 * echartsHost.js — **浏览器侧**渲染 echarts（图表渲染渠道归 host，core 不碰）。
 *
 * 住 `host/browser/` 而不是 `e2e/`：与 mermaidHost 同理——渲染器是宿主资产，
 * 壳与 e2e 共用同一份实现，杜绝「预览/导出/回归」三处漂移。e2e 下的同名文件是转发 shim。
 *
 * echarts 画到 canvas 上，Node 侧没有 DOM，所以只能进页面渲染。
 * 渲染完取 `getDataURL()` 直接就是 PNG —— 省掉了 SVG→PNG 那一道栅格。
 */

const { fillChannels } = require("../../core/render/diagram")
const { parseJsonBlock } = require("../../core/render/blockSource")

const DEFAULT_WIDTH = 800
const DEFAULT_HEIGHT = 450

/** 深底上的默认浅字（中性暖白，不属于任何主题）。 */
const DARK_BG_TEXT_COLOR = "#e8e4f5"
/** 相对亮度低于此值算深色底（0-255 灰阶当量）。 */
const DARK_FILL_LUMA = 128

const isDarkFill = fill => {
  const [r, g, b] = fillChannels(fill)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < DARK_FILL_LUMA
}

/** echarts 默认文字色（#6E7079 一族）是给浅底准备的：深底上轴标签整个被吞
 *  （2026-11-22 视觉验收抓出）。底色实测为深色时，给作者**没显式配色**的位置
 *  注入浅色默认：全局 textStyle、坐标轴 axisLabel、图例。作者写了的颜色一字不改。 */
const asArray = value => (Array.isArray(value) ? value : value == null ? [] : [value])

const injectDarkTextDefaults = (option, color) => {
  if (!option.textStyle?.color) {
    option.textStyle = { ...(option.textStyle ?? {}), color }
  }
  for (const key of ["xAxis", "yAxis"]) {
    for (const axis of asArray(option[key])) {
      if (!axis.axisLabel?.color) {
        axis.axisLabel = { ...(axis.axisLabel ?? {}), color }
      }
    }
  }
  for (const legend of asArray(option.legend)) {
    if (!legend.textStyle?.color) {
      legend.textStyle = { ...(legend.textStyle ?? {}), color }
    }
  }
  return option
}

/**
 * 围栏里的 echarts 配置：与编辑器同一个读取器（core blockSource 的
 * parseJsonBlock），同方言同行为——块配置头、`option =` 赋值前缀、注释、
 * 尾逗号、无引号键、单引号串，文视图吃得下什么这里就吃得下什么，一文多览
 * 不许某一览悄悄掉队。编辑器吃不下而 eval 曾吃下的孤僻写法（十六进制数字等）
 * 两边一致拒收，也不再 eval（来路不明的文档同样进不了这个口子）。
 */
const parseOption = src => {
  const text = String(src ?? "").trim()
  if (!text) throw new Error("echarts 块是空的")
  try {
    return parseJsonBlock(text).value
  } catch (error) {
    throw new Error(`echarts 配置解析失败：${error.message}`)
  }
}

/**
 * @param {{type: string, source: string}} block
 * @param {object} [opts]
 * @param {number} [opts.width=800]        图表 CSS 宽
 * @param {number} [opts.height=450]       图表 CSS 高
 * @param {number} [opts.pixelRatio=2]     位图倍数（出高清图，不改变显示尺寸）
 * @param {string} [opts.background="#ffffff"] 背景色（不填会是透明，PPTX 里发灰）
 * @returns {Promise<{dataUrl: string, width: number, height: number}>}
 * @throws {Error} 没有运行时 / 配置解析失败 / 没吐出图像 —— 一律硬失败
 */
const renderEcharts = async (block, opts = {}) => {
  const echarts = globalThis.echarts
  if (!echarts?.init) {
    throw new Error("页面里没有 echarts 运行时（globalThis.echarts 未定义）——先注入 host/lib/echarts.min.js")
  }

  const option = parseOption(block.source)
  const width = opts.width ?? DEFAULT_WIDTH
  const height = opts.height ?? DEFAULT_HEIGHT
  const ratio = opts.pixelRatio ?? 2
  const background = opts.background ?? "#ffffff"
  // 深底注入浅字默认（作者显式配色不动）；浅底什么都不碰，与旧版逐字节一致。
  if (isDarkFill(background)) injectDarkTextDefaults(option, DARK_BG_TEXT_COLOR)

  // 离屏容器：不能 display:none（那样量不到尺寸），挪到屏幕外即可。
  const host = document.createElement("div")
  host.style.cssText = `position:absolute;left:-99999px;top:0;width:${width}px;height:${height}px;`
  document.body.appendChild(host)

  try {
    const chart = echarts.init(host, null, { renderer: "canvas", width, height })
    // 动画必须关掉：echarts 默认从 0 开始入场，getDataURL 抓的是 t=0 那一帧，
    // 柱子/折线全是空的——坐标轴都在，数据全没画。
    chart.setOption({ ...option, animation: false })
    const dataUrl = chart.getDataURL({
      type: "png",
      pixelRatio: ratio,
      backgroundColor: background,
    })
    chart.dispose()
    if (!dataUrl) throw new Error("echarts 没吐出图像")

    // 显示尺寸给 CSS 尺寸：位图是 ratio 倍的高清图，但 `<img>` 要按原尺寸显示，
    // 否则一张 800×450 的图会被撑成 1600×900。
    return { dataUrl, width, height }
  } finally {
    host.remove()
  }
}

module.exports = { renderEcharts, parseOption, DEFAULT_WIDTH, DEFAULT_HEIGHT }

// ---------------------------------------------------------------------------
// 活实例（2026-11-29 拍板：放映时 echarts 是动态的）。
//
// 分页契约不破：deck 的分页靠冻图的**真实像素**测量，所以预通行先挂一个同尺寸
// 的占位容器（宽高 = 冻图同款缺省），overflow.js 量到的高度一字不差；播放入口
// （翻到该页 / list 全显）才真正 echarts.init——入场动画随翻页播，翻走即 dispose。
// 导出（exportImages 逐页 htmlToImage 截屏）走冻帧契约：canvas → 等尺寸 img 换入，
// 截完还原——htmlToImage 对 canvas 的内联不可靠，换 img 是确定性的。
// ---------------------------------------------------------------------------

/** container element -> { source, chart|null, frozen }；deck 页面级，run() 重建时 reset。 */
const liveRegistry = new Map()

const resetLiveEcharts = () => {
  for (const entry of liveRegistry.values()) entry.chart?.dispose?.()
  liveRegistry.clear()
}

/**
 * 冻图位同款占位：替换 `<pre>`，宽高 = 缺省画布（浏览器侧无逐块尺寸传递，与
 * renderEcharts 的 opts.width/height 缺省路径一致，分页测量结果相同）。
 * 居中与主题 img 同语义（display:block + margin:auto）。
 */
const mountLiveEcharts = block => {
  const container = document.createElement("div")
  container.className = "md2s-echarts-live"
  container.style.cssText =
    `width:${DEFAULT_WIDTH}px;height:${DEFAULT_HEIGHT}px;display:block;` +
    "margin-left:auto;margin-right:auto;"
  // 源码行号跟着块走（同 injectDiagram）：围栏换成了容器，「点击页跳源码行」
  // 与 IR 的 srcRange 仍要能定位到图的源码。
  for (const name of ["data-src-start", "data-src-end"]) {
    const value = block.pre.getAttribute?.(name)
    if (value) container.setAttribute(name, value)
  }
  liveRegistry.set(container, { source: block.source, chart: null, frozen: false })
  block.pre.replaceWith(container)
  return container
}

/** 容器上真建实例。动画开着——翻到这页动画随页播（这正是拍板要的效果）。 */
const activateLiveEcharts = (container, opts = {}) => {
  const entry = liveRegistry.get(container)
  if (!entry || entry.chart || entry.frozen) return
  const echarts = globalThis.echarts
  if (!echarts?.init) {
    throw new Error("页面里没有 echarts 运行时（globalThis.echarts 未定义）——ensureDiagramLibs 应在 run 前装载")
  }
  const option = parseOption(entry.source)
  const background = opts.background ?? "#ffffff"
  // 与冻图同一条深底浅字规则：作者显式配色不动。
  if (isDarkFill(background)) injectDarkTextDefaults(option, DARK_BG_TEXT_COLOR)
  const chart = echarts.init(container, null, { renderer: "canvas", devicePixelRatio: 2 })
  chart.setOption(option)
  entry.chart = chart
}

const deactivateLiveEcharts = container => {
  const entry = liveRegistry.get(container)
  if (entry?.chart) {
    entry.chart.dispose()
    entry.chart = null
  }
}

const disposeAllLiveEcharts = () => {
  for (const entry of liveRegistry.values()) {
    entry.chart?.dispose?.()
    entry.chart = null
  }
}

/** 导出冻帧：canvas → 等尺寸 img（transparent 底——slide 背景本就是截图的一部分）。
 *  img 带上 md2slides-diagram 族标记与源码行号：IR 的 imageBlock / 跳源码行在
 *  活图表上与冻图管线读到的形状完全一致。 */
const freezeLiveEcharts = () => {
  for (const [container, entry] of liveRegistry) {
    if (!entry.chart) continue
    const url = entry.chart.getDataURL({ type: "png", pixelRatio: 2 })
    const img = document.createElement("img")
    img.className = "md2slides-diagram"
    img.setAttribute("data-diagram", "echarts")
    for (const name of ["data-src-start", "data-src-end"]) {
      const value = container.getAttribute?.(name)
      if (value) img.setAttribute(name, value)
    }
    img.src = url
    img.width = DEFAULT_WIDTH
    img.height = DEFAULT_HEIGHT
    img.style.cssText = "width:100%;height:100%;display:block;"
    container.replaceChildren(img)
    entry.chart.dispose()
    entry.chart = null
    entry.frozen = true
  }
}

/** 撤掉冻帧 img；重挂哪几页由调用方按当前页 sync（slide 背景下重新 init）。 */
const unfreezeLiveEcharts = () => {
  for (const [container, entry] of liveRegistry) {
    if (!entry.frozen) continue
    container.replaceChildren()
    entry.frozen = false
  }
}

const liveEchartsIn = root => [...(root?.querySelectorAll?.(".md2s-echarts-live") ?? [])]

Object.assign(module.exports, {
  mountLiveEcharts,
  activateLiveEcharts,
  deactivateLiveEcharts,
  resetLiveEcharts,
  disposeAllLiveEcharts,
  freezeLiveEcharts,
  unfreezeLiveEcharts,
  liveEchartsIn,
})
