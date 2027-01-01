import {
  ROOT_CONTEXT,
  trace,
  SpanStatusCode,
  type Attributes,
  type Span,
  type Context,
} from "@opentelemetry/api";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { put, prune, redact } from "./store";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Citation } from "./prompt";

const url = process.env.SHOP_OTLP_TRACES;
const auth =
  process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY
    ? "Basic " +
      Buffer.from(process.env.LANGFUSE_PUBLIC_KEY + ":" + process.env.LANGFUSE_SECRET_KEY).toString("base64")
    : "";
const provider = new BasicTracerProvider({
  spanProcessors: url
    ? [
        new BatchSpanProcessor(
          new OTLPTraceExporter({
            url,
            headers: auth ? { Authorization: auth, "x-langfuse-ingestion-version": "4" } : {},
          }),
        ),
      ]
    : [],
});
const tracer = provider.getTracer("shop.merchant");
export const flushTraces = () => provider.forceFlush();
export type Push = (event: string, data: unknown) => void;
type Row = {
  name: string;
  id: string;
  parent: string;
  start: number;
  ms: number;
  attrs: Attributes;
  error: boolean;
};
export type Usage = { input: number; output: number; cached: number; cost: number; calls: number };
export type RecordRow = {
  id: string;
  session: string;
  time: number;
  ms: number;
  mode: string;
  model: string;
  question: string;
  answer: string;
  status: string;
  spans: Row[];
  events: { time: number; name: string; spanId: string }[];
  usage: Usage;
  citations: Citation[];
  version: string;
};
const now = () => performance.timeOrigin + performance.now();
export class Chain {
  scope = new AsyncLocalStorage<string>();
  root: string;
  row: RecordRow;
  private open = new Map<string, { span: Span; row: Row; ctx: Context }>();
  private began = now();
  constructor(
    session: string,
    question: string,
    mode: string,
    public push: Push = () => {},
    parent?: string,
  ) {
    const match = parent?.match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-0[01]$/);
    const ctx = match
      ? trace.setSpanContext(ROOT_CONTEXT, {
          traceId: match[1],
          spanId: match[2],
          traceFlags: 1,
          isRemote: true,
        })
      : ROOT_CONTEXT;
    this.row = {
      id: "",
      session: session.slice(-12),
      time: Date.now(),
      ms: 0,
      mode,
      model: "",
      status: "running",
      version: "",
      question: redact(question).slice(0, 500),
      answer: "",
      spans: [],
      events: [],
      usage: { input: 0, output: 0, cached: 0, cost: 0, calls: 0 },
      citations: [],
    };
    this.root = this.start("merchant.chat", "", { mode }, ctx);
    this.row.id = this.open.get(this.root)!.span.spanContext().traceId;
    this.push("trace", { id: this.row.id });
  }
  start(name: string, parent = this.root, attrs: Attributes = {}, context?: Context) {
    const start = now();
    const span = tracer.startSpan(
      name,
      { attributes: attrs, startTime: start },
      context ?? this.open.get(parent)?.ctx ?? ROOT_CONTEXT,
    );
    const id = span.spanContext().spanId;
    const row = { name, id, parent, attrs, start: start - this.began, ms: 0, error: false };
    this.row.spans.push(row);
    this.open.set(id, { span, row, ctx: trace.setSpan(ROOT_CONTEXT, span) });
    return id;
  }
  event(name: string, id = this.root) {
    this.row.events.push({ name, time: now() - this.began, spanId: id });
    this.open.get(id)?.span.addEvent(name);
    this.push("step", { name });
  }
  end(id: string, attrs: Attributes = {}, error = false) {
    const x = this.open.get(id);
    if (!x) return;
    const at = now();
    x.row.ms = at - this.began - x.row.start;
    Object.assign(x.row.attrs, attrs);
    x.span.setAttributes(attrs);
    x.row.error = error;
    if (error) x.span.setStatus({ code: SpanStatusCode.ERROR });
    x.span.end(at);
    this.open.delete(id);
  }
  header(id = this.root) {
    return "00-" + this.row.id + "-" + id + "-01";
  }
  finish(status: string, answer: string, citations: Citation[], persist = true) {
    this.row.status = status;
    this.row.answer = redact(answer);
    this.row.citations = citations;
    for (const id of [...this.open.keys()].reverse()) if (id !== this.root) this.end(id, {}, true);
    this.end(this.root, { status, model: this.row.model }, status === "error");
    this.row.ms = this.row.spans[0].ms;
    if (persist) {
      put("trace", this.row.id, this.row);
      prune("trace", 500);
    }
  }
}
export const newId = () => randomUUID().replaceAll("-", "");
