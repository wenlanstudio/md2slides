"use strict"

/**
 * jsonQuiz.js — JSON 题面围栏块体的唯一归一（C′，2026-11-30）。
 *
 * 两个消费方，必须零漂移（「预览认得出的题，判分认不出」式漂移无处产生）：
 *   - scan（发布门）：collectQuizJson 在此之上加行号、id 去重与 W1 警告；
 *   - deck（core/quiz/fence.js）：展开成等价题面 tokens；结构坏到无法成题时
 *     不展开，原样渲染成代码块（老师一眼看见没生效，与题面围栏同哲学）。
 *
 * 判分口径字段（type/answer/options）与 normalizeJsonAnswer / stripOptionPrefix
 * 同源；宽松解析与 chart/wavedrom 同一份 relaxJson。本函数不管 id 与行号——
 * id 策略归各调用方（scan 的 usedIds 去重 + ADR-26 内容寻址；deck 直接吃
 * scan 记录，行号反查）。
 */

const { relaxJson } = require("../../render/blockSource")
const { stripOptionPrefix } = require("./options")
const { normalizeJsonAnswer } = require("./answers")

/** 围栏语言 → 缺省题型；JSON 的 type 只收 "judge"（且只写进 quiz-single）。 */
const QUIZ_JSON_FENCE_TYPE = {
  "quiz-single": "single",
  "quiz-multi": "multi",
  "quiz-fill": "fill",
  "quiz-essay": "essay",
}

/**
 * 难度口径（2026-11-30 定为五级整数星级，题库表结构设计 §3.3）：1 最易、5 最难，
 * 识记≈2 / 理解≈3 / 应用≈4 仅是作者指南。JSON 载体收数字（数字串宽容），
 * 旧载体不收 difficulty。
 */
function normalizeDifficulty(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5) {
    return value
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim())
    return n >= 1 && n <= 5 ? n : null
  }
  return null
}

const isPlainObject = v => !!v && typeof v === "object" && !Array.isArray(v)

/**
 * JSON 题面围栏块体 → 题面字段。
 *
 * @param {string} bodyText 围栏块体原文
 * @param {string} fenceVerb 围栏语言（quiz-single 一族）
 * @returns {{ok:false, code:string, message:string} |
 *           {ok:true, fields:object, problems:Array<{code,message}>}}
 *   ok:false 仅限「无法成题」的结构失败：JSON 读不出 / 非对象 / 缺 stem /
 *   single、multi 缺 options。其余问题（选项数不足、judge/fill/essay 带多余
 *   options、difficulty 越界、kp 路径坏、缺答案）进 problems——记录照常成题、
 *   展开照常进行，发布门记 problem 拒发。
 */
