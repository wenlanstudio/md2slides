"use strict";

/**
 * echarts 活实例（2026-11-29 拍板「放映时 echarts 是动态的」）。
 *
 * 契约：分页量的是占位容器（宽高 = 冻图同款缺省），真实例翻到该页才建、翻走即
 * dispose；导出走冻帧（canvas → 等尺寸 img，带 md2slides-diagram 族标记与源码
 * 行号，IR / 跳源码行读到与冻图管线相同的形状）。
 */

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const {
  mountLiveEcharts,
  activateLiveEcharts,
  deactivateLiveEcharts,
  resetLiveEcharts,
  freezeLiveEcharts,
  unfreezeLiveEcharts,
  liveEchartsIn,
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
} = require("../../host/browser/echartsHost")

const withDom = fn => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://127.0.0.1:1/" })
  const prevDocument = globalThis.document
  globalThis.document = dom.window.document
  try {
    return fn(dom.window.document)
  } finally {
    globalThis.document = prevDocument
    resetLiveEcharts()
    delete globalThis.echarts
  }
}

const makeBlock = doc => {
  const pre = doc.createElement("pre")
  pre.setAttribute("data-src-start", "12")
  pre.setAttribute("data-src-end", "20")
  const code = doc.createElement("code")
  code.className = "language-echarts"
  code.textContent = 'option = { series: [{ type: "bar", data: [1, 2] }] }'
  pre.appendChild(code)
  doc.body.appendChild(pre)
  return { pre, source: code.textContent }
}

const stubEcharts = calls => {
  globalThis.echarts = {
    init: (el, _theme, opts) => {
      calls.push(["init", el, opts])
      return {
        setOption: option => calls.push(["setOption", option]),
        getDataURL: () => "data:image/png;base64,QUFB",
        dispose: () => calls.push(["dispose"]),
      }
    },
  }
}

test("mountLiveEcharts：同尺寸占位容器替换 pre，源码行号跟着块走", () => {
  withDom(doc => {
    const { pre } = makeBlock(doc)
    const container = mountLiveEcharts({ pre, source: "option = {}" })

    assert.equal(container.className, "md2s-echarts-live")
    assert.equal(container.style.width, `${DEFAULT_WIDTH}px`)
    assert.equal(container.style.height, `${DEFAULT_HEIGHT}px`)
    assert.equal(container.getAttribute("data-src-start"), "12")
    assert.equal(container.getAttribute("data-src-end"), "20")
    assert.ok(liveEchartsIn(doc).includes(container), "容器进了活实例清单")
  })
})

test("activate：翻到该页才 init（动画开着），翻走 dispose；重复 activate 幂等", () => {
  withDom(doc => {
    const { pre } = makeBlock(doc)
    const container = mountLiveEcharts({ pre, source: 'option = { series: [] }' })
    const calls = []
    stubEcharts(calls)

    activateLiveEcharts(container)
    assert.equal(calls[0][0], "init")
    assert.equal(calls[0][1], container)
    assert.equal(calls[0][2].renderer, "canvas")
    assert.deepEqual(calls[1], ["setOption", { series: [] }])

    activateLiveEcharts(container) // 幂等：已有实例不再 init
    assert.equal(calls.filter(c => c[0] === "init").length, 1)

    deactivateLiveEcharts(container)
    assert.ok(calls.some(c => c[0] === "dispose"))
    activateLiveEcharts(container) // dispose 后可重挂
    assert.equal(calls.filter(c => c[0] === "init").length, 2)
  })
})

test("深底注入浅字默认，浅底一字不改", () => {
  withDom(doc => {
    const { pre } = makeBlock(doc)
    const container = mountLiveEcharts({ pre, source: 'option = { xAxis: { type: "value" } }' })
    const calls = []
    stubEcharts(calls)

    activateLiveEcharts(container, { background: "#1a1233" })
    const option = calls.find(c => c[0] === "setOption")[1]
    assert.ok(option.textStyle?.color, "深底注入浅色 textStyle")
    assert.equal(option.xAxis.axisLabel.color, option.textStyle.color)
  })
})

test("freeze/unfreeze：canvas → IR 认识的等尺寸 img，unfreeze 后可重挂", () => {
  withDom(doc => {
    const { pre } = makeBlock(doc)
    const container = mountLiveEcharts({ pre, source: "option = {}" })
    const calls = []
    stubEcharts(calls)

    activateLiveEcharts(container)
    freezeLiveEcharts()

    const img = container.querySelector("img.md2slides-diagram")
    assert.ok(img, "冻帧 img 带 md2slides-diagram 族标记")
    assert.equal(img.getAttribute("data-diagram"), "echarts")
    assert.equal(img.getAttribute("data-src-start"), "12")
    assert.equal(img.getAttribute("width"), String(DEFAULT_WIDTH))
    assert.equal(img.getAttribute("height"), String(DEFAULT_HEIGHT))
    assert.ok(String(img.src).startsWith("data:image/png"), "媒体是 dataURL")
    assert.ok(calls.some(c => c[0] === "dispose"), "冻帧即下电")

    activateLiveEcharts(container) // 冻结态幂等：不给冻结容器建实例
    assert.equal(calls.filter(c => c[0] === "init").length, 1)

    unfreezeLiveEcharts()
    assert.equal(container.querySelector("img"), null)
    activateLiveEcharts(container)
    assert.equal(calls.filter(c => c[0] === "init").length, 2)
  })
})

test("reset：重建清注册表，旧容器不再被当作活实例", () => {
  withDom(doc => {
    const { pre } = makeBlock(doc)
    const container = mountLiveEcharts({ pre, source: "option = {}" })
    assert.ok(liveEchartsIn(doc).includes(container))
    const calls = []
    stubEcharts(calls)

    resetLiveEcharts() // 注册表清空（容器元素留在 DOM 里，由重建接管）
    activateLiveEcharts(container) // 未注册容器：no-op 不炸
    assert.equal(calls.filter(c => c[0] === "init").length, 0, "reset 后不给旧容器建实例")
  })
})
