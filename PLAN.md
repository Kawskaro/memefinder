# MemeFinder 🧠 — buscador de memes por significado

> Subes los memes de tu grupo y los buscas por lo que **significan**:
> "cuando llegas tarde al carrete" → aparece el meme correcto, aunque no tenga esas palabras.

## Veredicto de factibilidad: ✅ SÍ en 60 min (con el recorte correcto)

Lo que lo hace viable:
- **Nada que compilar**: frontend = un solo `index.html` con `supabase-js` por CDN. No hace falta Node.
- **Backend 100% Supabase**: tablas, pgvector, Storage y Edge Functions se crean/despliegan vía MCP desde acá, sin CLI.
- **Embeddings gratis**: modelo `gte-small` integrado en Edge Functions (sin API externa).
- **Una sola API key externa, gratis**: Gemini free tier de Google AI Studio (para "ver" el meme y entender la búsqueda). Se eligió en vez de Claude porque no pide tarjeta.

## El truco que hace que funcione bien (y que impresiona)

`gte-small` **solo entiende inglés**, y "carrete", "pololo", "la wea" no los entendería. Solución:

1. **Al subir**: Claude (visión) mira el meme y devuelve:
   - texto del meme (OCR)
   - descripción
   - **5–8 situaciones en las que mandarías este meme**, en inglés ← esto es lo que se vectoriza
   - las mismas situaciones en español (para mostrar en la UI)
2. **Al buscar**: Claude traduce la búsqueda (con slang chileno) a una "situación" en inglés → embedding → pgvector.

La búsqueda compara *situación vs. situaciones* en vez de *palabras vs. palabras*, por eso encuentra significado.
**Momento wow del demo**: cada meme muestra "🤖 La IA cree que sirve para: …" y el resultado muestra *por qué* matcheó.

## Arquitectura

```
index.html ──upload──▶ Storage (bucket público "memes")
     │                      │
     └──▶ Edge Fn `ingest` ─┴─▶ Claude Haiku (visión) ─▶ gte-small ─▶ tabla memes (vector 384)
     └──▶ Edge Fn `search` ───▶ Claude Haiku (reescribe query) ─▶ gte-small ─▶ RPC match_memes
```

- Tabla `memes`: id, image_path, ocr_text, description, situations_es[], situations_en text, embedding vector(384), created_at
- RPC `match_memes(query_embedding, match_count)` con similitud coseno + índice HNSW
- RLS: lectura pública; escritura solo desde Edge Functions (service role)

## Cronograma (60 min)

| Min | Bloque | Resultado |
|---|---|---|
| 0–8 | Setup | git + gh instalados, repo creado, proyecto Supabase activo, secret `ANTHROPIC_API_KEY` |
| 8–15 | DB | migración: pgvector, tabla, RPC, bucket → **commit** |
| 15–30 | Edge Functions | `ingest` + `search` desplegadas y probadas con 1 meme → **commit** |
| 30–45 | Frontend | `index.html`: drag & drop, barra de búsqueda, grilla, "por qué matcheó" → **commit** |
| 45–53 | Carga | subir 15–25 memes reales del grupo + probar 5 búsquedas del guion → **commit** |
| 53–60 | Deploy | GitHub Pages + QR para que tus amigos busquen desde el celular |

## Fuera de alcance (a propósito)
Login, carpetas por grupo, borrar o editar memes, video y GIF animado.

## Riesgos y plan B
| Riesgo | Mitigación |
|---|---|
| Claude lento al subir (3–5 s/meme) | spinner + precargar los memes **antes** del demo |
| Imágenes pesadas | redimensionar en el navegador a ≤1024 px antes de subir |
| Mala búsqueda en vivo | tener 5 búsquedas probadas en el guion |
| Se cae el wifi del evento | screenshot/video de respaldo grabado al minuto 55 |

## Guion del demo (90 segundos)
1. "Todos tenemos 500 memes y nunca encontramos el que queremos."
2. Subo un meme en vivo → aparece "🤖 sirve para: …" (wow #1)
3. Busco "cuando llegas tarde al carrete" → meme exacto (wow #2)
4. Le paso el celular (QR) a alguien del público para que busque lo que quiera (wow #3)
