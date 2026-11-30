"use strict"

/**
 * core/quiz/fence.js — JSON 题面围栏 → token 展开（题面语法的渲染侧）。
 *
 * 2026-11-10 双轨裁决引入 ```quiz 题面围栏；**2026-11-30 C′ 修订：旧双轨退役**，
 * 题目唯一载体 = JSON 题面围栏（```quiz-single 一族，围栏语言即题型、info-string
 * 零参数、块体是题目 JSON）。本规则把 JSON 围栏展开成「等价注释标记 + 题面 tokens」：
 * registerQuiz 的行号反查 scan 记录机制原样保留——判分口径（judge 归一、0 基答案、
 * 五级星级）自动与发布门同源，两侧不可能漂移。
 *
 * 实现选择「token 级编译期展开」，而不是渲染后替换 DOM，也不是新增题目卡渲染器：
 *   一个 JSON fence token → 等价的 html_block 标记 + 题面二次解析出的 tokens。
 * 于是 quiz/parse.js 的 registerQuiz 一字不改就认得它，题干段落与选项列表照旧
 * 拿 data-md2s-quiz* 属性；分页、切页续块、元素游走、IR、PPTX、classbuzz 宿主
 * 全部零改动复用。题面走的是**同一个** markdown-it 实例，所以 `$…$` / `$$…$$`
 * 由 registerMath 的 KaTeX 规则渲染，加粗、行内代码、图片、表格同样白捡——
 * 这就是「内嵌二次解析」。
 *
 * 与载荷围栏的分野（务必别混）：载荷围栏 = 块体即秘密，fencePolicy 默认 hide，
 * 学生版整块删；题面围栏 = 块体即题面，必须完整进放映/PPTX/学生版。本规则
 * 在 fencePolicy 之前把 fence token 换掉，因此 hide 表碰不到它。
 *
 * JSON 读不出时**不展开**：原样渲染成代码块，老师能一眼看出这题没生效
 * （宁拒不猜、不静默吞笔误）。
 */

const { QUIZ_JSON_FENCE_VERBS, parseJsonQuizBody } = require("../teaching-fences")

/** info-string：首词动词 + 参数体（JSON 围栏参数体必须为空，校验在 scan）。 */
const RE_INFO = /^\s*([A-Za-z][\w-]*)\b\s*([\s\S]*)$/

/**
 * 挂到 markdown-it 实例上。必须在 registerQuiz 之后调用——规则要排在 quiz
 * **之前**（ruler.after("block") 后注册的会插到更前面，用 before 才稳）。
 *
 * @param {object} instance markdown-it 实例
 * @returns {object} instance（链式）
 */
function registerQuizFence(instance) {
  instance.core.ruler.before("quiz", "quizFence", state => {
    // 二次解析会递归跑同一条 core 链；块体里再出现题面围栏不再展开，
    // 否则一份讲义里嵌语法示例就能把解析器带进递归。
    if (state.env && state.env.__quizFenceNested) return false

    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      if (token.type !== "fence") continue
      const m = RE_INFO.exec(String(token.info ?? "").trim())
      if (!m) continue
      const fenceVerb = m[1].toLowerCase()
      if (!QUIZ_JSON_FENCE_VERBS.has(fenceVerb)) continue

      // ---- JSON 题面围栏（C′）：块体 JSON → 等价题面 tokens ----
      // 字段归一与发布门同一份 parseJsonQuizBody；marker 只写可读性参数——
      // registerQuiz 按标记行号反查 scan 记录拿 id/answer/limit，真正的判分
      // 口径来自 scan，两侧不可能漂移。JSON 读不出时不展开，原样渲染成
      // 代码块（老师一眼看见没生效）。
      const parsed = parseJsonQuizBody(String(token.content ?? ""), fenceVerb)
      if (!parsed.ok) continue
      const fields = parsed.fields
      // 选项合成带生成字母（A.–F.，与作者手写字母同观感；>6 个不编字母）。
      // 放映乱序的显示字母由平台按班生成，不取自这里的字母。
      const letterOf = idx => (idx < 6 ? `${String.fromCharCode(65 + idx)}. ` : "")
      const innerMd = fields.options.length
        ? `${fields.stem}\n\n${fields.options.map((o, idx) => `- ${letterOf(idx)}${o.text}`).join("\n")}`
        : fields.stem

      // 二次解析：同一个实例 ⇒ 同一套插件 / KaTeX / 行内规则。
      // env 是浅拷贝，避免把嵌套标记写回外层（footnote 等插件也吃 env）。
      const innerEnv = Object.assign({}, state.env || {}, { __quizFenceNested: true })
      const inner = instance.parse(innerMd, innerEnv)

      // 题干/选项在原文里没有逐行对应（源是 JSON），整块指回围栏行区间；
      // 渲染层的 data-src-* 与 IR 的 block.srcRange 据此「点击幻灯片跳源码围栏」。
      const fenceStart = token.map ? token.map[0] : 0
      const fenceEnd = token.map ? token.map[1] : fenceStart + 1
      for (const t of inner) {
        if (t.map) t.map = [fenceStart, fenceEnd]
      }
      // 内层整条 core 链已经把 inline 解析过一遍；这些 tokens 插回主流后，
      // 外层的 inline / text_join 还会再跑一次。清掉 children，把行内解析
      // 统一交给主链做一次——否则题干与每个选项的文字会渲染两遍。
      for (const t of inner) {
        if (t.type === "inline") t.children = []
      }

      const marker = new state.Token("html_block", "", 0)
      const readable = [
        fields.id ? `id=${fields.id}` : "",
        fields.isJudge ? "type=judge" : `type=${fields.type}`,
        `point=${fields.point ?? 5}`,
      ]
        .filter(Boolean)
        .join(" ")
      marker.content = `<!--quiz ${readable}-->\n`
      marker.block = true
      // marker.map[0] = 围栏开栏行（0 基）：quizRule 的行号反查正是它 +1
      if (token.map) marker.map = [fenceStart, fenceStart + 1]

      tokens.splice(i, 1, marker, ...inner)
      i += inner.length // marker 交给后续 quiz 规则消费，跳过刚插入的块体 tokens
    }
    return false
  })
  return instance
}

module.exports = { registerQuizFence }