function parseJsonQuizBody(bodyText, fenceVerb) {
  const fenceType = QUIZ_JSON_FENCE_TYPE[fenceVerb]

  let spec
  try {
    spec = JSON.parse(relaxJson(String(bodyText ?? "").trim()))
  } catch (err) {
    return {
      ok: false,
      code: "QUIZ_JSON_UNREADABLE",
      message: `\`\`\`${fenceVerb} 块体不是合法 JSON（${err.message}）`,
    }
  }
  if (!isPlainObject(spec)) {
    return {
      ok: false,
      code: "QUIZ_JSON_UNREADABLE",
      message: `\`\`\`${fenceVerb} 块体必须是 JSON 对象`,
    }
  }

  const problems = []

  // ---- 题型：围栏语言即题型；"judge" 只在 quiz-single 里做书写糖 ----
  let type = fenceType
  let isJudge = false
  if (spec.type != null && spec.type !== fenceType) {
    if (fenceType === "single" && spec.type === "judge") {
      isJudge = true
    } else {
      problems.push({
        code: "BAD_ENUM",
        message: `${fenceVerb} 与 JSON type「${spec.type}」冲突（围栏语言即题型，judge 只写进 quiz-single）`,
      })
    }
  }
  type = isJudge ? "single" : type

  // ---- stem / options ----
  const stem = typeof spec.stem === "string" ? spec.stem.trim() : ""
  if (!stem) {
    return { ok: false, code: "QUIZ_NO_STEM", message: `${fenceVerb} 缺 stem（题干字符串）` }
  }
  const takesOptions = type === "single" || type === "multi"
  if (isJudge && spec.options != null) {
    problems.push({
      code: "QUIZ_JSON_FIELD",
      message: "quiz type=judge 不收 options（正确/错误由系统补）",
    })
  } else if (!takesOptions && type !== "judge" && spec.options != null) {
    problems.push({
      code: "QUIZ_JSON_FIELD",
      message: `${fenceVerb} 不收 options（fill/essay 只有题干）`,
    })
  }
  const options = isJudge ? ["正确", "错误"] : Array.isArray(spec.options) ? spec.options : []
  const optionRecs = options.map(raw => stripOptionPrefix(String(raw)))
  if (takesOptions && optionRecs.length === 0) {
    return { ok: false, code: "QUIZ_NO_OPTIONS", message: `${fenceVerb} 缺 options（选项字符串数组）` }
  }
  if (takesOptions && optionRecs.length) {
    const atLeast = type === "multi" ? 3 : 2
    if (optionRecs.length < atLeast) {
      problems.push({
        code: "QUIZ_JSON_FIELD",
        message: `${fenceVerb} 选项不足（${type} 至少 ${atLeast} 个）`,
      })
    }
  }
  if (type === "fill" && !stem.includes("______")) {
    problems.push({
      code: "QUIZ_JSON_FIELD",
      message: `${fenceVerb} fill 题干缺空位 ______（空位写进题干句中）`,
    })
  }

  // ---- answer / 计分参数 ----
  const answer = normalizeJsonAnswer(spec.answer, isJudge ? "judge" : type)
  if (answer === null && type !== "essay") {
    problems.push({
      code: "QUIZ_NO_ANSWER",
      message: `${fenceVerb} 缺 answer 或 answer 认不出（非 essay 必填，宁拒不猜）`,
    })
  }
  const shuffle =
    typeof spec.shuffle === "boolean" ? (spec.shuffle ? "yes" : "no") : spec.shuffle ?? "yes"

  // ---- 教学元数据 ----
  const difficulty = spec.difficulty != null ? normalizeDifficulty(spec.difficulty) : null
  if (spec.difficulty != null && difficulty === null) {
    problems.push({
      code: "BAD_ENUM",
      message: `${fenceVerb} difficulty 只收 1-5 整数星级（1 最易、5 最难；识记≈2 / 理解≈3 / 应用≈4）`,
    })
  }
  const kp = []
  if (spec.kp != null) {
    const kps = Array.isArray(spec.kp) ? spec.kp : [spec.kp]
    for (const item of kps) {
      if (typeof item !== "string" || !item.trim()) {
        problems.push({ code: "QUIZ_JSON_FIELD", message: "kp 须是字符串路径" })
        continue
      }
      const path = item.trim()
      if (/\s/.test(path) || path.includes("//")) {
        problems.push({
          code: "QUIZ_KP_PATH",
          message: `kp「${path}」须是章内相对路径（/ 分层，无空白、无连续 /）`,
        })
        continue
      }
      if (!kp.includes(path)) kp.push(path)
    }
  }
  let explanation = null
  if (spec.explain != null) {
    if (typeof spec.explain === "string") explanation = spec.explain.trim() || null
    else problems.push({ code: "QUIZ_JSON_FIELD", message: "explain 须是字符串" })
  }

  return {
    ok: true,
    fields: {
      id: spec.id == null ? null : String(spec.id),
      type,
      isJudge,
      stem,
      options: optionRecs,
      answer,
      point: spec.point,
      limit: spec.limit,
      min: spec.min,
      max: spec.max,
      shuffle,
      difficulty,
      kp,
      explanation,
    },
    problems,
  }
}

module.exports = { parseJsonQuizBody, QUIZ_JSON_FENCE_TYPE, normalizeDifficulty }
