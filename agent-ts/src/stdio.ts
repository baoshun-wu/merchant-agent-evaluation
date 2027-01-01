import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Chain, newId } from "./trace";
import { javaCatalog } from "./mall";
import { registry } from "./tools";
import { mcpServer } from "./mcp";
function build() {
  const chain = new Chain(newId(), "", "mcp");
  const signal = AbortSignal.timeout(15000);
  const items = registry({
    catalog: javaCatalog(signal, chain),
    chain,
    signal,
    strategy: "rerank",
    history: "",
    evidence: new Map(),
    parents: new Map(),
    offline: false,
    seen: [],
  });
  return { items, finish: (error: boolean) => chain.finish(error ? "error" : "ok", "", [], false) };
}
const definitions = build();
definitions.finish(false);
await mcpServer(definitions.items, build).connect(new StdioServerTransport());
