# 电商商家 Agent 与自动化评测

[![Merchant CI](https://github.com/baoshun-wu/merchant-agent-evaluation/actions/workflows/ci.yml/badge.svg)](https://github.com/baoshun-wu/merchant-agent-evaluation/actions/workflows/ci.yml)
[**在线演示**](https://baoshun-wu.github.io/merchant-agent-evaluation/) · [失败案例](https://baoshun-wu.github.io/merchant-agent-evaluation/#failed) · [回归测试](agent-ts/test/quote.test.ts) · [实验数据](reports)

买家订了 3 个云杉刻字杯，合计 312 元。后来他问「换成远山杯，含刻字合计多少钱？」旧系统仍然报 312 元。远山杯其实不支持刻字。

**这个项目追踪一次请求如何选中商品、调用工具、核对报价，并在换款时阻止系统沿用旧答案。** 点击下图可以切换三段离线对话、展开执行轨迹，并逐条查看保留集结果。无需登录、下载或模型密钥。

[![换款后拒绝错误刻字报价，下一轮正确返回远山杯 750 ml；右侧为 80 条保留题的首次结果](docs/showcase.png)](https://baoshun-wu.github.io/merchant-agent-evaluation/)

## 一次换款如何影响报价

| 买家输入 | 系统应做的判断 | 离线实测 |
|---|---|---|
| 买 3 个云杉杯，含刻字合计多少钱？ | 读取商品单价和按件刻字费 | (89 + 15) × 3 = 312 元 |
| 换成远山杯，含刻字合计多少钱？ | 重新匹配在售商品，核对定制能力 | 明确不支持刻字，只引用 cup-750 |
| 它的容量呢？ | 继承新商品，丢弃旧报价 | 750 ml，316 不锈钢 |

旧逻辑把历史商品 ID 放在名称识别之前。现在先识别显式换款，再查商品目录。名称不明确或查询结果可能被截断时，系统请买家确认。数量变更单独处理，避免把「改成 3 件」当成换款。当前名称识别以规则和目录前缀为主，尚不覆盖所有口语指代。

[失败测试](https://github.com/baoshun-wu/merchant-agent-evaluation/commit/5861d17) → [修复提交](https://github.com/baoshun-wu/merchant-agent-evaluation/commit/7f095d9) → [实际回放记录](reports/replay.json)

## 评测结果与边界

| 实验 | 首次记录 | 可以得出的结论 |
|---|---|---|
| [开发回归集](reports/gate.json) | 117/120 → 120/120 | 引用政策原文后，修正了 3 条注入的刻字上限错误。候选选择和回归用的是同一组题。 |
| [冻结保留集 v1](reports/holdout-v1.json) | **68/80** | 换款 15/15；组合购买 4/10，预算 7/10，口语 12/15。其余三组全部通过。 |
| [检索对照](reports/dense.json) | 18 题，9 类政策 | BM25、BGE、RRF 融合的前三命中分别为 15、17、18 题。样本量小，检索实验独立于模型问答。 |
| [真实模型](reports/models.json) | Flash、Pro 各 6 题 | 在演示商品上发现运费政策外推与漏查。保留[复测](reports/recheck.json)和[两条定向验证](reports/target.json)。 |

**为什么 CI 通过，仍有 12 条失败？** CI 要求开发回归集全部通过、保留集首轮通过的每一题继续通过。它不会把已知失败算作成功，也不能代替[真实模型发布检查](reports/release.json)，后者仍为 BLOCK。离线脚本模型的结果不能当作线上准确率。

保留题与规则[在换款修复前冻结](https://github.com/baoshun-wu/merchant-agent-evaluation/commit/3056fcb)。首次运行发现分隔符与正则表达式冲突，[仅修正读取方式](https://github.com/baoshun-wu/merchant-agent-evaluation/commits/main/agent-ts/holdout/run.mjs)，题目及匹配条件保持不变。它们与开发集不共享规范化后的末轮问题，但使用同一演示目录，包含相似场景。公开后 v1 作为防回退基线，不再是未见测试集。

## 从界面到工具

~~~mermaid
flowchart LR
  UI["Vue 3 买家端 / 商家后台"] --> API["Spring Boot"]
  API --> Chat["TypeScript Agent"]
  Chat --> Memory["会话状态与商品识别"]
  Memory --> Loop["模型与工具调度"]
  Loop --> Tools["只读工具 / 可选 MCP"]
  Tools --> Catalog["商品与库存"]
  Tools --> RAG["政策检索与融合"]
  Loop --> Check["报价与引用校验"]
  Chat -.-> Trace["OpenTelemetry 轨迹"]
  Trace -.-> Eval["离线评测与失败复核"]
~~~

| 想看什么 | 代码入口 |
|---|---|
| 何时继承或清除状态 | [换款识别](agent-ts/src/switchProduct.ts) · [会话字段](agent-ts/src/cartMemory.ts) · [主流程](agent-ts/src/chat.ts) |
| 如何限制调用与错误传播 | [只读工具](agent-ts/src/tools.ts) · [熔断](agent-ts/src/govern.ts) · [MCP](agent-ts/src/mcp.ts) |
| 如何定位和复现实验 | [RAG](agent-ts/src/rag.ts) · [七维评分](agent-ts/lab/suite.mjs) · [保留集说明](agent-ts/holdout/README.md) |

## 本地验证

使用 Node.js 24，从仓库根目录执行。默认使用内存数据库和脚本模型，不需要 Java、模型密钥或在线店铺。

~~~sh
cd agent-ts
npm ci
npm run typecheck
npm test
node lab/suite.mjs --gate
node holdout/run.mjs
node holdout/check.mjs
node lab/replay.mjs
~~~

新结果保存在 agent-ts/lab-results，历史快照保存在 reports。可下载 [模型与轨迹看板](reports/index.html) 后在浏览器打开。重新生成项目展示页时，在仓库根目录执行 `node reports/showcase.mjs`，读取已归档的结果。

[GitHub Actions](.github/workflows/ci.yml) 在 main 推送和 PR 时运行 Agent 测试、两组评测、前端构建与 Java 打包。Java 打包跳过测试。CI 不连接生产数据、不调用付费模型。

## 贡献与范围

基于[团队课程商城](https://github.com/tyq-arch/single-merchant-shop-9)整理。吴顺宝在团队中负责商家知识库前端与接口联调，参与问答服务。个人扩展使用 Codex 辅助开发、测试和问题排查。首次提交为项目快照，之后的回归用例和修复保留了独立提交。

## 启动商城

|目录|服务|启动方式|
|---|---|---|
|frontend|Vue 3 买家端和商家后台，端口 5173|npm ci 后执行 npm run dev|
|backend-java|Spring Boot 业务 API，端口 8000|配置 JDK 和 Maven 后执行 mvn spring-boot:run|
|agent-ts|TypeScript Agent 服务，端口 7001|npm ci 后执行 npm start|
|deploy|部署示例、可选 Redis 与向量存储|先查看模板并替换示例参数|

三个服务分别在各自目录启动。Java 与 Agent 进程使用同一个自定义 SHOP_INTERNAL_TOKEN，避免使用示例默认值。真实问答需要 SHOP_LLM_API_KEY，并显式设置正数 SHOP_PROCESS_MODEL_LIMIT。不要提交实际配置。演示账号与本地订单不随仓库分发。verify-orders.ps1 涉及写入业务数据，仅在隔离测试环境中使用。

真实模型脚本需要显式提供 --paid，会产生费用。默认验证路径不调用付费模型。BGE 检索实验独立于真实模型问答，复跑方式见 [embedding](embedding/README.md)。
