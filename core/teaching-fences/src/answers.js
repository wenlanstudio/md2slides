"use strict"

/**
 * answers.js — 答案归一（SPEC §2.1）。
 *
 * 归一目标统一为「讲义书写顺序的 0 基序号」：
 *   single：字母 A–F（忽略大小写）或 0 基序号 → 整数
 *   multi ：字母串 "AC" → 0 基序号数组（判集合相等，顺序无关）
 *   fill  ：文本原样（trim，调用方精确匹配）
 *   essay ：可省（人工批改）
 *
 * 认不出返回 null——宁可发布门报「没设答案」，也不能猜错把分判反。
 * 0 基承 md2slides core/quiz/parse.js（抢答态已验证）；`answer` 永远指
 * 书写顺序，与选项乱序无关（SPEC §2.4：显示字母按当前顺序生成）。
 */

/**
 * @param {string|number|null} value answer 原文
 * @param {"single"|"multi"|"fill"|"essay"} [type] 题型（缺省按 single 处理）
 * @returns {number|number[]|string|null}
 */
function normalizeAnswer(value, type = "single") {
  if (value == null) return null
  if (type === "fill") return String(value).trim()
  if (type === "essay") return value == null ? null : String(value).trim() || null

  if (type === "multi") {
    const text = String(value).trim().toUpperCase()
    if (!/^[A-F]+$/.test(text)) return null
    return [...text].map(ch => ch.charCodeAt(0) - 65)
  }

  // single：字母或 0 基序号
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? value : null
  }
  const text = String(value).trim()
  if (/^[A-Fa-f]$/.test(text)) return text.toUpperCase().charCodeAt(0) - 65
  if (/^\d+$/.test(text)) return Number(text)
  return null
}

/**
 * JSON 题面围栏（quiz-single 一族）的答案归一：输出与 normalizeAnswer 同一
 * 口径（0 基序号 / 序号数组 / 文本），输入先认 JSON 原生形状再退字母串糖：
 *   single：0 基数字，或字母/数字字符串
 *   multi ：0 基数字数组（判集合相等），或字母串
 *   fill/essay：字符串
 *   judge：true/"T"/"正确" → 0；false/"F"/"错误" → 1
 *
 * 刻意不收 number[] 之外的数组形状（如字母数组 ["A","C"]）——宁拒不猜，
 * JSON 作者多打一层引号比判分判反便宜。multi 空数组返回 null 而不是 []。
 */
function normalizeJsonAnswer(value, type = "single") {
  if (value == null) return null

  if (type === "judge") {
    if (value === true) return 0
    if (value === false) return 1
    const text = String(value).trim().toUpperCase()
    if (text === "T" || text === "TRUE" || text === "正确") return 0
    if (text === "F" || text === "FALSE" || text === "错误") return 1
    return null
  }

  if (type === "fill" || type === "essay") {
    return typeof value === "string" ? (value.trim() || null) : null
  }

  if (type === "multi") {
    if (Array.isArray(value)) {
      if (!value.length) return null
      const indexes = []
      for (const item of value) {
        if (!Number.isInteger(item) || item < 0) return null
        indexes.push(item)
      }
      return indexes
    }
    const text = String(value).trim().toUpperCase()
    if (/^[A-F]+$/.test(text)) return [...text].map(ch => ch.charCodeAt(0) - 65)
    return null
  }

  // single
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? value : null
  }
  if (typeof value === "string") {
    const text = value.trim()
    if (/^[A-Fa-f]$/.test(text)) return text.toUpperCase().charCodeAt(0) - 65
    if (/^\d+$/.test(text)) return Number(text)
  }
  return null
}

module.exports = { normalizeAnswer, normalizeJsonAnswer }
