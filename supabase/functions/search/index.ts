// Recibe { query } en español (con slang), Claude la convierte en una "situación" en inglés,
// se vectoriza con gte-small y se buscan los memes más cercanos con pgvector.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk/helpers/zod";
import { z } from "npm:zod";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const QuerySchema = z.object({ situation_en: z.string() });

const embedder = new Supabase.ai.Session("gte-small");
const anthropic = new Anthropic();
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { query } = await req.json();
    if (!query?.trim()) throw new Error("falta query");

    const response = await anthropic.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 1000,
      output_config: { effort: "low", format: zodOutputFormat(QuerySchema) },
      messages: [{
        role: "user",
        content: `Alguien busca un meme para esta situación (puede tener slang chileno): "${query}".
Rescríbela en inglés como una situación de la vida real, explicando el significado (no traduzcas slang literal). Una frase.`,
      }],
    });
    const situation = response.parsed_output?.situation_en ?? query;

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
