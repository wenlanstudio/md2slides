"use strict"

/**
 * quiz-fence.test.js — JSON 题面围栏（C′）在渲染侧的全链回归。
 *
 * 锁住五件事：围栏不落 <pre>；题面 Markdown / KaTeX 真渲染且不重复；题号 DOM
 * 与 scan 同源（deck 发题链的映射前提，ADR-26）；载荷围栏默认 hide 不误伤题面；
 * 坏 JSON 与旧双轨（2026-11-30 退役）不静默产题。
 */

const test = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const { renderMarkdown } = require("../../core/parse/markdown")
const { readQuizzes } = require("../../core/quiz/parse")
const { FENCE_ACTIONS, scan } = require("../../core/teaching-fences")

const FENCE_MD = [
  "# 题面讲义",
  "",
  "```quiz-single",
  '{ "id": "qf1", "stem": "求 $\\\\sum_{i=1}^n i$ 的值？（**n 为正整数**）",',
  '  "options": ["$n(n+1)$", "$n(n+1)/2$", "$n^2$"], "answer": "B", "point": 3 }',
  "```",
  "",
  "```check-code path=src/Main.java mode=loose",
  "SECRET_PAYLOAD_MARKER",
  "```",
  "",
  "```java",
  "System.out.println(1);",
  "```",
  "",
  "结尾正文。",
  "",
].join("\n")

const domOf = html => {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`)
  return dom.window.document
}

test("JSON 围栏不渲染成代码块，题干与选项挂上题目卡属性", () => {
  const html = renderMarkdown(FENCE_MD)
  assert.ok(!html.includes("&lt;!--quiz"), "围栏体不能被当成字面代码")
  assert.ok(!/<pre[^>]*>\s*<code[^>]*>\s*求/.test(html), "题面不能落进 <pre><code>")
  assert.match(html, /<p[^>]*data-md2s-quiz="qf1"[^>]*>/)
  assert.match(html, /<ul[^>]*data-md2s-quiz-options="qf1"[^>]*>/)
  const stem = domOf(html).querySelector('[data-md2s-quiz="qf1"]')
  const meta = JSON.parse(stem.getAttribute("data-md2s-quiz-meta"))
  assert.equal(meta.answer, 1, "answer=B 归一成 0 基序号 1")
  assert.equal(meta.id, "qf1")
  assert.equal(meta.limit, 30)
})

test("题面走同一套 Markdown / KaTeX：公式、加粗都渲染，且不重复", () => {
  const html = renderMarkdown(FENCE_MD)
  // 题干 1 个 + 选项 3 个 = 4 个行内公式；重复渲染会变成 8 个
  assert.equal((html.match(/class="katex"/g) || []).length, 4)
  assert.ok(html.includes("<strong>n 为正整数</strong>"), "加粗生效")
  const stem = domOf(html).querySelector('[data-md2s-quiz="qf1"]')
  assert.equal((stem.textContent.match(/求/g) || []).length, 1, "题干文字不能渲染两遍")
  const items = [...domOf(html).querySelectorAll('[data-md2s-quiz-options="qf1"] > li')]
  assert.equal(items.length, 3)
  for (const li of items) {
    assert.equal((li.textContent.match(/A\.|B\.|C\./g) || []).length, 1, "选项字母（生成）不能渲染两遍")
  }
})

test("readQuizzes 读出 JSON 题：KaTeX 的三份副本要还原成作者写的 TeX", () => {
  const doc = domOf(renderMarkdown(FENCE_MD))
  const quizzes = readQuizzes(doc)
  assert.deepEqual(quizzes.map(q => q.qid), ["qf1"])
  assert.deepEqual(quizzes[0].options, [
    "A. $n(n+1)$", "B. $n(n+1)/2$", "C. $n^2$",
  ])
  assert.match(quizzes[0].stem, /求 \$\\sum_\{i=1\}\^n i\$ 的值？/)
  assert.equal(quizzes[0].answer, 1)
})

test("JSON 围栏的 data-src-* 指回围栏行（整块回跳，题面无逐行对应）", () => {
  const html = renderMarkdown(FENCE_MD)
  // 围栏开栏行 = 1 基第 3 行
  assert.match(html, /<p[^>]*data-md2s-quiz="qf1"[^>]*data-src-start="3"/)
  assert.match(html, /<ul[^>]*data-md2s-quiz-options="qf1"[^>]*data-src-start="3"/)
})

test("题面不是载荷：默认不 hide，载荷与普通代码块各守其位", () => {
  assert.notEqual(FENCE_ACTIONS["quiz-single"], "hide")
  const html = renderMarkdown(FENCE_MD)
  assert.ok(html.includes("求"), "题面必须完整进产物")
  assert.ok(!html.includes("SECRET_PAYLOAD_MARKER"), "载荷仍默认 hide")
  assert.ok(!html.includes("check-code"), "载荷动词也不该出现")
  assert.ok(html.includes("System.out.println(1);"), "普通代码块保留")
  assert.ok(html.includes("结尾正文。"))
})

test("坏 JSON 的围栏原样渲染成代码块（不静默吞笔误）", () => {
  const html = renderMarkdown([
    "```quiz-single",
    "这不是 JSON",
    "```",
    "",
  ].join("\n"))
  assert.ok(html.includes("<pre"), "坏围栏应留作可见代码块")
  assert.ok(!html.includes("data-md2s-quiz"), "无效题不挂题目卡属性")
})

