"use strict"

/**
 * scan.js — 文档级扫描：一份 md → 全部教学结构 + 校验结果。
 *
 * 自写行状态机、不绑 markdown 库，理由：
 *  - 教学指令的识别是行级/块级模式匹配（注释行、围栏开闭、列表行），完整 AST
 *    反而引入宿主差异——markdown-it 与 muya 的 token/节点模型不同，行文本唯一；
 *  - 发布校验（wenshu 经引擎）要的是「结构和问题」，不是渲染树；
 *  - 「md 产物按行区间删除」（SPEC §七）本来就以行为单位，行号在此一处生成。
 *
 * 校验哲学（SPEC §六）：任一 problem 拒发；warnings 只提示不拦。
 * 为什么普通代码块要整体跳过：```java 块里贴一段 <!--quiz--> 示例是讲义常态，
 * 不跟踪围栏开闭就会把示例当代码——md2slides 在 token 流上天然正确，行状态机
 * 必须自己跟踪。
 */

const { parseCommand, RE_MARK } = require("./command")
const { autoQuizId } = require("./autoid")
const { parseFenceInfo } = require("./fence")
const { parseParams, toInt } = require("./params")
const { normalizeAnswer } = require("./answers")
const { stripOptionPrefix, hasPositionDependency } = require("./options")
const { parseJsonQuizBody } = require("./jsonQuiz")
const { COMMAND_VERBS, FENCE_VERBS, QUIZ_JSON_FENCE_VERBS, ASSERT_VERBS, PARAM_KEYS } = require("./verbs")

/** 块级阻断物：quiz 结构被它们打断即判无效（题干归属必须唯一可判，SPEC §2.2）。 */
const RE_HEADING = /^\s{0,3}#{1,6}\s/
const RE_BLOCKQUOTE = /^\s{0,3}>/
const RE_TABLE = /^\s{0,3}\|/
/** 选项列表项：bullet 或有序（承 md2slides：两种列表都当选项载体）。 */
const RE_LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,2}[.)])\s+(.+)$/

const QUIZ_TYPES = new Set(["single", "multi", "fill", "essay"])

/**
 * @param {string} md 讲义全文
 * @param {object} [_opts] 保留位（曾经有 requireIds 开关——发布态强制 id。
 *   ADR-26 后 quiz 缺省 id 改内容寻址、step/fill 缺省顺序号，位置错位与跨讲义
 *   撞 key 两个根因都已消除，发布不再强制 id，开关整体退役）。
 * @returns {{marks: Array, fences: Array, quizzes: Array, steps: Array, fills: Array,
 *            problems: Array, warnings: Array}}
 */
