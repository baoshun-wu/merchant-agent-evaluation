<script setup>
import { ref, computed, watch } from "vue";
const props = defineProps({ row: { type: Object, required: true } });
const active = ref(null);
const mode = ref("耗时分布");
const spans = computed(() =>
  props.row.spans.map((s) => {
    let d = 0,
      p = s.parent;
    while (p && d < 8) {
      d++;
      p = props.row.spans.find((x) => x.id === p)?.parent;
    }
    return { ...s, depth: d };
  }),
);
watch(
  () => props.row,
  () => {
    active.value =
      props.row.spans.find((s) => s.name === "rag.retrieve") ||
      props.row.spans.find((s) => s.name.startsWith("tool.")) ||
      props.row.spans[0];
  },
  { immediate: true },
);
const round = (n) => (n < 1 ? n.toFixed(2) : n.toFixed(1));
</script>
<template>
  <div class="trace">
    <div class="tr-head">
      <strong>执行轨迹</strong><span>{{ row.usage.calls }} 次模型调用 · {{ round(row.ms) }} ms</span>
    </div>
    <code>{{ row.id }}</code>
    <div class="switches">
      <button
        v-for="m in ['耗时分布', '事件日志', '用量与费用']"
        :key="m"
        :class="{ on: mode === m }"
        @click="mode = m"
      >
        {{ m }}
      </button>
    </div>
    <template v-if="mode === '耗时分布'">
      <button
        v-for="s in spans"
        :key="s.id"
        class="spanline"
        :class="{ chosen: s.id === active?.id, err: s.error }"
        @click="active = s"
      >
        <span :style="{ paddingLeft: s.depth * 10 + 'px' }"><i></i>{{ s.name }}</span>
        <b
          ><em
            :style="{ left: (s.start / row.ms) * 100 + '%', width: Math.max(1, (s.ms / row.ms) * 100) + '%' }"
            :class="{ tool: s.name.startsWith('tool.'), model: s.name.startsWith('llm.') }"
          ></em
        ></b>
        <span>{{ round(s.ms) }} ms</span>
      </button>
      <div class="props" v-if="active">
        <strong>{{ active.name }}</strong><code> • {{ active.id }}</code>
        <div v-for="(v, k) in active.attrs" :key="k">
          <span>{{ k }}</span
          ><code>{{ Array.isArray(v) ? v.join(" · ") || "空" : v }}</code>
        </div>
      </div>
    </template>
    <template v-if="mode === '事件日志'">
      <div v-for="(e, i) in row.events" :key="i" class="event">
        <code>+{{ round(e.time) }} ms</code><strong>{{ e.name }}</strong
        ><code>{{ e.spanId }}</code>
      </div>
    </template>
    <div v-if="mode === '用量与费用'" class="props">
      <div>
        模型 <b>{{ row.model }}</b>
      </div>
      <div>
        配置版本 <code>{{ row.version }}</code>
      </div>
      <div>
        未命中输入 / 缓存读取 / 输出
        <b>{{ row.usage.input }} / {{ row.usage.cached }} / {{ row.usage.output }}</b>
      </div>
      <div>
        本轮估算费用
        <b>{{
          row.usage.cost
            ? "¥ " + row.usage.cost.toFixed(6)
            : row.mode === "demo"
              ? "离线演练，未计费"
              : "未设置单价或无用量"
        }}</b>
      </div>
    </div>
  </div>
</template>
<style scoped>
.trace {
  min-width: 0;
  font-size: 13px;
}
.tr-head,
.props div,
.event {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.tr-head strong {
  font-size: 16px;
}
code,
.tr-head span {
  font-size: 12px;
  color: #567080;
  overflow-wrap: anywhere;
}
.switches {
  display: flex;
  gap: 14px;
  border-bottom: 1px solid #e1e7ea;
  margin: 12px 0;
}
button {
  font: inherit;
  border: none;
  background: transparent;
  cursor: pointer;
  color: #516676;
  padding: 8px 0;
}
.switches .on {
  border-bottom: 2px solid #00786b;
  font-weight: 650;
  color: #00786b;
}
.spanline {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(175px, 1.5fr) 1fr 74px;
  align-items: center;
  text-align: left;
  font:
    12px Consolas,
    monospace;
  gap: 7px;
  padding: 8px 4px;
  border-radius: 5px;
}
.spanline:hover,
.chosen {
  background: #eaf5f2;
}
.spanline span:first-child {
  word-break: break-all;
}
.spanline span:last-child {
  text-align: right;
}
.spanline b {
  position: relative;
  height: 7px;
  background: #edf1f4;
  border-radius: 3px;
  overflow: hidden;
}
.spanline em {
  background: #4174a0;
  position: absolute;
  height: 100%;
  min-width: 3px;
  border-radius: 3px;
}
.spanline .tool {
  background: #98652f;
}
.spanline .model {
  background: #0e9081;
}
.spanline i {
  display: inline-block;
  width: 5px;
  height: 5px;
  background: currentColor;
  border-radius: 50%;
  margin: 0 6px 2px 0;
}
.spanline.err {
  color: #b04238;
}
.spanline.err em {
  background: #b04238;
}
.props {
  background: #f4f7f9;
  border-radius: 8px;
  padding: 12px;
  margin-top: 10px;
}
.props div,
.event {
  border-top: 1px solid #e4eaed;
  margin-top: 6px;
  padding-top: 6px;
}
.props code {
  text-align: right;
}
@media (max-width: 620px) {
  .spanline {
    grid-template-columns: 1fr 65px;
  }
  .spanline b,
  .event code:last-child {
    display: none;
  }
}
</style>
