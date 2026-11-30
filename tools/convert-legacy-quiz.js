"use strict"

/**
 * convert-legacy-quiz.js — 旧双轨题面 → JSON 题面围栏（C′，ADR-28 修订：历史载体退役）。
 *
 * 用法：
 *   node tools/convert-legacy-quiz.js <file.md | dir> [--dry] [--report <path>]
 * 目录时递归处理全部 *.md。先 --dry 看报告；正式跑之前自行备份（一次性迁移工具，
 * 转换不可逆）。
 *
 * 规则：
 *   - 结构识别用现行 scan()（旧载体仍解析），题面字段取 scan 记录——字母已剥、
 *     answer 已归一 0 基、judge 尚未归一（此处的单选两选项判断要糖化）。
 *   - difficulty / kp 从开栏 info-string 原文补（scan 记 UNKNOWN_PARAM，参数原文仍在）。
 *   - 紧随题面围栏（允许空行）的 ```explain 围栏 → explain 键，一并从产物删除。
 *   - 单选且选项恰为 [正确,错误] → 判断糖：{type:"judge", answer:"T"/"F"}，不写 options。
 *   - answer 优先写字母（A.–F.）/字母串（对齐书写习惯）；超出范围写数字/数组。
 *   - id：显式保留；内容寻址（q-*，autoId）省略——重扫自动生成同键。
 *   - shuffle=yes / limit=30 / min、max 空 省略。
 *   - 注释族（<!--quiz-->）：存量为 0（2026-11-30 全量核查），遇到只报告不转换。
 */

const fs = require("fs")
const path = require("path")
const { scan, parseFenceInfo, parseParams } = require("../core/teaching-fences")

const RE_FENCE_OPEN = /^\s{0,3}(`{3,})(.*)$/
const RE_FENCE_CLOSE = /^\s{0,3}`{3,}\s*$/
const RE_LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,2}[.)])\s+(.+)$/

const isBlank = l => !l || !l.trim()

const letter = idx => (idx >= 0 && idx < 6 ? String.fromCharCode(65 + idx) : null)

/** answer → 书写友好的 JSON 值（字母优先，超出回退数字/数组/文本） */
function answerToJson(answer, type) {
  if (answer === null || answer === undefined) return undefined
  if (type === "fill" || type === "essay") return answer
  if (Array.isArray(answer)) {
    if (answer.every(a => a >= 0 && a < 6)) return answer.map(a => letter(a)).join("")
    return answer
  }
  return letter(answer) ?? answer
}

/** 单选两选项 [正确,错误] → 判断糖 */
function judgeOf(options, answer) {
  if (options.length !== 2) return null
  const texts = options.map(o => o.text)
  if (texts[0] !== "正确" || texts[1] !== "错误") return null
  if (answer !== 0 && answer !== 1) return null
  return { type: "judge", answer: answer === 0 ? "T" : "F" }
}

/** 找题面围栏之后（允许空行）紧跟的 ```explain 围栏，返回 {start,end,body}（0 基行区间） */
function pairedExplain(lines, afterIdx) {
  let j = afterIdx
  while (j < lines.length && isBlank(lines[j])) j++
  const open = RE_FENCE_OPEN.exec(lines[j])
  if (!open) return null
  const info = parseFenceInfo(open[2])
  if (!info || info.verb !== "explain") return null
  const ticks = open[1].length
  let k = j + 1
  const body = []
  while (k < lines.length && !new RegExp(`^\\s{0,3}\`{${ticks},}\\s*$`).test(lines[k])) {
    body.push(lines[k])
    k++
  }
  if (k >= lines.length) return null // 未闭合，不认
  return { start: j, end: k + 1, body: body.join("\n").trim() || null }
}

/** 开栏 info-string 里的 difficulty / kp 原文（scan 只报 UNKNOWN_PARAM，值要自己拿） */
function rawMeta(infoLine) {
  const open = RE_FENCE_OPEN.exec(infoLine)
  const info = open ? parseFenceInfo(open[2]) : null
  if (!info || !info.params) return {}
  const out = {}
  if (info.params.difficulty != null) {
    const n = Number(String(info.params.difficulty).trim())
    if (Number.isInteger(n) && n >= 1 && n <= 5) out.difficulty = n
  }
  if (info.params.kp != null) {
    out.kp = String(info.params.kp)
      .split(",")
      .map(s => s.trim())
      .filter(Boolean)
  }
  return out
}

