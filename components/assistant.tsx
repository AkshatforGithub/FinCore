"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Fragment, useEffect, useRef, useState } from "react";

const transport = new DefaultChatTransport({ api: "/api/assistant" });

const toolLabel: Record<string, string> = {
  getBalances: "Checked your balances",
  recentTransactions: "Looked up your transactions",
  myDisputes: "Looked up your disputes",
  myTopups: "Looked up your top-ups",
};

const suggestions = ["What's my balance?", "Show my recent transactions", "Do I have any open disputes?"];

/** Minimal formatting for model text: **bold** and line breaks. */
function RichText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap">
      {text.split(/(\*\*[^*]+\*\*)/g).map((chunk, i) =>
        chunk.startsWith("**") && chunk.endsWith("**")
          ? <strong key={i}>{chunk.slice(2, -2)}</strong>
          : <Fragment key={i}>{chunk}</Fragment>)}
    </p>
  );
}

function Message({ m }: { m: UIMessage }) {
  const mine = m.role === "user";
  return (
    <div className={`flex flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
      {m.parts.map((part, i) => {
        if (part.type === "text") {
          return (
            <div key={i} className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-sm ${mine ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-900"}`}>
              <RichText text={part.text} />
            </div>
          );
        }
        if (part.type.startsWith("tool-")) {
          const name = part.type.slice(5);
          const state = "state" in part ? part.state : undefined;
          return (
            <span key={i} className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-500">
              {state === "output-error" ? "Lookup failed" : toolLabel[name] ?? name}
              {state !== "output-available" && state !== "output-error" ? "…" : ""}
            </span>
          );
        }
        return null;
      })}
    </div>
  );
}

function Chat() {
  const { messages, sendMessage, status, error, stop, regenerate } = useChat({ transport });
  const [input, setInput] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);

  function send(text: string) {
    if (!text.trim() || busy) return;
    sendMessage({ text });
    setInput("");
  }

  return (
    <>
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {messages.length === 0 && (
          <div className="flex flex-col gap-3 text-sm text-slate-600">
            <p>Ask about your balances, transactions, disputes or top-ups. I can read your data but can&apos;t move money.</p>
            <div className="flex flex-col items-start gap-2">
              {suggestions.map((s) => (
                <button key={s} onClick={() => send(s)}
                  className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => <Message key={m.id} m={m} />)}
        {status === "submitted" && <p className="text-xs text-slate-500">Thinking…</p>}
        {error && (
          <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            The assistant couldn&apos;t answer just now.{" "}
            <button className="font-semibold underline" onClick={() => regenerate()}>Try again</button>
          </div>
        )}
        <div ref={end} />
      </div>
      <form className="flex gap-2 border-t border-slate-200 p-3" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <input aria-label="Message the assistant" value={input} onChange={(e) => setInput(e.target.value)} maxLength={500}
          placeholder="Ask about your money…"
          className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200" />
        {busy ? (
          <button type="button" onClick={() => stop()} className="h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">Stop</button>
        ) : (
          <button type="submit" disabled={!input.trim()} className="h-10 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">Send</button>
        )}
      </form>
    </>
  );
}

/** Right-side drawer. Remounted per user (key) so one customer never sees another's chat. */
export function AssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <aside aria-label="Assistant" aria-hidden={!open}
      className={`fixed inset-y-0 right-0 z-40 flex w-full max-w-[400px] flex-col border-l border-slate-200 bg-white shadow-xl transition-transform ${open ? "translate-x-0" : "pointer-events-none translate-x-full"}`}>
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
        <div>
          <div className="font-semibold">Assistant</div>
          <div className="text-[11px] text-slate-500">Read-only · simulated money · answers can be wrong</div>
        </div>
        <button onClick={onClose} aria-label="Close assistant" className="h-9 rounded-md px-3 text-sm text-slate-600 hover:bg-slate-100">Close</button>
      </div>
      <Chat />
    </aside>
  );
}
