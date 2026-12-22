import { GoogleGenAI } from "@google/genai";

const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 45000;

export async function* geminiStream({ contents, systemInstruction, signal }) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is missing. Add it to the .env file in the devreview folder, then restart the server.");
  }
  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const chunks = await ai.models.generateContentStream({
      model,
      contents,
      config: { systemInstruction, abortSignal },
    });
    for await (const chunk of chunks) {
      if (chunk.text) yield chunk.text;
    }
  } catch (error) {
    if (timeout.aborted) {
      throw new Error(`Gemini did not answer in ${TIMEOUT_MS / 1000} seconds (model: ${model}). Run "node server/check-ai.mjs" to test.`);
    }
    throw new Error(`Gemini error (model: ${model}): ${error.message}`);
  }
}
