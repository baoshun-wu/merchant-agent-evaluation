<script setup>
import { ref, computed, onMounted } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import http from "@/api/http";
import { getSellerAuth } from "@/utils/storage";
import AgentTrace from "./AgentTrace.vue";
const tabs = ["运行概览", "对话调试", "会话追踪", "评测集", "实验对比", "模型与提示词"];
const tab = ref(0),
  busy = ref(false),
  data = ref({ traces: [], runs: [], cases: [], versions: [] });
const cfg = ref(null),
  active = ref(),
  query = ref(""),
  scope = ref("all"),
  dialog = ref(false),
  form = ref({});
const demo = ref(true),
  sid = ref(""),
  question = ref(""),
  product = ref(""),
  image = ref(""),
  messages = ref([]),
  steps = ref([]),
  sending = ref(false);
const strategy = ref("agent"),
  run = ref(),
  selected = ref(),
  onlyBad = ref(true),
  group = ref(""),
  compare = ref();
const strategies = {
  baseline: "V1 · 词面基线",
  hybrid: "V2 · 混合召回",
  rerank: "V3 · 规则重排",
  rewrite: "V4 · 问题改写",
  agent: "V5 · Pi 工具决策",
};
const status = { ok: "完成", guarded: "引用拦截", error: "失败", fallback: "已降级" };
const call = (action, payload) =>
  http.post("/seller/agent/manage", { action, data: payload }, { timeout: 55000 });
