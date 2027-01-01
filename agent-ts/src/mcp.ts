import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { versions } from "./govern";
import type { Registry } from "./tools";
export function mcpServer(
  items: Registry,
  perRequest?: () => { items: Registry; finish: (error: boolean) => void },
) {
  const server = new Server({ name: "shop-readonly", version: "1.0.0" }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: items.map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      _meta: { "shop/version": versions[tool.name as keyof typeof versions] },
      inputSchema: tool.parameters as { type: "object" },
      annotations: { readOnlyHint: true },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const scope = perRequest?.();
    try {
      const item = (scope?.items ?? items).find((x) => x.tool.name === req.params.name);
      if (!item) throw Error("unknown tool");
      const result = await item.call(req.params.arguments, String(req.params._meta?.["shop/call"] ?? ""));
      scope?.finish(false);
      return { content: [{ type: "text", text: JSON.stringify(result).slice(0, 6800) }] };
    } catch (error) {
      scope?.finish(true);
      throw error;
    }
  });
  return server;
}
export async function connectMcp(items: Registry) {
  const server = mcpServer(items),
    client = new Client({ name: "merchant", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  const { tools } = await client.listTools();
  return {
    close: async () => {
      await client.close();
      await server.close();
    },
    tools: items
      .filter((i) => tools.some((t) => t.name === i.tool.name))
      .map(({ tool }) => ({
        ...tool,
        async execute(id: string, args: unknown) {
          if (!args || typeof args !== "object" || Array.isArray(args)) throw Error("MCP 参数必须是对象");
          const result = await client.callTool({
            name: tool.name,
            arguments: { ...args },
            _meta: { "shop/call": id },
          });
          if (result.isError) throw Error("MCP 查询失败");
          return { content: result.content as { type: "text"; text: string }[], details: {} };
        },
      })),
  };
}
