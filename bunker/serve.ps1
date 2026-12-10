# serve.ps1 - a tiny static web server for the folder it sits in (no dependencies).
#   powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1 [port]
# Used by Play-Windows.bat when neither Python nor Node is installed.
param([int]$Port = 8000)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8';
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg';
  '.png' = 'image/png'; '.webp' = 'image/webp'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon';
  '.txt' = 'text/plain; charset=utf-8'; '.woff2' = 'font/woff2'
}
$listener = $null
for ($try = $Port; $try -lt ($Port + 10); $try++) {
  try {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$try/")
    $l.Start()
    $listener = $l; $Port = $try; break
  } catch { }
}
if (-not $listener) { Write-Host "Could not start the server (no free port)."; exit 1 }
Write-Host "Serving $root"
Write-Host "Open http://localhost:$Port/   (Ctrl+C to stop)"
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $p = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
  if ($p.EndsWith('/')) { $p += 'index.html' }
  $file = [System.IO.Path]::GetFullPath((Join-Path $root $p.TrimStart('/')))
  if (-not $file.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
    $ctx.Response.StatusCode = 403; $ctx.Response.Close(); continue
  }
  if (Test-Path $file -PathType Leaf) {
    $ext = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
    if ($types.ContainsKey($ext)) { $ctx.Response.ContentType = $types[$ext] } else { $ctx.Response.ContentType = 'application/octet-stream' }
    $ctx.Response.Headers['Cache-Control'] = 'no-store'
    $bytes = [System.IO.File]::ReadAllBytes($file)
    $ctx.Response.ContentLength64 = $bytes.Length
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  } else {
    $ctx.Response.StatusCode = 404
  }
  $ctx.Response.Close()
}