const notify = (e) => ElMessage.error(e.message || "操作失败");
const fmt = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false });
const pick = (r) => {
  active.value = r;
  tab.value = 2;
};
const list = computed(() => data.value.traces.filter((t) => scope.value === "all" || t.mode === scope.value));
const filtered = computed(() =>
  list.value.filter((t) =>
    [t.id, t.question, t.session, t.model, ...t.spans.map((s) => s.name)].join(" ").includes(query.value),
  ),
);
const stats = computed(() => {
  const a = list.value,
    n = a.length,
    u = a.map((x) => x.usage),
    tools = a.flatMap((x) => x.spans.filter((s) => s.name.startsWith("tool.")));
  const pct = (x, y) => (y ? ((100 * x) / y).toFixed(1) + "%" : "—");
  return [
    ["请求数", n, new Set(a.map((x) => x.session)).size + " 个会话"],
    [
      "P95 耗时",
      n ? Math.round(a.map((x) => x.ms).sort((x, y) => x - y)[Math.ceil(n * 0.95) - 1]) + " ms" : "—",
      "含工具和模型调用",
    ],
    ["工具成功率", pct(tools.filter((s) => !s.error).length, tools.length), tools.length + " 次工具请求"],
    [
      "Token 用量",
      u.reduce((s, x) => s + x.input + x.output + x.cached, 0).toLocaleString(),
      u.reduce((s, x) => s + x.calls, 0) + " 次模型调用",
    ],
    [
      "费用估算",
      u.some((x) => x.cost) ? "¥ " + u.reduce((s, x) => s + x.cost, 0).toFixed(4) : "—",
      "依赖配置的参考单价",
    ],
  ];
});
const toolRows = computed(() => {
  const map = {};
  for (const t of list.value)
    for (const s of t.spans.filter((r) => r.name.startsWith("tool."))) {
      const r = (map[s.name] ??= { label: s.name.slice(5), count: 0, failed: 0, time: 0 });
      r.count++;
      r.failed += Number(s.error);
      r.time += s.ms;
    }
  return Object.values(map).sort((a, b) => b.count - a.count);
});
const chart = computed(() =>
  list.value
    .slice(0, 18)
    .reverse()
    .map((r) => ({
      ...r,
      h: Math.max(4, (r.ms / Math.max(...list.value.slice(0, 18).map((i) => i.ms))) * 100),
    })),
);
async function refresh() {
  try {
    data.value = await call("overview");
    cfg.value = structuredClone(JSON.parse(JSON.stringify(data.value.settings)));
    active.value ??= data.value.traces[0];
  } catch (e) {
    notify(e);
  }
}
onMounted(refresh);
function reset() {
  sid.value = "";
  messages.value = [];
  steps.value = [];
  active.value = null;
  image.value = "";
}
async function attach(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 1000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    return ElMessage.warning("请上传 1 MB 内的 JPG、PNG 或 WebP");
  const reader = new FileReader();
  reader.onload = () => (image.value = reader.result);
  reader.readAsDataURL(file);
}
async function send() {
  if (!question.value.trim() || sending.value) return;
  const message = question.value.trim();
  sending.value = true;
  question.value = "";
  steps.value = [];
  active.value = null;
  messages.value.push({ q: message, a: "", citations: [] });
  const current = messages.value.at(-1);
  try {
    const res = await fetch("/api/seller/agent/stream", {
      method: "POST",
      headers: { Authorization: "Bearer " + getSellerAuth().token, "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        demo: demo.value,
        session_id: sid.value,
        context: { product_id: product.value, image: image.value || undefined },
      }),
    });
    if (!res.ok) throw Error("连接失败，请检查服务和卖家登录状态");
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "",
      complete = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const parts = buffer.split("\n\n");
      buffer = parts.pop();
      for (const part of parts) {
        const [kind, raw] = part.split("\n");
        if (!raw) continue;
        const val = JSON.parse(raw.slice(6));
        if (kind === "event: step") steps.value.push(val.name);
        if (kind === "event: text") current.a += val;
        if (kind === "event: failure") throw Error(val.message);
        if (kind === "event: done") {
          current.a = val.answer;
          current.citations = val.citations;
          sid.value = val.session_id;
          current.id = val.trace_id;
          complete = true;
        }
      }
    }
    if (!complete) throw Error("流已断开");
  } catch (e) {
    current.a = e.message;
    notify(e);
  } finally {
    image.value = "";
    await refresh();
    active.value = data.value.traces.find((t) => t.id === current.id) ?? data.value.traces[0];
    sending.value = false;
  }
}
const questions = [
  "比较这两款杯子的容量和价格",
  "预算 150 元，推荐能刻字的杯子",
  "耳机掉水里了还能免费修吗？",
  "定制商品可以无理由退货吗？",
];
const groups = computed(() => [...new Set(data.value.cases.map((c) => c.category))]);
const visibleCases = computed(() =>
  data.value.cases.filter(
    (c) => (!group.value || group.value === c.category) && (c.question + c.id).includes(query.value),
  ),
);
function edit(c) {
  form.value = {
    id: "c-" + Date.now(),
    category: "人工标注",
    question: "",
    previous: "",
    must: "",
    avoid: "",
    tool: "",
    evidence: "",
    ...c,
  };
  dialog.value = true;
}
async function saveCases(cases) {
  try {
    await call("save", cases);
    dialog.value = false;
    await refresh();
    ElMessage.success("已保存评测集");
  } catch (e) {
    notify(e);
  }
}
async function removeCase(c) {
  try {
    await ElMessageBox.confirm("删除评测题 " + c.id + "？");
    await call("delete", c.id);
    await refresh();
  } catch (e) {
    if (e?.message) notify(e);
  }
}
async function importFile(e) {
  try {
    const raw = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(raw)) throw Error("需要 JSON 数组");
    await ElMessageBox.confirm("将导入 " + raw.length + " 题。相同 ID 会覆盖，是否继续？");
    await saveCases(raw);
  } catch (e) {
    if (e?.message) notify(e);
  } finally {
    e.target.value = "";
  }
}
function download(obj, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }));
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function runEval(ids, live = false) {
  if (busy.value) return;
  if (live && !window.confirm("仅运行这一题。将把题目和历史发送给真实模型，查询当前商城，可能计费。继续吗？"))
    return;
  busy.value = true;
  try {
    const result = await call("experiment", { strategy: strategy.value, ids, live });
    await refresh();
    tab.value = 4;
    choose(result);
  } catch (e) {
    notify(e);
  } finally {
    busy.value = false;
  }
}
async function review(verdict) {
  if (
    verdict === "judge" &&
    !window.confirm("将把题目、参考标注与回答发送到 DeepSeek 复核一次，可能计费。继续吗？")
  )
    return;
  const caseId = selected.value.sample.id,
    runId = run.value.id;
  busy.value = true;
  try {
    const result = await call("review", { runId, caseId, verdict });
    if (run.value.id === runId) {
      run.value = result;
      selected.value = result.rows.find((r) => r.sample.id === caseId);
    }
  } catch (e) {
    notify(e);
  } finally {
    busy.value = false;
  }
}
function choose(result) {
  run.value = result;
  compare.value = undefined;
  onlyBad.value = result.rows.some((r) => r.score.failed.length);
  selected.value = result.rows.find((r) => r.score.failed.length) ?? result.rows[0];
}
async function detail(id) {
  try {
    choose(await call("detail", id));
  } catch (e) {
    notify(e);
  }
}
async function versus(e) {
  try {
    compare.value = e.target.value ? await call("detail", e.target.value) : undefined;
  } catch (e) {
    notify(e);
  }
}
const badRows = computed(() => run.value?.rows.filter((r) => !onlyBad.value || r.score.failed.length) ?? []);
const deltas = computed(() => {
  if (!compare.value) return [];
  const base = new Map(compare.value.rows.map((r) => [JSON.stringify(r.sample), r]));
  return run.value.rows.filter(
    (r) =>
      base.has(JSON.stringify(r.sample)) &&
      !!r.score.failed.length !== !!base.get(JSON.stringify(r.sample)).score.failed.length,
  );
});
async function configure() {
  try {
    await call("configure", cfg.value);
    await refresh();
    ElMessage.success("配置已生效");
  } catch (e) {
    notify(e);
  }
}
function navigate(i) {
  tab.value = i;
  query.value = "";
  if (i === 4 && !run.value && data.value.runs[0]) detail(data.value.runs[0].id);
}
</script>
<template>
  <div class="hub">
    <div class="head">
      <nav>
        <button v-for="(t, i) in tabs" :key="t" :class="{ active: tab === i }" @click="navigate(i)">
          {{ t }}
        </button>
      </nav>
      <button @click="refresh">刷新数据</button>
    </div>
    <template v-if="tab === 0">
      <div class="line">
        <h2>最近运行</h2>
        <select v-model="scope">
          <option value="all">全部环境</option>
          <option value="live">真实模型</option>
          <option value="demo">离线演练</option>
        </select>
      </div>
      <div class="cards">
        <div class="panel" v-for="s in stats" :key="s[0]">
          <small>{{ s[0] }}</small
          ><b>{{ s[1] }}</b
          ><small>{{ s[2] }}</small>
        </div>
      </div>
      <div class="grid">
        <section class="panel">
          <div class="line">
            <h3>请求耗时</h3>
            <small>最近 {{ chart.length }} 次 · 毫秒</small>
          </div>
          <div class="bars" v-if="chart.length">
            <button
              v-for="t in chart"
              :key="t.id"
              :style="{ height: t.h + '%' }"
              :title="t.question + ' ' + t.ms.toFixed(1) + 'ms'"
              :class="{ live: t.mode === 'live' }"
              @click="pick(t)"
            >
              <span>{{ Math.round(t.ms) }}</span>
            </button>
          </div>
          <p v-else>还没有记录。到对话调试发送第一条问题。</p>
          <small>● 离线演练　<span class="green">● 真实模型</span>　点击柱形查看完整轨迹</small>
        </section>
        <section class="panel">
          <div class="line">
            <h3>工具调用</h3>
            <small>次数 / 失败 / 平均耗时</small>
          </div>
          <div class="line tool" v-for="t in toolRows.slice(0, 6)" :key="t.label">
            <code>{{ t.label }}</code
            ><span>{{ t.count }}　/　{{ t.failed }}　/　{{ (t.time / t.count).toFixed(1) }} ms</span>
          </div>
          <p v-if="!toolRows.length">调用工具后在此查看。</p>
        </section>
      </div>
      <section class="panel">
        <div class="line">
          <h3>请求明细</h3>
          <small>保留最近 200 条用于展示 · 离线耗时仅用于演练</small>
        </div>
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>顾客问题</th>
                <th>模型</th>
                <th>调用</th>
                <th>耗时</th>
                <th>结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in list.slice(0, 10)" :key="t.id" @click="pick(t)">
                <td>{{ fmt(t.time) }}</td>
                <td>{{ t.question.slice(0, 40) }}</td>
                <td>{{ t.model }}</td>
                <td>{{ t.usage.calls }}</td>
                <td>{{ t.ms.toFixed(1) }} ms</td>
                <td>
                  <mark :class="{ warn: t.status !== 'ok' }">{{ status[t.status] }}</mark>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
    <div class="grid" v-if="tab === 1 || tab === 2">
      <section class="panel" v-if="tab === 1">
        <div class="line">
          <h3>对话调试</h3>
          <button @click="reset" :disabled="sending">新会话</button>
        </div>
        <div class="line">
          <select :disabled="sending" v-model="demo" @change="reset">
            <option :value="true">离线演练 · Pi Faux</option>
            <option :value="false" :disabled="!data.ready">真实模型 · 按量计费</option></select
          ><input placeholder="商品 ID（可选）" v-model="product" />
        </div>
        <p class="note">
          {{
            demo
              ? "演示商品为云杉杯、远山杯和轻音耳机。使用固定模型脚本，不产生费用。"
              : "使用当前在售商品和政策，问题、所需历史和图片将发送给模型。请勿输入敏感数据。"
          }}
        </p>
        <div class="examples" v-if="!messages.length">
          <button v-for="q in questions" @click="question = q" :key="q">{{ q }}</button>
        </div>
        <div class="thread">
          <div v-for="(m, i) in messages" :key="i" class="msg">
            <div class="user">{{ m.q }}</div>
            <div class="reply">
              <strong>商家助手</strong>
              <p>{{ m.a || "正在查询…" }}</p>
              <mark v-for="c in m.citations" :key="c.id">{{ c.title }}</mark>
            </div>
          </div>
        </div>
        <textarea
          rows="3"
          maxlength="2000"
          v-model="question"
          @keydown.enter.exact.prevent="send"
          placeholder="输入顾客问题，Enter 发送"
        ></textarea>
        <div class="line">
          <small v-if="demo">只读 · 不下单</small
          ><label v-else class="upload"
            >{{ image ? "已附图片，点击替换" : "附加图片 ≤ 1 MB"
            }}<input hidden type="file" accept="image/png,image/jpeg,image/webp" @change="attach"
          /></label>
          <button class="primary" :disabled="sending || !question.trim()" @click="send">
            {{ sending ? "运行中…" : "发送问题 →" }}
          </button>
        </div>
      </section>
      <section class="panel" v-else>
        <div class="line">
          <h3>会话与请求</h3>
          <select v-model="scope">
            <option value="all">全部</option>
            <option value="demo">离线</option>
            <option value="live">真实</option>
          </select>
        </div>
        <input v-model="query" placeholder="搜索问题、Trace ID、会话或工具名" />
        <div class="scroll list">
          <button
            class="record"
            v-for="t in filtered"
            :key="t.id"
            :class="{ selected: active?.id === t.id }"
            @click="active = t"
          >
            <div class="line">
              <b>{{ t.question.slice(0, 42) }}</b
              ><mark :class="{ warn: t.status !== 'ok' }">{{ status[t.status] }}</mark>
            </div>
            <small>{{ fmt(t.time) }}　{{ t.model }}　会话 {{ t.session }}</small>
          </button>
        </div>
        <template v-if="active"
          ><p>{{ active.answer || "未生成有效答案" }}</p>
          <div class="line">
            <button @click="query = active.session">查看同会话</button
            ><button @click="edit({ question: active.question })">转为评测题</button
            ><button @click="download(active, 'trace')">导出</button>
          </div></template
        >
      </section>
      <section class="panel">
        <AgentTrace v-if="active" :row="active" /><template v-else
          ><h3>执行轨迹</h3>
          <p v-if="!steps.length">发送问题或选择记录，查看每个步骤的耗时与输入输出统计。</p>
          <div class="tool" v-for="(s, i) in steps" :key="i">{{ s }}</div></template
        >
      </section>
    </div>
    <section class="panel" v-if="tab === 3">
      <div class="line">
        <h3>评测集 · {{ visibleCases.length }} 题</h3>
        <div class="actions">
          <label class="upload"
            >导入 JSON<input hidden type="file" accept=".json" @change="importFile" /></label
          ><button @click="download(data.cases, 'dataset')">导出</button>
          <button class="primary" @click="edit()">＋ 新增评测题</button>
        </div>
      </div>
      <p class="note">
        内置 25 个场景，每个场景 4 种问法。异常演练包括超时、虚假引用与错误数字。批量实验使用离线脚本。
      </p>
      <div class="line">
        <input v-model="query" placeholder="按问题或编号搜索" /><select v-model="group">
          <option value="">全部场景</option>
          <option v-for="g in groups" :key="g">{{ g }}</option>
        </select>
        <select v-model="strategy">
          <option v-for="(name, key) in strategies" :value="key" :key="key">{{ name }}</option>
        </select>
        <button
          class="primary"
          @click="runEval(visibleCases.map((c) => c.id))"
          :disabled="busy || !visibleCases.length"
        >
          {{ busy ? "运行中…" : "运行筛选题目" }}
        </button>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>编号</th>
              <th>场景</th>
              <th>输入</th>
              <th>必含信息</th>
              <th>预期工具</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in visibleCases" :key="c.id">
              <td>
                <code>{{ c.id }}</code>
              </td>
              <td>
                <mark>{{ c.category }}</mark>
              </td>
              <td>{{ c.question }}</td>
              <td>{{ c.must }}</td>
              <td>{{ c.tool || "不调用" }}</td>
              <td>
                <button @click="edit(c)">编辑</button> <button @click="removeCase(c)">删除</button>
                <button :disabled="!data.ready || !!c.fault || busy" @click="runEval([c.id], true)">
                  实测
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <template v-if="tab === 4">
      <section class="panel">
        <div class="line">
          <h3>离线实验</h3>
          <div class="actions">
            <select v-model="strategy">
              <option v-for="(name, key) in strategies" :key="key" :value="key">{{ name }}</option></select
            ><button class="primary" @click="runEval()" :disabled="busy">
              {{ busy ? "执行中…" : "运行全部题目" }}
            </button>
          </div>
        </div>
        <p class="note">
          真实 Pi 循环 · 脚本模型 · 演示政策。通过率仅反映当前样本行为，不能用来推算真实模型质量。
        </p>
        <div class="runs">
          <button
            v-for="r in data.runs"
            :key="r.id"
            :class="{ selected: run?.id === r.id }"
            @click="detail(r.id)"
          >
            <b>{{ r.live ? "实测" : "离线" }} · {{ strategies[r.strategy] }}</b>
            <strong>{{ ((100 * r.passed) / r.total).toFixed(1) }}%</strong>
            <small>{{ r.passed }} / {{ r.total }}　{{ fmt(r.time) }}</small>
          </button>
        </div>
      </section>
      <div class="grid" v-if="run?.rows">
        <section class="panel">
          <div class="line">
            <h3>判分结果</h3>
            <button @click="download(run, 'run-' + run.id)">导出实验</button>
          </div>
          <select :key="run.id" @change="versus">
            <option value="">选择另一轮结果进行同题对比</option>
            <option v-for="r in data.runs.filter((r) => r.id !== run.id)" :key="r.id" :value="r.id">
              {{ strategies[r.strategy] }} · {{ fmt(r.time) }}
            </option>
          </select>
          <p v-if="compare" class="note">
            仅比较标注相同的题目。修复 {{ deltas.filter((r) => !r.score.failed.length).length }} 题，新增失败
            {{ deltas.filter((r) => r.score.failed.length).length }} 题。<button
              v-for="r in deltas"
              :key="r.sample.id"
              @click="selected = r"
            >
              {{ r.sample.id }}
            </button>
          </p>
          <p>
            <label
              ><input type="checkbox" v-model="onlyBad" /> 仅看失败（{{ run.total - run.passed }}）</label
            >
          </p>
          <div class="list scroll">
            <button
              v-for="r in badRows"
              class="record"
              :class="{ selected: r === selected }"
              :key="r.sample.id"
              @click="selected = r"
            >
              <div class="line">
                <b>{{ r.sample.question }}</b
                ><mark :class="{ warn: r.score.failed.length }">{{
                  r.score.failed.join(" / ") || "通过"
                }}</mark>
              </div>
              <small>{{ r.sample.id }} · {{ r.sample.category }} · {{ r.sample.fault || "普通样例" }}</small>
            </button>
          </div>
        </section>
        <section v-if="selected" class="panel">
          <div class="line">
            <strong>{{ selected.sample.question }}</strong
            ><button @click="edit(selected.sample)">编辑标注</button>
          </div>
          <p class="note">预期包含「{{ selected.sample.must }}」　{{ selected.sample.evidence }}</p>
          <p>实际回答　{{ selected.record.answer }}</p>
          <p>
            <mark v-for="(v, k) in selected.score.checks" :key="k" :class="{ warn: v === false }"
              >{{ k }} {{ v === null ? "—" : v ? "✓" : "×" }}</mark
            >
          </p>
          <div class="line">
            <span>人工复核 · {{ selected.review || "待定" }}</span>
            <div class="actions">
              <button
                v-for="v in ['通过', '失败', 'judge']"
                :key="v"
                :disabled="busy || (v === 'judge' && !data.ready)"
                @click="review(v)"
              >
                {{ v === "judge" ? "模型评审" : v }}
              </button>
            </div>
          </div>
          <p v-if="selected.judge" class="note">
            {{ selected.judge.model }} · {{ selected.judge.tokens }} Token ·
            {{ selected.judge.pass ? "通过" : "失败" }} · {{ selected.judge.reason }}
          </p>
          <AgentTrace :row="selected.record" />
        </section>
      </div>
    </template>
    <div v-if="tab === 5 && cfg" class="grid">
      <section class="panel">
        <h3>模型与提示词</h3>
        <div class="fields">
          <label
            >推理模型<select v-model="cfg.model">
              <option value="auto">自动 · 复杂问题使用 Pro</option>
              <option>deepseek-flash</option>
              <option>deepseek-v4-pro</option>
            </select></label
          >
          <label
            >检索策略<select v-model="cfg.strategy">
              <option v-for="(v, k) in strategies" :key="k" :value="k">{{ v }}</option>
            </select></label
          >
        </div>
        <label
          >回答风格（只读和引用规则始终有效）<textarea
            v-model="cfg.prompt"
            rows="4"
            maxlength="1600"
          ></textarea>
        </label>
        <h3>运行限制</h3>
        <label
          ><input type="checkbox" v-model="cfg.specialist" /> 复杂咨询启用政策专员（V5 真实模型，至少 4
          轮，增加模型费用）</label
        >
        <div class="fields">
          <label
            v-for="(label, k) in {
              maxTurns: '最大轮次 2–6',
              maxTools: '工具上限 1–10',
              timeout: '截止时间 5–45 秒',
              tokenBudget: 'Token 预算 4000–64000',
            }"
            :key="k"
            >{{ label }}<input type="number" v-model.number="cfg[k]"
          /></label>
        </div>
        <h3>参考单价 · 元 / 百万 Token</h3>
        <div class="fields">
          <label
            v-for="(label, k) in { inputPrice: '未命中输入', cachePrice: '缓存读取', outputPrice: '输出' }"
            :key="k"
            >{{ label }}<input type="number" min="0" step="0.01" v-model.number="cfg[k]"
          /></label>
        </div>
        <button class="primary" @click="configure">保存并应用</button>
      </section>
      <section class="panel">
        <h3>运行环境</h3>
        <div
          class="line tool"
          v-for="(v, k) in {
            模型密钥: data.ready ? '已配置' : '未配置',
            工具连接: data.transport,
            会话存储: data.memory,
            向量编码: data.encoder,
            向量存储: data.storage,
            追踪导出: data.otel ? '已配置 OTLP' : '本地 SQLite',
          }"
          :key="k"
        >
          <span>{{ k }}</span
          ><mark>{{ v }}</mark>
        </div>
        <p class="note">费用按保存的单价估算。密钥只从服务端环境变量读取。真实调用可能产生费用。</p>
        <h3>历史配置</h3>
        <p v-if="!data.versions.length">首次保存后可恢复旧版本。</p>
        <button
          v-for="v in data.versions"
          :key="v.time"
          class="record"
          @click="cfg = JSON.parse(JSON.stringify(v.settings))"
        >
          {{ fmt(v.time) }} · {{ v.settings.model }}　载入
        </button>
      </section>
    </div>
    <el-dialog v-model="dialog" title="评测题标注" width="min(620px,92vw)">
      <div class="fields">
        <label
          v-for="(text, k) in {
            id: '编号',
            category: '分类',
            previous: '上一轮顾客问题',
            question: '当前问题',
            must: '必含词，用 | 分开',
            avoid: '禁用词，用 | 分开',
            tool: '预期工具，空值表示禁止调用',
            evidence: '必要证据 ID',
          }"
          :key="k"
          >{{ text }}<input v-model="form[k]"
        /></label>
      </div>
      <label
        >故障注入<select v-model="form.fault">
          <option value="">无</option>
          <option>timeout</option>
          <option>wrong-number</option>
          <option>fake-id</option>
        </select></label
      >
      <template #footer><button class="primary" @click="saveCases([form])">保存标注</button></template>
    </el-dialog>
  </div>
