import { convertToModelMessages, createUIMessageStreamResponse, isStepCount, streamText, toUIMessageStream, type UIMessage } from "ai";
import { z } from "zod";
import { assistantModel } from "@/lib/ai/model";
import { assistantTools } from "@/lib/ai/tools";
import { readJson, route } from "@/lib/api";
import { requireCustomer } from "@/lib/demo-user";

export const maxDuration = 60;

const body = z.object({
  messages: z.array(z.looseObject({
    id: z.string(),
    role: z.enum(["user", "assistant"]), // client-sent system messages are refused
    parts: z.array(z.looseObject({ type: z.string() })),
  })).min(1).max(40),
});

function systemPrompt(name: string) {
  return [
    `You are the assistant inside FinCore, a demo wallet with SIMULATED money. You are helping ${name}.`,
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    "Use the tools to look up the customer's own balances, transactions, disputes and top-ups. Never guess numbers;",
    "quote amounts exactly as the tools return them.",
    "You are read-only: you cannot send money, top up, reverse or dispute anything. Point the customer to the",
    "Transfer, Top up or Transactions pages (Dispute button) for that.",
    "You only know this customer's data. Keep answers short and plain. Remind them the money is simulated if relevant.",
  ].join(" ");
}

export const POST = route(async (req) => {
  const user = await requireCustomer(req);
  const { messages } = body.parse(await readJson(req));
  const result = streamText({
    model: assistantModel(),
    system: systemPrompt(user.name),
    messages: await convertToModelMessages(messages as unknown as UIMessage[]),
    tools: assistantTools(user.id),
    stopWhen: isStepCount(5),
  });
  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) });
});
