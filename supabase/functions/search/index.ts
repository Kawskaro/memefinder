// Recibe { query } en español (con slang), Gemini (free tier) la convierte en una "situación" en inglés,
// se vectoriza con gte-small y se buscan los memes más cercanos con pgvector.
// Si Gemini está lento o saturado, se busca con la frase original para que el demo nunca se quede pegado.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
// Modelos rápidos primero; si uno está saturado (503/429) se prueba el siguiente.
const MODELS = (Deno.env.get("GEMINI_MODELS") ?? "gemini-flash-lite-latest,gemini-flash-latest").split(",");

const embedder = new Supabase.ai.Session("gte-small");
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

async function gemini(body: unknown, timeoutMs: number): Promise<string> {
  if (!GEMINI_KEY) throw new Error("falta el secret GEMINI_API_KEY");
  const deadline = Date.now() + timeoutMs;
  let lastError = "sin respuesta";
  for (const model of MODELS) {
    const left = deadline - Date.now();
    if (left < 500) break;
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model.trim()}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(left),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        lastError = `${model} ${res.status}: ${json?.error?.message ?? "error"}`;
        continue;
      }
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text;
      lastError = `${model}: respuesta vacía`;
    } catch (e) {
      lastError = `${model}: ${(e as Error).name === "TimeoutError" ? "timeout" : (e as Error).message}`;
    }
  }
  throw new Error(lastError);
}

async function toSituation(query: string): Promise<string> {
  const text = await gemini({
    contents: [{
      parts: [{
        text: `Alguien busca un meme para esta situación (puede tener slang chileno): "${query}".
Reescríbela en inglés como una situación de la vida real, explicando el significado (no traduzcas slang literal). Una frase corta.`,
      }],
    }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: { situation_en: { type: "STRING" } },
        required: ["situation_en"],
      },
    },
  }, 8000);
  return JSON.parse(text).situation_en;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { query } = await req.json();
    if (!query?.trim()) throw new Error("falta query");

    const t0 = Date.now();
    let situation = query;
    let ai = true;
    try {
      situation = await toSituation(query);
    } catch (e) {
      console.warn("Gemini falló, busco con la frase original:", (e as Error).message);
      ai = false;
    }
    const t1 = Date.now();
    const embedding = await embedder.run(situation, { mean_pool: true, normalize: true });
    const { data, error } = await supabase.rpc("match_memes", {
      query_embedding: JSON.stringify(embedding),
      match_count: 6,
    });
    if (error) throw error;

    return Response.json(
      { query, understood_as: situation, ai, ms: { ai: t1 - t0, search: Date.now() - t1 }, results: data },
      { headers: cors },
    );
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 500, headers: cors });
  }
});
