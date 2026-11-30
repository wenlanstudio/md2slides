"use strict";

/**
 * 裸 `<svg>`（HTML 块原样透传）的尺寸规范化——与文览 muya utils/svg.ts 同策略。
 *
 * 根因场景：`<svg viewBox="0 0 100 100">` 无 width/height，按 SVG1.1 属性默认值
 * 撑满含块——幻灯画布 1920 宽，一幅 100×100 的小画撑成 1920×1920 把页撑爆
 * （诚实溢出红标）。规范化必须在分页实测之前，只补「缺」的属性。
 */

const { test } = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const { normalizeSvgElement } = require("../../core/render/rawSvg")

const parse = html => new JSDOM(html).window.document.querySelector("svg")

test("无尺寸只有 viewBox：钉成固有尺寸并钉上幻灯钳制样式", () => {
  const svg = parse('<svg viewBox="0 0 100 100"><line x1="0" y1="0" x2="100" y2="100"/></svg>')
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "100")
  assert.equal(svg.getAttribute("height"), "100")
  assert.equal(svg.style.maxWidth, "100%")
  assert.equal(svg.style.height, "auto")
})

test("全缺（无尺寸无 viewBox）：落到 300×150 替换元素默认", () => {
  const svg = parse("<svg><rect width='20' height='20'/></svg>")
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "300")
  assert.equal(svg.getAttribute("height"), "150")
})

test("双 px 尺寸缺 viewBox：回填 viewBox（钳制按比例缩的前提）", () => {
  const svg = parse('<svg width="200" height="100"><rect width="200" height="100"/></svg>')
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "200")
  assert.equal(svg.getAttribute("height"), "100")
  assert.equal(svg.getAttribute("viewBox"), "0 0 200 100")
})

test("作者已有属性永不覆写", () => {
  const svg = parse('<svg width="240" height="120" viewBox="0 0 9 9"></svg>')
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "240")
  assert.equal(svg.getAttribute("height"), "120")
  assert.equal(svg.getAttribute("viewBox"), "0 0 9 9")
})

test("单缺一维：按 viewBox 比例推；% 值无量化基准不动", () => {
  const svg = parse('<svg viewBox="0 0 200 100" height="50"></svg>')
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "100")

  const pct = parse('<svg viewBox="0 0 200 100" width="100%"></svg>')
  normalizeSvgElement(pct)
  assert.equal(pct.getAttribute("width"), "100%")
  assert.equal(pct.hasAttribute("height"), false)
})

test("全 % 尺寸（铺满意图）保持原样", () => {
  const svg = parse('<svg width="100%" height="100%"></svg>')
  normalizeSvgElement(svg)
  assert.equal(svg.getAttribute("width"), "100%")
  assert.equal(svg.getAttribute("height"), "100%")
})