</template>
<style scoped>
.hub {
  --ink: #1c3349;
  --muted: #607487;
  --brand: #096f67;
  --line: #dce4e9;
  max-width: 1540px;
  margin: auto;
  color: var(--ink);
  font:
    14px/1.6 system-ui,
    "Microsoft YaHei",
    sans-serif;
}
.head,
.line,
.actions,
nav,
.runs,
.examples {
  display: flex;
  align-items: center;
  gap: 10px;
}
.head,
.line {
  justify-content: space-between;
}
.head {
  border-bottom: 1px solid #ccd8df;
  padding: 0 0 4px;
  margin-bottom: 18px;
}
.head nav,
.runs {
  overflow: auto;
}
.hub button,
.hub select,
.hub input:not([type="checkbox"]),
.hub textarea,
.upload {
  padding: 8px 12px;
  border: 1px solid #d7e0e5;
  background: #fff;
  border-radius: 7px;
  color: var(--ink);
  font: inherit;
  min-width: 0;
}
.hub button,
.upload,
.hub select {
  white-space: nowrap;
  cursor: pointer;
  font-size: 13px;
}
.line > select {
  flex-shrink: 0;
  max-width: 100%;
}
.panel > .scroll {
  max-height: 610px;
}
.hub button:hover,
.upload:hover {
  background: #eef6f6;
  border-color: #96bcb6;
}
.hub button:disabled {
  opacity: 0.55;
  cursor: wait;
}
.hub button.primary {
  background: var(--brand);
  color: white;
  border-color: var(--brand);
}
.hub nav button {
  border-radius: 0;
  border: 0;
  border-bottom: 3px solid transparent;
  font-weight: 600;
  color: #5c6e80;
  font-size: 14px;
  background: transparent;
  padding: 11px;
}
.hub nav .active {
  border-bottom-color: var(--brand);
  color: var(--brand);
}
h2,
h3 {
  margin: 0;
  font-size: 17px;
}
h3 {
  font-size: 16px;
}
small,
code,
.note {
  font-size: 12px;
  color: var(--muted);
}
.hub code {
  font-family: Consolas, monospace;
}
.panel {
  padding: 19px 21px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: white;
  min-width: 0;
}
.cards,
.grid,
.fields {
  display: grid;
  gap: 14px;
  margin: 14px 0;
  align-items: start;
}
.cards {
  grid-template-columns: repeat(5, 1fr);
}
.grid {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.14fr);
}
.fields {
  grid-template-columns: 1fr 1fr;
}
.cards b,
.runs strong {
  display: block;
  font-size: 25px;
  line-height: 1.65;
  font-variant-numeric: tabular-nums;
}
.bars {
  display: flex;
  gap: 10px;
  align-items: end;
  height: 178px;
  background: repeating-linear-gradient(to bottom, #fff 0 42px, #eef1f3 42px 43px);
  margin: 34px 0 6px;
  border-bottom: 1px solid #cbd5df;
}
.bars button {
  flex: 1;
  max-width: 52px;
  background: #6484ac;
  border: none;
  border-radius: 4px 4px 0 0;
  position: relative;
  padding: 0;
}
.bars .live {
  background: var(--brand);
}
.bars span {
  position: absolute;
  top: -22px;
  font-size: 11px;
  left: 50%;
  transform: translateX(-50%);
}
.green {
  color: var(--brand);
}
.tool {
  border-top: 1px solid #eef2f4;
  margin-top: 10px;
  padding-top: 9px;
  font-size: 13px;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  margin-top: 14px;
  font-size: 13px;
}
tr {
  border-bottom: 1px solid #edf1f4;
}
td,
th {
  padding: 11px 9px;
}
th {
  background: #f4f7fa;
  color: #53697f;
  white-space: nowrap;
}
tr:hover td {
  background: #f3faf8;
  cursor: pointer;
}
mark {
  display: inline-block;
  padding: 2px 8px;
  background: #e5f5ee;
  color: #096c57;
  font-size: 12px;
  white-space: nowrap;
  border-radius: 5px;
  margin-right: 4px;
}
mark.warn {
  background: #fbece2;
  color: #95430f;
}
.panel > .line + .line {
  margin-top: 16px;
}
.note {
  background: #f1f6f9;
  padding: 11px 12px;
  border-radius: 7px;
}
.hub input:not([type="checkbox"]),
.hub textarea,
label select,
.panel > select {
  width: 100%;
  margin: 6px 0;
}
.hub textarea {
  resize: vertical;
}
.hub .examples {
  flex-wrap: wrap;
  margin: 28px 0;
}
.examples button {
  white-space: normal;
  text-align: left;
}
.scroll,
.thread {
  overflow: auto;
}
.list,
.thread {
  max-height: 430px;
}
.hub .record {
  width: 100%;
  display: block;
  text-align: left;
  margin: 7px 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
.hub .selected {
  background: #eff9f6;
  border-color: #88bfb6;
}
.runs button {
  text-align: left;
  flex: 1;
}
.runs strong {
  color: var(--brand);
  font-size: 22px;
}
.msg {
  padding-bottom: 14px;
}
.user,
.reply {
  border-radius: 10px;
  padding: 13px;
  margin: 8px 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.user {
  margin-left: 15%;
  background: #e3f4ef;
}
.reply {
  background: #f6f8fa;
}
.reply p {
  margin: 6px 0;
}
@media (max-width: 1120px) {
  .cards {
    grid-template-columns: repeat(3, 1fr);
  }
  .grid {
    grid-template-columns: 1fr;
  }
  .line,
  .actions {
    flex-wrap: wrap;
  }
  .panel {
    padding: 14px;
  }
}
@media (max-width: 680px) {
  .cards,
  .fields {
    grid-template-columns: 1fr;
  }
  .hub .head {
    display: block;
  }
  .hub .head > button {
    margin-top: 8px;
  }
  .hub button {
    white-space: normal;
  }
  .hub .head nav button {
    white-space: nowrap;
  }
  .panel {
    padding: 10px;
  }
  .hub {
    font-size: 13px;
  }
}
</style>