function scan(md, _opts = {}) {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n")
  const out = { marks: [], fences: [], quizzes: [], steps: [], fills: [], problems: [], warnings: [] }
  const problem = (code, line, message, verb) =>
    out.problems.push(verb ? { code, line, message, verb } : { code, line, message })
  const warning = (code, line, message) => out.warnings.push({ code, line, message })

  const usedIds = { quiz: new Map(), step: new Map(), fill: new Map() }
  const seq = { quiz: 0, step: 0, fill: 0 }
  let currentStep = null

  // ---- frontmatter 整块跳过（仅文档头 --- 围栏；fm 教学字段的校验归 wenshu）----
  let i = 0
  if (lines[0]?.trim() === "---") {
    i = 1
    while (i < lines.length && lines[i].trim() !== "---") i++
    i++
  }

  while (i < lines.length) {
    const line = lines[i]

    // ---- 围栏（教学或普通都跟踪开闭；体内一切标记作废）----
    const fenceOpen = /^\s{0,3}(`{3,})(.*)$/.exec(line)
    if (fenceOpen) {
      const ticks = fenceOpen[1].length
      const startLine = i + 1
      const bodyStart = i + 1                  // 0 基：块体第一行
      const body = []
      i++
      while (i < lines.length && !new RegExp(`^\\s{0,3}\`{${ticks},}\\s*$`).test(lines[i])) {
        body.push(lines[i])
        i++
      }
      const closed = i < lines.length
      const bodyEnd = i                       // 0 基：闭合行（未闭合时 = 文末）
      if (closed) i++
      // 1 基半开右端 [lineStart, lineEnd)：i 此刻是 0 基的「闭合行之后」，
      // 换成 1 基行号要 +1。少这一格曾让 derive 删载荷围栏时残留孤立的 ```，
      // 那个反引号会吃掉后一个代码块的开栏行。
      const lineEnd = i + 1

      const info = parseFenceInfo(fenceOpen[2])
      if (!info) continue // 空 info：普通代码块，整体跳过（体内标记作废）
      if (info.verb === "quiz") {
        // 旧 ```quiz 题面围栏已退役（C′，2026-11-30）：按代码块跳过 + 拒发提示，
        // 不静默吞——存量已全量转 JSON 围栏，新写法见 SPEC §2.0 C 轨
        problem("QUIZ_LEGACY_CARRIER", startLine,
          "```quiz 题面围栏已退役，请改用 quiz-single/quiz-multi/quiz-fill/quiz-essay（JSON 题面围栏）", "quiz")
        continue
      }
      if (!FENCE_VERBS.has(info.verb) && !QUIZ_JSON_FENCE_VERBS.has(info.verb)) {
        continue // 普通代码块：整体跳过（体内标记作废）
      }
      const params = info.params
      if (params === null) {
        problem("PARAMS_UNREADABLE", startLine, "围栏参数读不出（JSON 与 key=val 都失败）", info.verb)
        continue
      }
      validateParams(info.verb, params, startLine, problem)

      // JSON 题面围栏（C′）：块体是题目 JSON，归一成同一份 quiz 结构。
      // 与题面围栏一样不进 out.fences——题面不是秘密，不能被按 fences 的
      // 批量剥离误删；秘密（answer/explain 键）由学生版派生在 JSON 层删。
      if (QUIZ_JSON_FENCE_VERBS.has(info.verb)) {
        if (!closed) {
          problem("QUIZ_FENCE_UNCLOSED", startLine,
            `\`\`\`${info.verb} 围栏没有闭合行（块体会一直吃到文末）`, info.verb)
        }
        collectQuizJson(info.verb, body.join("\n"), out,
          { usedIds, seq, problem, warning },
          { lineStart: startLine, lineEnd })
        continue
      }

      const fence = {
        verb: info.verb,
        params,
        body: body.join("\n"),
        lineStart: startLine,
        lineEnd,
      }
      out.fences.push(fence)
      if (ASSERT_VERBS.has(info.verb)) {
        if (!currentStep) {
          problem("ASSERT_ORPHAN", startLine,
            `断言围栏（${info.verb}）出现在首个 step 之前，无处归属`, info.verb)
        } else {
          currentStep.asserts.push(fence)
        }
      }
      continue
    }

    // ---- 注释标记行 ----
    const mark = parseCommand(line)
    if (mark) {
      if (mark.verb === "quiz") {
        // 旧 <!--quiz--> 注释题已退役（C′，2026-11-30）：当普通注释跳过 + 拒发提示
        problem("QUIZ_LEGACY_CARRIER", i + 1,
          "<!--quiz--> 注释题已退役，请改用 quiz-single/quiz-multi/quiz-fill/quiz-essay（JSON 题面围栏）", "quiz")
        i++
        continue
      }
      if (!COMMAND_VERBS.has(mark.verb)) { i++; continue } // 分栏等普通注释
      const rec = { verb: mark.verb, params: null, line: i + 1, raw: line.trim() }
      out.marks.push(rec)

      if (mark.verb === "check-file") {
        rec.params = parseParams(mark.paramsRaw)
        if (rec.params === null) {
          problem("PARAMS_UNREADABLE", rec.line, "标记参数读不出，已当普通注释保留", mark.verb)
          i++; continue
        }
        validateParams("check-file", rec.params, rec.line, problem)
        if (currentStep) currentStep.asserts.push({ verb: "check-file", params: rec.params, line: rec.line })
        else problem("ASSERT_ORPHAN", rec.line, "断言标记（check-file）出现在首个 step 之前", "check-file")
        i++; continue
      }

      rec.params = parseParams(mark.paramsRaw)
      if (rec.params === null) {
        problem("PARAMS_UNREADABLE", rec.line,
          "标记参数读不出（JSON 与 key=val 都失败），已当普通注释保留——请检查写法", mark.verb)
        i++; continue
      }
      validateParams(mark.verb, rec.params, rec.line, problem)

      if (mark.verb === "step") {
        const { explicit, fallback } = takeId(rec, "step", usedIds, seq, problem)
        const id = explicit ?? fallback
        const step = {
          id,
          name: rec.params.name ?? id,
          point: toInt(rec.params.point) ?? 7,
          line: rec.line,
          asserts: [],
        }
        out.steps.push(step)
        currentStep = step
        i++
        continue
      }
      if (mark.verb === "fill") {
        const { explicit, fallback } = takeId(rec, "fill", usedIds, seq, problem)
        const id = explicit ?? fallback
        i = collectFill(lines, i, { id, params: rec.params, line: rec.line }, out)
        continue
      }
      i++
      continue
    }

    i++
  }
  return out
}

