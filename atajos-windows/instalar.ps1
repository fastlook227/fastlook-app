# FAST LOOK · Instala (o con -Desinstalar quita) los atajos globales para el usuario actual de Windows.
# No requiere administrador: copia a %LOCALAPPDATA%\FastLookAtajos y crea accesos en Inicio (arranque al iniciar sesión)
# y en el Escritorio. Conserva FastLookAtajos.ini si ya existe (tu Url y tus atajos).
param([switch]$Desinstalar)
$ErrorActionPreference = 'Stop'
$destino = Join-Path $env:LOCALAPPDATA 'FastLookAtajos'
$inicio = Join-Path ([Environment]::GetFolderPath('Startup')) 'FAST LOOK Atajos.lnk'
$escritorio = Join-Path ([Environment]::GetFolderPath('Desktop')) 'FAST LOOK.lnk'

# Cierra la copia en ejecución (sólo la de esta carpeta).
Get-CimInstance Win32_Process -Filter "Name LIKE 'AutoHotkey%'" | Where-Object { $_.CommandLine -like "*$destino*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

if ($Desinstalar) {
  Remove-Item $inicio, $escritorio -ErrorAction SilentlyContinue
  Write-Host "Atajos desinstalados. La carpeta $destino se conserva (borrala a mano si ya no la quieres)."
  return
}

$ahk = @("$env:ProgramFiles\AutoHotkey\v2\AutoHotkey64.exe", "$env:LOCALAPPDATA\Programs\AutoHotkey\v2\AutoHotkey64.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $ahk) { throw 'Falta AutoHotkey v2. Instalalo desde https://www.autohotkey.com (v2.0) y vuelve a ejecutar instalar.cmd.' }

New-Item -ItemType Directory -Force $destino | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'FastLookAtajos.ahk') $destino -Force
$ini = Join-Path $destino 'FastLookAtajos.ini'
if (-not (Test-Path $ini)) { Copy-Item (Join-Path $PSScriptRoot 'FastLookAtajos.ini') $ini }
if ((Get-Content $ini -Raw) -match 'TU-DOMINIO') {
  $url = (Read-Host 'Direccion de FAST LOOK (ej. https://fastlook.vercel.app)').Trim().TrimEnd('/')
  # HTTPS para produccion; HTTP solo para pruebas en esta misma PC (localhost / 127.0.0.1).
  if ($url -notmatch '^(https://[^/\s:]+(:\d+)?|http://(localhost|127\.0\.0\.1)(:\d+)?)(/\S*)?$') { throw 'La direccion debe empezar con https:// (http:// solo para localhost o 127.0.0.1)' }
  (Get-Content $ini -Raw) -replace 'Url=.*', "Url=$url" | Set-Content $ini -Encoding UTF8
}

$shell = New-Object -ComObject WScript.Shell
foreach ($acceso in @(@{ Ruta = $inicio; Args = '' }, @{ Ruta = $escritorio; Args = ' venta' })) {
  $lnk = $shell.CreateShortcut($acceso.Ruta)
  $lnk.TargetPath = $ahk
  $lnk.Arguments = "`"$destino\FastLookAtajos.ahk`"$($acceso.Args)"
  $lnk.WorkingDirectory = $destino
  $lnk.Save()
}
Start-Process $ahk "`"$destino\FastLookAtajos.ahk`""
Write-Host "Listo. Atajos activos (icono H en la bandeja). Arrancan solos al iniciar sesion en Windows."
Write-Host "Configuracion: $ini"
