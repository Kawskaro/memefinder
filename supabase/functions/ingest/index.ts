// Recibe { image_path } de un meme ya subido al bucket "memes",
// Gemini (free tier) lo "mira" y describe para qué sirve, se vectoriza con gte-small y se guarda.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY");
// Modelos rápidos primero; si uno está saturado (503/429) se prueba el siguiente.
const MODELS = (Deno.env.get("GEMINI_MODELS") ?? "gemini-flash-lite-latest,gemini-flash-latest").split(",");

const PROMPT = `Eres experto en memes y cultura de internet (incluido el slang chileno).
Mira este meme y devuelve:
- ocr_text: el texto que aparece en la imagen, tal cual ("" si no tiene).
- description: qué muestra el meme y cuál es el chiste, en español, 1-2 frases.
- situations_es: 6 situaciones concretas de la vida real en las que alguien mandaría este meme a su grupo de amigos, en español chileno informal y cortas (ej: "cuando llegas tarde al carrete").
- situations_en: las mismas 6 situaciones traducidas al inglés, explicando el significado (no traduzcas slang literal).`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    ocr_text: { type: "STRING" },
    description: { type: "STRING" },
    situations_es: { type: "ARRAY", items: { type: "STRING" } },
    situations_en: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["ocr_text", "description", "situations_es", "situations_en"],
};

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
  throw new Error(`Gemini no respondió (${lastError}). Intenta de nuevo.`);
}

async function describeMeme(bytes: Uint8Array, mimeType: string) {
  const text = await gemini({
    contents: [{
      parts: [
        { inline_data: { mime_type: mimeType, data: encodeBase64(bytes) } },
        { text: PROMPT },
      ],
    }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA },
  }, 60000);
  return JSON.parse(text) as {
    ocr_text: string;
    description: string;
    situations_es: string[];
    situations_en: string[];
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { image_path } = await req.json();
    if (!image_path) throw new Error("falta image_path");

    const { data: file, error: dlError } = await supabase.storage.from("memes").download(image_path);
    if (dlError || !file) throw new Error("no encontré la imagen en Storage");
    const meme = await describeMeme(new Uint8Array(await file.arrayBuffer()), file.type || "image/jpeg");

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