function clampLimit(raw) {
  const n = toInt(raw)
  if (n == null) return 30
  return Math.min(300, Math.max(5, n))
}

// ---------------------------------------------------------------------------
// JSON 题面围栏（quiz-single 一族，C′）：块体 JSON → 同一份 quiz 结构。
// 字段归一唯一实现在 src/jsonQuiz.js（deck 展开同源）；本函数只补 scan 特有
// 的三件事：行号、id 去重（显式冲突 + 指纹撞显式 id）、W1 位置依赖警告。
// ---------------------------------------------------------------------------

/**
 * 把一道 JSON 题归一成与 collectQuiz 相同的 quiz 记录，差异只有三处：
 *   - source: "json"，lineStart/lineEnd 同题面围栏（1 基半开区间）
 *   - 新增教学元数据 difficulty / kp / explanation（旧载体为 null/[]，wenshu
 *     侧按可空字段映射，ADR-27 身份域不受影响）
 *   - judge 是书写糖：归一成 ["正确","错误"] 两选项单选再入库，存储层仍是四种
 *
 * 结构无效时题目不入 quizzes（围栏原样保留，问题挂 problems）。
 */
function collectQuizJson(verb, bodyText, out, ctx, span) {
  const { usedIds, seq, problem, warning } = ctx
  const line = span.lineStart

  const parsed = parseJsonQuizBody(bodyText, verb)
  if (!parsed.ok) {
    problem(parsed.code, line, parsed.message, verb)
    return
  }
  const f = parsed.fields
  for (const p of parsed.problems) problem(p.code, line, p.message, verb)

  // ---- id：显式优先，缺省内容寻址（指纹 = type + stem + 选项文本，同 ADR-26）----
  const { explicit, fallback } = takeId({ params: { id: f.id }, line }, "quiz", usedIds, seq, problem)
  const quiz = {
    id: fallback,
    type: f.type,
    answer: f.answer,
    point: toInt(f.point) ?? 5,
    limit: clampLimit(f.limit),
    min: toInt(f.min),
    max: toInt(f.max),
    shuffle: f.shuffle,
    stem: f.stem,
    options: f.options,
    line,
    source: "json",
    lineStart: span.lineStart,
    lineEnd: span.lineEnd,
    autoId: !explicit,
    difficulty: f.difficulty,
    kp: f.kp,
    explanation: f.explanation,
  }
  if (!explicit) {
    quiz.id = autoQuizId(quiz)
    const prev = usedIds.quiz.get(quiz.id)
    if (prev) {
      problem("QUIZ_DUPLICATE_ID", line, `quiz id「${quiz.id}」与第 ${prev} 行重复`, "quiz")
    } else {
      usedIds.quiz.set(quiz.id, line)
    }
  } else {
    quiz.id = explicit
  }

  if (Array.isArray(quiz.answer) && quiz.answer.some(a => a >= quiz.options.length)) {
    problem("QUIZ_ANSWER_OUT_OF_RANGE", line,
      `quiz「${quiz.id}」answer 超出选项范围（${quiz.options.length} 个选项）`, verb)
  } else if (typeof quiz.answer === "number" && quiz.options.length && quiz.answer >= quiz.options.length) {
    problem("QUIZ_ANSWER_OUT_OF_RANGE", line,
      `quiz「${quiz.id}」answer 超出选项范围（${quiz.options.length} 个选项）`, verb)
  }
  if (!["yes", "no"].includes(quiz.shuffle)) {
    problem("BAD_ENUM", line, `quiz「${quiz.id}」shuffle 只认 yes/no`, verb)
    quiz.shuffle = "yes"
  }

  // W1：与围栏族同一条位置依赖提示
  if (quiz.shuffle !== "no" && (quiz.type === "single" || quiz.type === "multi") && quiz.options.length >= 3) {
    if (hasPositionDependency(quiz.options.map(o => o.text))) {
      warning("SHUFFLE_POSITION_DEPENDENT", line,
        `quiz「${quiz.id}」选项疑似依赖字母或位置（如「以上都对」），建议 shuffle=no`)
    }
  }

  out.quizzes.push(quiz)
}

// ---------------------------------------------------------------------------
// fill 作答区：标记之后到下一个块级边界（指令标记/围栏/标题）为止（SPEC §3.3）
// ---------------------------------------------------------------------------

const isBlank = l => !l || !l.trim()

