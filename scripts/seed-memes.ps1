# Carga memes populares de Imgflip (API publica get_memes) en MemeFinder.
# Uso: powershell -File scripts\seed-memes.ps1 -Count 20
param(
  [int]$Count = 20,
  [string]$WorkDir = (Join-Path $env:TEMP 'memefinder-seed')
)
$ErrorActionPreference = 'Stop'
$base = 'https://nbinodasdrmkflwqmvst.supabase.co'
# Key publica (anon), la misma que usa index.html
$k = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5iaW5vZGFzZHJta2Zsd3FtdnN0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5Mzk4OTQsImV4cCI6MjExMjUxNTg5NH0.0wEvUutbpH8QLAzjgQSSg1degyXspiotTaQtMpnXt4k'

New-Item -ItemType Directory -Force $WorkDir | Out-Null
$memes = (Invoke-RestMethod 'https://api.imgflip.com/get_memes').data.memes |
  Where-Object { $_.url -match '\.(jpg|png)$' } | Select-Object -First $Count

$existing = (Invoke-RestMethod "$base/rest/v1/memes?select=image_path" -Headers @{ apikey = $k; Authorization = "Bearer $k" }).image_path

$i = 0
foreach ($m in $memes) {
  $i++
  $ext = [IO.Path]::GetExtension($m.url).TrimStart('.')
  if ($existing -contains "imgflip-$($m.id).$ext") { Write-Output "[$i/$Count] ya estaba: $($m.name)"; continue }
  $mime = if ($ext -eq 'png') { 'image/png' } else { 'image/jpeg' }
  $file = Join-Path $WorkDir "$($m.id).$ext"
  curl.exe -s -L -o $file $m.url
  $path = "imgflip-$($m.id).$ext"
  # Sin upsert: el rol anon solo puede insertar. Si ya existe, Storage responde 409 y se reutiliza.
  $up = curl.exe -s -X POST "$base/storage/v1/object/memes/$path" -H "Authorization: Bearer $k" -H "apikey: $k" -H "Content-Type: $mime" --data-binary "@$file"
  if ($up -notmatch '"Key"' -and $up -notmatch 'already exists|Duplicate') { Write-Output "[$i/$Count] ERROR subiendo $($m.name): $up"; continue }
  $body = Join-Path $WorkDir 'ingest.json'
  [IO.File]::WriteAllText($body, "{`"image_path`":`"$path`"}")
  $out = curl.exe -s -X POST "$base/functions/v1/ingest" -H "Authorization: Bearer $k" -H "apikey: $k" -H 'Content-Type: application/json' --data-binary "@$body"
  try {
    $j = $out | ConvertFrom-Json
    if ($j.error) { Write-Output "[$i/$Count] ERROR $($m.name): $($j.error)" }
    else { Write-Output "[$i/$Count] OK $($m.name) -> $($j.situations_es[0])" }
  } catch { Write-Output "[$i/$Count] ERROR $($m.name): $out" }
  Start-Sleep -Seconds 4  # respetar el limite por minuto del free tier de Gemini
}
