import { GoogleGenAI } from "@google/genai";

const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 45000;

// Talks to Gemini. Yields { type: "text", delta } while the answer is written, and one
// { type: "calls", calls, modelParts } when Gemini asks to use tools. The raw parts are kept
// exactly as Gemini sent them, because newer models need their hidden "thought signature" back.
export async function* geminiGenerate({ contents, systemInstruction, tools = [], signal, client }) {
  if (!client && !process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing. Add it to the .env file in the devreview folder, then restart the server.");
  }
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const config = { systemInstruction, abortSignal };
  if (tools.length) config.tools = [{ functionDeclarations: tools }];

  try {
    const ai = client ?? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const stream = await ai.models.generateContentStream({ model, contents, config });
    const parts = [];
    for await (const chunk of stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        parts.push(part);
        if (part.text && !part.thought) yield { type: "text", delta: part.text };
      }
    }
    const calls = parts.filter((p) => p.functionCall).map((p) => ({ id: p.functionCall.id, name: p.functionCall.name, args: p.functionCall.args ?? {} }));
    if (calls.length) yield { type: "calls", calls, modelParts: parts };
  } catch (error) {
    if (timeout.aborted) {
      throw new Error(`Gemini did not answer in ${TIMEOUT_MS / 1000} seconds (model: ${model}). Run "node server/check-ai.mjs" to test.`);
    }
    throw Object.assign(new Error(`Gemini error (model: ${model}): ${error.message}`), { status: error.status });
  }
}

export const geminiModel = { generate: geminiGenerate };

// Text only, used by the setup check.
export async function* geminiStream(args) {
  for await (const event of geminiGenerate({ ...args, tools: [] })) if (event.type === "text") yield event.delta;
}
