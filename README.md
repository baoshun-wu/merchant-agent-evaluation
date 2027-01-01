# 电商商家 Agent 与自动化评测

面向商品咨询、定制报价与售后问答的单商家商城。买家在对话中把杯子从 1 件改成 3 件，系统为何仍报价 104 元？这个项目以这类可复现的业务错误为起点，串联工具调用、会话记忆、政策检索和回归测试。

本仓库是基于[团队课程商城](https://github.com/tyq-arch/single-merchant-shop-9)整理的个人项目快照。吴顺宝在团队中负责商家知识库前端和接口联调，参与买家问答服务开发。Agent 扩展与实验使用 Codex 辅助开发、排查与测试。这里保留完整应用源码及脱敏实验材料，未复制团队提交历史、账号数据库、密钥和作业附件。

## 快速查看

- [交互看板](reports/index.html) — 下载后用浏览器打开，切换真实模型、离线策略与运费复测，点选任务查看调用轨迹。GitHub 文件页不会直接运行脚本。
- [结构化会话记忆](agent-ts/src/cartMemory.ts) · [报价工具](agent-ts/src/tools.ts) · [检索与融合排序](agent-ts/src/rag.ts) · [会话执行](agent-ts/src/chat.ts)
- [120 条用例的构造](agent-ts/lab/cases.mjs) · [评测脚本](agent-ts/lab/suite.mjs) · [发布检查](agent-ts/lab/release.mjs)

## 无需模型密钥的验证路径

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。实验使用演示数据，不依赖运行中的商城。

~~~sh
cd agent-ts
npm ci
npm run typecheck
npm test
node lab/suite.mjs
cd ..
node scripts/verify.mjs
~~~

测试覆盖报价、会话隔离、工具权限、重试与熔断等。评测输出写入 agent-ts/lab-results，历史实验快照单独存放于 reports。

## 启动商城

|目录|服务|启动方式|
|---|---|---|
|frontend|Vue 3 买家端和商家后台，端口 5173|npm ci 后执行 npm run dev|
|backend-java|Spring Boot 业务 API，端口 8000|配置 JDK 和 Maven 后执行 mvn spring-boot:run|
|agent-ts|TypeScript Agent 服务，端口 7001|npm ci 后执行 npm start|
|deploy|部署示例、可选 Redis 与向量存储|先查看模板并替换示例参数|

三个服务分别在各自目录启动。Java 与 Agent 进程使用同一个自定义 SHOP_INTERNAL_TOKEN，避免使用示例默认值。真实问答需要 SHOP_LLM_API_KEY，并显式设置正数 SHOP_PROCESS_MODEL_LIMIT。不要提交实际配置。演示账号与本地订单不随仓库分发。verify-orders.ps1 涉及写入业务数据，仅在隔离测试环境中使用。

## 如何理解结果

|实验|记录与限制|
|---|---|
|报价|修复数量参数缺失，3 件刻字杯按 (89 + 15) × 3 计算为 312 元。[回归测试](agent-ts/test/quote.test.ts)|
|七维评测|同组 120 条离线用例由 117 条通过增至 120 条。改进来自三条刻字长度故障注入，不能推断生产准确率。[结果](reports/gate.json)|
|检索|18 题覆盖 9 类政策，BM25、BGE、RRF 的前三命中分别为 15、17、18 题。[各题排名](reports/dense.json)|
|模型|Flash 和 Pro 各跑 6 道题。发现附加费政策外推和漏查，保留[原始回答](reports/models.json)、[复测](reports/recheck.json)与[定向验证](reports/target.json)。商品数据为模拟，模型调用为真实。|
|发布|[原始模型回放](reports/release.json)仍为 BLOCK。两题定向复测通过，尚未重新跑完整新版真实对照，未上线。|

真实模型脚本需要显式提供 --paid，会产生费用。默认验证路径不调用付费模型。BGE 检索实验独立于真实模型问答，复跑方式见 [embedding](embedding/README.md)。
