"use strict"
// 分栏符（<!-- begin/split/end -->）回归：围栏跟踪必须与真实 Markdown 同规则。
// 背景（2026-11-30 第7章）：```mat 开栏后内含一行 ```python demo（签名块），
// 朴素翻转把带 info string 的行当闭合线，从真闭合线起状态错一拍——后半篇的
// 分栏符全被当成"围栏内"静默吞掉（零诊断），deck 里分栏效果消失。

const test = require("node:test")
const assert = require("node:assert/strict")
const { JSDOM } = require("jsdom")

const { expandColumns } = require("../../core/split/cols")
const { compose } = require("../../core/compose")

const doc = () => new JSDOM("<!doctype html><html><body></body></html>").window.document

const GROUP = `<!-- begin 50:50 -->

\`\`\`python
print("left")
\`\`\`

<!-- split -->

\`\`\`python
print("right")
\`\`\`

<!-- end -->
`

test("围栏套围栏（mat 套 python demo 签名块）不吞后续分栏组", () => {
  // ```mat 开栏；带 info string 的 ```python demo 是内容不是闭合线
  const md = `#### 用法

\`\`\`mat
\`\`\`python demo
plot_wireframe(self, X, Y, Z)
\`\`\`

${GROUP}`
  const out = expandColumns(md)
  assert.equal(out.count, 1)
  assert.equal(out.diagnostics.length, 0)
  assert.ok(out.text.includes('<div class="cols cols-2">'))
})

test("~~~ 不闭合 ``` 围栏：字符不同互不干扰", () => {
  // 外层 ``` 围栏内：~~~ 行、分栏符都是字面内容（不展开、零诊断）；
  // ``` 闭合后标记恢复生效
  const md = [
    "```python",
    "~~~",
    "<!-- begin 30:70 -->",
    "<!-- end -->",
    "```",
    "",
    GROUP
  ].join("\n")
  const out = expandColumns(md)
  assert.equal(out.count, 1)
  assert.equal(out.diagnostics.length, 0)
  assert.ok(out.text.includes("<!-- begin 30:70 -->")) // 围栏内标记原样保留
  assert.ok(out.text.includes('<div class="cols cols-2">'))
})

test("闭合线须数量不少于开栏：4 反引号围栏吞掉内部 ``` 与标记", () => {
  const md = `\`\`\`\`
<!-- begin 30:70 -->
\`\`\`

${GROUP}`
  const out = expandColumns(md)
  assert.equal(out.count, 0)
  assert.ok(!out.text.includes("cols"))
})

test("4 空格缩进的 ``` 是缩进代码块不是围栏，不吞标记", () => {
  const md = `    \`\`\`python
    print("缩进代码块")
    \`\`\`

${GROUP}`
  const out = expandColumns(md)
  assert.equal(out.count, 1)
  assert.ok(out.text.includes('<div class="cols cols-2">'))
})

test("compose 端到端：围栏套围栏后分栏组进最终 html（jsdom）", () => {
  const md = `---
title: 分栏回归
---

\`\`\`mat
\`\`\`python demo
plot_wireframe(self, X, Y, Z)
\`\`\`

${GROUP}`
  const deck = compose(md, { document: doc() })
  assert.equal(deck.columns, 1)
  assert.equal((deck.html.match(/cols cols-2/g) || []).length, 1)
  assert.equal((deck.html.match(/class="col"/g) || []).length, 2)
})
