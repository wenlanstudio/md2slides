C′ JSON 题面围栏：四种语言 + judge 糖 + 教学元数据。

```quiz-single
{
  "id": "CH2-001",
  "stem": "Hadoop 三种部署模式中，不启动任何守护进程的是哪一种？",
  "options": ["单机模式", "伪分布式", "完全分布式"],
  "answer": 0,
  "point": 2,
  "difficulty": 2,
  "kp": ["部署模式"],
  "explain": "单机模式无守护进程。"
}
```

```quiz-multi
{
  "id": "CH2-022",
  "stem": "伪分布式相比单机模式的关键差别有（多选）：",
  "options": ["使用 HDFS", "使用 YARN", "需要 SSH 免密", "改多个配置文件"],
  "answer": [0, 1, 2],
  "difficulty": 3,
  "kp": ["部署模式", "SSH免密/公钥认证"]
}
```

```quiz-single
{
  "id": "CH2-025",
  "type": "judge",
  "stem": "单机模式需要配置 SSH 免密登录才能运行 WordCount。",
  "answer": "F",
  "difficulty": 2
}
```

```quiz-fill
{
  "id": "CH2-032",
  "stem": "用于查看当前 Java 进程的命令是 ______。",
  "answer": "jps",
  "kp": "环境准备"
}
```

```quiz-essay
{
  "id": "CH2-046",
  "stem": "格式化 NameNode 做了什么？",
  "answer": "创建元数据存储目录并生成 clusterID。",
  "difficulty": 3,
  "explain": "讲义「格式化注意事项」。"
}
```

围栏里贴普通代码块不受影响：

```java
public class App { }
```