function convertOne(md) {
  const scanned = scan(md)
  const lines = md.split("\n")
  const report = { found: scanned.quizzes.length, converted: 0, skipped: [], notes: [] }

  // 收集编辑：{start, end, replacement}（0 基，含头不含尾）
  const edits = []
  for (const quiz of scanned.quizzes) {
    if (quiz.source !== "fence") {
      report.skipped.push({ line: quiz.line, id: quiz.id, reason: "注释族存量遇到 0 例，工具不支持，请手转" })
      continue
    }
    if (!quiz.lineStart || !quiz.lineEnd) continue

    const openLine = lines[quiz.line - 1] ?? ""
    const meta = rawMeta(openLine)
    const explain = pairedExplain(lines, quiz.lineEnd - 1)

    const judge = quiz.type === "single" ? judgeOf(quiz.options, quiz.answer) : null
    const obj = {}
    if (!quiz.autoId) obj.id = quiz.id
    if (judge) {
      obj.type = judge.type
      obj.stem = quiz.stem
      obj.answer = judge.answer
    } else {
      obj.stem = quiz.stem
      if (quiz.type !== "single") obj.type = quiz.type
      if (quiz.options.length) obj.options = quiz.options.map(o => o.text)
      const ans = answerToJson(quiz.answer, quiz.type)
      if (ans !== undefined) obj.answer = ans
    }
    if (quiz.point !== 5) obj.point = quiz.point
    if (quiz.limit !== 30) obj.limit = quiz.limit
    if (quiz.min != null) obj.min = quiz.min
    if (quiz.max != null) obj.max = quiz.max
    if (quiz.shuffle !== "yes") obj.shuffle = quiz.shuffle
    if (meta.difficulty != null) obj.difficulty = meta.difficulty
    if (meta.kp) obj.kp = meta.kp
    if (explain && explain.body) obj.explain = explain.body

    const verb = `quiz-${judge ? "single" : quiz.type}`
    const body = JSON.stringify(obj, null, 2)
    const replacement = ["```" + verb, ...body.split("\n"), "```"]
    const end = explain ? explain.end : quiz.lineEnd - 1
    edits.push({ start: quiz.lineStart - 1, end, replacement })
    if (judge) report.notes.push({ line: quiz.line, note: "判断糖化（两选项单选 → type=judge）" })
    if (explain) report.notes.push({ line: quiz.line, note: "explain 围栏并入 explain 键" })
    report.converted++
  }

  // 从后往前应用
  edits.sort((a, b) => b.start - a.start)
  for (const edit of edits) {
    lines.splice(edit.start, edit.end - edit.start, ...edit.replacement)
  }

  // 回验：重扫转换产物，题目数应一致、无新 problem
  const after = scan(lines.join("\n"))
  report.afterQuizzes = after.quizzes.length
  report.afterProblems = after.problems.map(p => ({ code: p.code, line: p.line }))
  report.md = lines.join("\n")
  return report
}

function main() {
  const args = process.argv.slice(2)
  const dry = args.includes("--dry")
  const reportPath = args.includes("--report") ? args[args.indexOf("--report") + 1] : null
  const target = args.find(a => !a.startsWith("--"))
  if (!target) {
    console.error("用法：node tools/convert-legacy-quiz.js <file.md | dir> [--dry] [--report r.json]")
    process.exit(1)
  }

  const files = []
  const walk = p => {
    const st = fs.statSync(p)
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) {
        if (name === "node_modules" || name === ".git" || name === "target") continue
        walk(path.join(p, name))
      }
    } else if (p.endsWith(".md")) {
      files.push(p)
    }
  }
  walk(target)

  const report = { files: [], totals: { found: 0, converted: 0, changedFiles: 0 } }
  for (const file of files) {
    const md = fs.readFileSync(file, "utf8")
    if (!/^\s{0,3}```quiz(\s|$)/m.test(md) && !/^\s{0,3}<!--quiz/m.test(md)) continue
    const r = convertOne(md)
    report.totals.found += r.found
    report.totals.converted += r.converted
    const changed = !dry && r.converted > 0
    if (changed) {
      fs.writeFileSync(file, r.md)
      report.totals.changedFiles++
    }
    report.files.push({
      file,
      found: r.found,
      converted: r.converted,
      afterQuizzes: r.afterQuizzes,
      afterProblems: r.afterProblems,
      skipped: r.skipped,
      notes: r.notes,
      written: changed,
    })
  }

  const text = JSON.stringify(report, null, 2)
  if (reportPath) fs.writeFileSync(reportPath, text)
  console.log(text)
  console.error(
    `共 ${report.totals.found} 题旧载体，转换 ${report.totals.converted}，改写文件 ${report.totals.changedFiles}${dry ? "（--dry 未写盘）" : ""}`
  )
}

main()
