C′ JSON 题面围栏的发布门校验：每一种坏法各一道。

```quiz-single
{ "stem": "缺 options 的单选", "answer": 0 }
```

```quiz-multi
{ "stem": "选项不足的多选", "options": ["甲", "乙"], "answer": [0] }
```

```quiz-single
{ "stem": "答案越界", "options": ["甲", "乙"], "answer": 5 }
```

```quiz-single
{ "stem": "题型冲突", "type": "multi", "options": ["甲", "乙", "丙"], "answer": [0] }
```

```quiz-fill
{ "stem": "没有答案的填空 ______" }
```

```quiz-single
{ "stem": "难度越界", "options": ["甲", "乙"], "answer": 0, "difficulty": 6 }
```

```quiz-single
{ "stem": "kp 带空白", "options": ["甲", "乙"], "answer": 0, "kp": "核心 配置" }
```

```quiz-essay
{ "stem": "essay 不收 options", "options": ["甲"], "answer": "答" }
```

```quiz-single
这块根本不是 JSON
```

```quiz-fill
{ "stem": "填空缺空位" }
```

```quiz-single
{ "stem": "没闭合的题", "options": ["甲", "乙"], "answer": 0 }
