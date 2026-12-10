// Recibe { query } en español (con slang), Gemini (free tier) la convierte en una "situación" en inglés,
// se vectoriza con gte-small y se buscan los memes más cercanos con pgvector.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest";

const embedder = new Supabase.ai.Session("gte-small");
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

async function toSituation(query: string): Promise<string> {
  if (!GEMINI_KEY) throw new Error("falta el secret GEMINI_API_KEY");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `Alguien busca un meme para esta situación (puede tener slang chileno): "${query}".
Reescríbela en inglés como una situación de la vida real, explicando el significado (no traduzcas slang literal). Una frase.`,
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
      }),
    },
  );
  const json = await res.json();
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${json?.error?.message ?? "error"}`);
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  return text ? JSON.parse(text).situation_en : query;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { query } = await req.json();
    if (!query?.trim()) throw new Error("falta query");

    const situation = await toSituation(query);
    const embedding = await embedder.run(situation, { mean_pool: true, normalize: true });
    const { data, error } = await supabase.rpc("match_memes", {
      query_embedding: JSON.stringify(embedding),
      match_count: 6,
    });
    if (error) throw error;

    return Response.json({ query, understood_as: situation, results: data }, { headers: cors });
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 500, headers: cors });
  }
});
