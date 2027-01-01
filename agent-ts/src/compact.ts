export type Turn = { role: "user" | "assistant"; content: string };
export type State = { stalePage?: string; pendingProduct?: boolean; cart?: import("./cartMemory").Cart; messages: Turn[]; summary: string; seen: string[]; expires: number };
export function compactHistory(state: State, tokenBudget: number) {
  // 采用提取式摘要，不再在顾客响应路径上额外调用付费模型。
  let size = state.messages.reduce((s, t) => s + t.content.length, 0);
  const facts: string[] = [];
  while (state.messages.length > 2 && (state.messages.length > 12 || size > Math.floor(tokenBudget * 0.35))) {
    for (const t of state.messages.splice(0, 2)) {
      size -= t.content.length;
      if (t.role === "user") facts.push(t.content.replace(/\s+/g, " ").slice(0, 100));
    }
  }
  state.summary = [state.summary, ...facts].filter(Boolean).join(" / ").slice(-500);
  return facts.length;
}