function collectFill(lines, i, info, out) {
  let j = i + 1
  const contentLines = []
  while (j < lines.length && !RE_HEADING.test(lines[j]) && !/^\s{0,3}`{3,}/.test(lines[j]) &&
         !RE_MARK.test(lines[j])) {
    contentLines.push(lines[j])
    j++
  }
  while (contentLines.length && isBlank(contentLines[contentLines.length - 1])) contentLines.pop()
  out.fills.push({
    id: info.id,
    min: toInt(info.params.min),
    max: toInt(info.params.max),
    line: info.line,
    contentLines,
  })
  return j
}

// ---------------------------------------------------------------------------
// 公共校验
// ---------------------------------------------------------------------------

/** 缺省 id 前缀：step/fill 按顺序号计（文档内唯一即可）；quiz 走内容寻址（autoid.js）。 */
const ID_PREFIX = { step: "s", fill: "f" }

/**
 * id 两规则（SPEC §一.3，ADR-26 修订）：显式 id 文档内唯一、缺省走各自动词的
 * 缺省策略。quiz 的内容寻址需要题面指纹，所以这里只做显式检查 + 顺序号占位，
 * quiz 的正身在 collectQuiz 组装完题面后替换（autoQuizId）。
 *
 * 顺序号按「第几个」计——自动号要跟讲课顺序对得上，只数缺 id 的会错位。
 *
 * @returns {{explicit: string|null, fallback: string}} explicit = 教师起名；
 *   fallback = 顺序占位号（quiz 用后即弃，step/fill 直接当正身）。
 */
function takeId(rec, verb, usedIds, seq, problem) {
  seq[verb] += 1
  const explicit = rec.params.id ? String(rec.params.id) : null
  if (explicit) {
    const prev = usedIds[verb].get(explicit)
    if (prev) {
      problem(`${verb.toUpperCase()}_DUPLICATE_ID`, rec.line, `${verb} id「${explicit}」与第 ${prev} 行重复`, verb)
    } else {
      usedIds[verb].set(explicit, rec.line)
    }
  }
  return { explicit, fallback: `${ID_PREFIX[verb] ?? "q"}${seq[verb]}` }
}

function validateParams(verb, params, line, problem) {
  const allowed = PARAM_KEYS[verb]
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) {
      problem("UNKNOWN_PARAM", line, `${verb} 的参数「${key}」不认识`, verb)
    }
  }

  // required（SPEC §六#2/§三）。check-code 二选一：path=（body 档，章工作目录内
  // 文件）或 class=（project 档，学生工程类名——姓名包名路径每人不同写不死）。
  if (verb === "check-code") {
    if (!params.path && !params.class) {
      problem("REQUIRED_MISSING", line, "check-code 缺必填参数 path= 或 class=（project 档用 class=）", verb)
    } else if (params.path && params.class) {
      problem("UNKNOWN_PARAM", line, "check-code 的 path= 与 class= 二选一", verb)
    }
  } else {
    const required = { "check-file": "path", "match-output": "run", "sql-result": "db" }[verb]
    if (required && !params[required]) {
      problem("REQUIRED_MISSING", line, `${verb} 缺必填参数 ${required}=`, verb)
    }
  }
  if (params.class && /[/\\]|\.\./.test(params.class)) {
    problem("BAD_ENUM", line, "check-code class= 是类名，不含路径分隔符", verb)
  }

  // enum（错值宽容处理：报 problem，消费方按默认走）
  const enums = {
    "check-file": { key: "mode", values: ["present", "absent"] },
    "check-code": { key: "mode", values: ["loose", "strict"] },
  }[verb]
  if (enums && params[enums.key] && !enums.values.includes(params[enums.key])) {
    problem("BAD_ENUM", line, `${verb} ${enums.key}= 只认 ${enums.values.join("/")}`, verb)
  }
  if (params.judge && !["local", "server"].includes(params.judge)) {
    problem("BAD_ENUM", line, `${verb} judge= 只认 local/server`, verb)
  }

  // 路径安全：禁绝对路径与 .. 逃逸（SPEC §3.2，同 file= 规矩）
  for (const key of ["path", "stdin"]) {
    if (params[key] && isUnsafePath(params[key])) {
      problem("BAD_PATH", line, `${verb} ${key}「${params[key]}」须是章工作目录内相对路径（禁绝对路径与 ..）`, verb)
    }
  }
}

function isUnsafePath(p) {
  const text = String(p)
  if (/^[A-Za-z]:[\\/]/.test(text)) return true
  if (text.startsWith("/") || text.startsWith("\\")) return true
  return text.split(/[\\/]/).includes("..")
}

module.exports = { scan }
