// Recibe { image_path } de un meme ya subido al bucket "memes",
// Claude lo "mira" y describe para qué sirve, se vectoriza con gte-small y se guarda.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk/helpers/zod";
import { z } from "npm:zod";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MemeSchema = z.object({
  ocr_text: z.string(),
  description: z.string(),
  situations_es: z.array(z.string()),
  situations_en: z.array(z.string()),
});

const PROMPT = `Eres experto en memes y cultura de internet (incluido el slang chileno).
Mira este meme y devuelve:
- ocr_text: el texto que aparece en la imagen, tal cual ("" si no tiene).
- description: qué muestra el meme y cuál es el chiste, en español, 1-2 frases.
- situations_es: 6 situaciones concretas de la vida real en las que alguien mandaría este meme a su grupo de amigos, en español chileno informal y cortas (ej: "cuando llegas tarde al carrete").
- situations_en: las mismas 6 situaciones traducidas al inglés, explicando el significado (no traduzcas slang literal).`;

const embedder = new Supabase.ai.Session("gte-small");
const anthropic = new Anthropic(); // lee ANTHROPIC_API_KEY de los secrets
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { image_path } = await req.json();
    if (!image_path) throw new Error("falta image_path");
    const imageUrl = supabase.storage.from("memes").getPublicUrl(image_path).data.publicUrl;

    const response = await anthropic.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(MemeSchema) },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "url", url: imageUrl } },
          { type: "text", text: PROMPT },
        ],
      }],
    });
    if (response.stop_reason === "refusal" || !response.parsed_output) {
      throw new Error("Claude no pudo analizar este meme");
    }
    const meme = response.parsed_output;

    const embedding = await embedder.run(meme.situations_en.join(". "), {
      mean_pool: true,
      normalize: true,
    });

    const { data, error } = await supabase.from("memes").insert({
      image_path,
      ocr_text: meme.ocr_text,
      description: meme.description,
      situations_es: meme.situations_es,
      situations_en: meme.situations_en.join(" | "),
      embedding: JSON.stringify(embedding),
    }).select("id, image_path, ocr_text, description, situations_es").single();
    if (error) throw error;

    return Response.json(data, { headers: cors });
  } catch (e) {
    console.error(e);
    return Response.json({ error: String((e as Error).message ?? e) }, { status: 500, headers: cors });
  }
});