test("围栏边界确定：题后内容不被吃掉", () => {
  const html = renderMarkdown(FENCE_MD)
  assert.equal((html.match(/data-md2s-quiz=/g) || []).length, 1, "一道题")
  assert.ok(html.includes("System.out.println(1);"))
  assert.ok(html.includes("结尾正文。"))
})

test("multi / judge / fill 的 JSON 形态同样归一（multi 成卡；fill 不成卡照常进产物）", () => {
  const html = renderMarkdown([
    "```quiz-multi",
    '{ "id": "qm1", "stem": "选出偶数（多选）：", "options": ["2", "3", "4"], "answer": "AC" }',
    "```",
    "",
    "```quiz-fill",
    '{ "id": "qfill1", "stem": "写出结论 ______。", "answer": "略" }',
    "```",
    "",
  ].join("\n"))
  assert.match(html, /data-md2s-quiz="qm1"/)
  // 放映抢答链目前只吃单选（TEACHING-SPEC §八 M2a），multi 的 answer 由
  // 平台发题链从 scan() 取；这里只锁题面正常渲染、不炸管线。
  assert.ok(html.includes("选出偶数"))
  assert.ok(html.includes("写出结论"), "fill 题面进产物")
  assert.ok(!html.includes("data-md2s-quiz=\"qfill1\""), "fill 无选项列表，不成卡")
})

test("缺 id 的题由 scan 内容寻址赋 id，DOM 与 scan 同源（ADR-26）", () => {
  const md = [
    "```quiz-single",
    '{ "stem": "没有 id 的第一题", "options": ["甲", "乙"], "answer": "B", "limit": 20 }',
    "```",
    "",
    "```quiz-single",
    '{ "stem": "没有 id 的第二题", "options": ["一", "二"], "answer": "A" }',
    "```",
    "",
  ].join("\n")
  const scanned = scan(md).quizzes
  const quizzes = readQuizzes(domOf(renderMarkdown(md)))
  assert.deepEqual(
    quizzes.map(q => q.qid),
    scanned.map(q => q.id),
    "DOM 上的题号必须与 scan 的 id 逐题相等（deck 发题链的映射前提）",
  )
  assert.ok(scanned.every(q => q.autoId), "两道题都应标记为内容寻址 id")
  assert.notEqual(scanned[0].id, scanned[1].id, "不同题面 → 不同 id")
  assert.match(scanned[0].id, /^q-[0-9a-f]{12}$/)
  assert.equal(quizzes[0].limitSec, 20, "limit 元数据随 scan 透传")
})

test("代码块里内嵌的题面围栏示例不是题（与 scan 同口径，防预览/判分漂移）", () => {
  const md = [
    "```java",
    "// 讲义里贴的语法示例，不是题目",
    "// ```quiz-single",
    '// { "stem": "示例题", "options": ["甲", "乙"], "answer": "A" }',
    "// ```",
    "```",
    "",
  ].join("\n")
  assert.equal(scan(md).quizzes.length, 0, "scan 不认代码块里的围栏")
  const quizzes = readQuizzes(domOf(renderMarkdown(md)))
  assert.deepEqual(quizzes, [], "渲染侧同样零题")
})

test("旧双轨退役（2026-11-30）：```quiz 与 <!--quiz--> 不产题，按代码块/注释渲染", () => {
  const md = [
    "```quiz",
    '{ "stem": "旧围栏写法", "options": ["甲", "乙"], "answer": 0 }',
    "```",
    "",
    "<!--quiz id=c1 answer=A-->",
    "旧注释题。",
  ].join("\n")
  assert.deepEqual(scan(md).quizzes, [], "旧载体不再产题")
  assert.deepEqual(scan(md).problems.map(p => p.code), ["QUIZ_LEGACY_CARRIER", "QUIZ_LEGACY_CARRIER"])
  const html = renderMarkdown(md)
  assert.ok(html.includes("<pre"), "旧围栏按代码块渲染")
  assert.ok(!html.includes("data-md2s-quiz"), "不挂题目卡属性")
})
