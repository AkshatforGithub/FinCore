import type {
  LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4Content, LanguageModelV4StreamPart,
} from "@ai-sdk/provider";

// A deterministic stand-in for a real model, used when AI is disabled or no provider works.
// It still goes through the real AI SDK pipeline: it picks a tool by keyword, then turns the
// tool's result into a short answer, so tools, multi-step calls and streaming all run for real.

type Json = Record<string, unknown>;

function lastUserText(options: LanguageModelV4CallOptions): string {
  for (let i = options.prompt.length - 1; i >= 0; i--) {
    const m = options.prompt[i];
    if (m.role === "user") return m.content.map((p) => (p.type === "text" ? p.text : "")).join(" ");
  }
  return "";
}

function pickTool(text: string): string | null {
  const t = text.toLowerCase();
  if (/dispute|complain|refund/.test(t)) return "myDisputes";
  if (/top.?up|card|deposit/.test(t)) return "myTopups";
  if (/transaction|spent|spend|recent|activity|paid|sent|history/.test(t)) return "recentTransactions";
  if (/balance|how much|wallet|money|savings|afford/.test(t)) return "getBalances";
  return null;
}

function describe(toolName: string, out: Json): string {
  switch (toolName) {
    case "getBalances": {
      const ws = out.wallets as { name: string; balance: string }[];
      return `Here are your balances: ${ws.map((w) => `${w.name} ${w.balance}`).join(", ")}. Total: ${out.total}.`;
    }
    case "recentTransactions": {
      const ts = out.transactions as { date: string; description: string; amount: string; status: string }[];
      if (!ts.length) return "You don't have any transactions yet.";
      return `Your ${ts.length} most recent transactions:\n${ts.map((t) => `- ${t.date} · ${t.description} · ${t.amount} (${t.status})`).join("\n")}`;
    }
    case "myDisputes": {
      const ds = out.disputes as { id: string; amount: string; status: string }[];
      if (!ds.length) return "You have no disputes. You can raise one from the Transactions page.";
      return `Your disputes:\n${ds.map((d) => `- ${d.id} · ${d.amount} · ${d.status}`).join("\n")}`;
    }
    case "myTopups": {
      const ts = out.topups as { id: string; amount: string; status: string }[];
      if (!ts.length) return "You haven't made any top-ups. Use the Top up page to add simulated money.";
      return `Your top-ups:\n${ts.map((t) => `- ${t.id} · ${t.amount} · ${t.status}`).join("\n")}`;
    }
    default:
      return "Done.";
  }
}

const HELP =
  "I'm the FinCore demo assistant (offline mode). I can show your balances, recent transactions, " +
  "disputes and top-ups. Try: \"What's my balance?\" I can't move money; use the Transfer page for that.";

function respond(options: LanguageModelV4CallOptions): { content: LanguageModelV4Content[]; toolCall: boolean } {
  const last = options.prompt.at(-1);
  if (last?.role === "tool") {
    const texts = last.content.flatMap((p) => {
      if (p.type !== "tool-result") return [];
      if (p.output.type === "json") return [describe(p.toolName, p.output.value as Json)];
      return ["Sorry, I couldn't look that up."];
    });
    return { content: [{ type: "text", text: texts.join("\n\n") }], toolCall: false };
  }
  const toolName = pickTool(lastUserText(options));
  if (toolName && options.tools?.some((t) => t.name === toolName)) {
    return {
      content: [{ type: "tool-call", toolCallId: `mock_${Date.now()}`, toolName, input: "{}" }],
      toolCall: true,
    };
  }
  return { content: [{ type: "text", text: HELP }], toolCall: false };
}

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: 0, reasoning: undefined },
};

export const mockModel: LanguageModelV4 = {
  specificationVersion: "v4",
  provider: "fincore",
  modelId: "mock",
  supportedUrls: {},
  async doGenerate(options) {
    const { content, toolCall } = respond(options);
    return { content, finishReason: { unified: toolCall ? "tool-calls" : "stop", raw: undefined }, usage, warnings: [] };
  },
  async doStream(options) {
    const { content, toolCall } = respond(options);
    const parts: LanguageModelV4StreamPart[] = [{ type: "stream-start", warnings: [] }];
    for (const c of content) {
      if (c.type === "text") {
        parts.push({ type: "text-start", id: "t1" });
        // Stream word by word so the UI behaves like a real model.
        for (const word of c.text.split(/(?<= )/)) parts.push({ type: "text-delta", id: "t1", delta: word });
        parts.push({ type: "text-end", id: "t1" });
      } else if (c.type === "tool-call") {
        parts.push(c);
      }
    }
    parts.push({ type: "finish", finishReason: { unified: toolCall ? "tool-calls" : "stop", raw: undefined }, usage });
    return {
      stream: new ReadableStream<LanguageModelV4StreamPart>({
        start(controller) {
          for (const p of parts) controller.enqueue(p);
          controller.close();
        },
      }),
    };
  },
};
