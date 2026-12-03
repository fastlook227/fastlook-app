; FAST LOOK · Atajos globales de Windows (AutoHotkey v2).
; Desde cualquier ventana: busca la ventana de FAST LOOK (la restaura y la trae al frente) y le pide la acción con una tecla
; interna F13–F16 que la app interpreta (utils/atajosGlobales.ts). Si FAST LOOK está cerrado, lo abre en su propia ventana
; con ?atajo=<acción>; la app la ejecuta sólo después de iniciar sesión. Nunca escribe letras ni Enter en la página y
; nunca confirma un cobro. No usa contraseñas, tokens ni la red.
#Requires AutoHotkey v2.0
#SingleInstance Force
#UseHook true
Persistent
SetTitleMatchMode 2

INI := A_ScriptDir "\FastLookAtajos.ini"
URL := Trim(IniRead(INI, "FastLook", "Url", ""))
TITULO := IniRead(INI, "FastLook", "TituloVentana", "FAST LOOK APP")
PERFIL := IniRead(INI, "FastLook", "PerfilChrome", "Default")
ESPERA_ARRANQUE := Integer(IniRead(INI, "FastLook", "EsperaArranqueSeg", "30"))
CHROME := BuscarChrome(IniRead(INI, "FastLook", "Chrome", ""))
ARGS_CHROME := IniRead(INI, "FastLook", "ArgumentosChrome", "")
EXCLUIDAS := StrSplit(IniRead(INI, "Conflictos", "PasarEn", ""), ",", " `t")
ACCIONES := Map("Venta", ["venta", "{F13}"], "Buscar", ["buscar", "{F14}"], "Carrito", ["carrito", "{F15}"], "Cobro", ["cobro", "{F16}"])
POR_DEFECTO := Map("Venta", "^!v", "Buscar", "^!b", "Carrito", "^!c", "Cobro", "^!Enter")

; En las aplicaciones de [Conflictos] PasarEn (p. ej. Excel: Ctrl+Alt+V = Pegado especial) la combinación llega intacta.
HotIf (*) => !VentanaExcluida()
for nombre, accion in ACCIONES {
    tecla := Trim(IniRead(INI, "Atajos", nombre, POR_DEFECTO[nombre]))
    if (tecla = "")
        continue  ; vacío = ese atajo desactivado
    try Hotkey "$" tecla, Disparar.Bind(accion[1], accion[2], tecla)
    catch as e
        MsgBox "No se pudo registrar el atajo " nombre " = " tecla "`n" e.Message, "FAST LOOK · Atajos", "Icon!"
}
HotIf

A_IconTip := "FAST LOOK · Atajos"
A_TrayMenu.Delete()
A_TrayMenu.Add("Atajos activos", AlternarActivos)
A_TrayMenu.Add("Abrir configuración", (*) => Run('notepad.exe "' INI '"'))
A_TrayMenu.Add("Recargar", (*) => Reload())
A_TrayMenu.Add()
A_TrayMenu.Add("Salir", (*) => ExitApp())
if (IniRead(INI, "Atajos", "Activos", "1") = "1")
    A_TrayMenu.Check("Atajos activos")
else
    Suspend true

; Argumento opcional (acceso directo del escritorio): FastLookAtajos.ahk venta|buscar|carrito|cobro
if (A_Args.Length && A_Args[1] ~= "^(venta|buscar|carrito|cobro)$")
    for _, accion in ACCIONES
        if (accion[1] = A_Args[1])
            Ejecutar(accion[1], accion[2])

Disparar(accion, teclaInterna, tecla, *) {
    ; Espera a que suelten la combinación: nada de Ctrl/Alt pegados ni repeticiones (#MaxThreadsPerHotkey 1 las descarta).
    KeyWait "Ctrl", "T1"
    KeyWait "Alt", "T1"
    KeyWait RegExReplace(tecla, "^[\^!+#<>*~$]+"), "T1"
    Ejecutar(accion, teclaInterna)
}

Ejecutar(accion, teclaInterna) {
    global URL, TITULO, PERFIL, ESPERA_ARRANQUE, CHROME, ARGS_CHROME
    ventana := VentanaFastLook()
    if !ventana {
        if (URL = "" || InStr(URL, "TU-DOMINIO")) {
            MsgBox "Configura la dirección de FAST LOOK (Url) en:`n" A_ScriptDir "\FastLookAtajos.ini", "FAST LOOK · Atajos", "Icon!"
            return
        }
        if !CHROME {
            MsgBox "No se encontró Google Chrome. Indica su ruta (Chrome) en FastLookAtajos.ini.", "FAST LOOK · Atajos", "Icon!"
            return
        }
        ; Ventana propia de FAST LOOK (sin barra de direcciones) con el perfil habitual: conserva la sesión; si expiró, pide acceso.
        Run '"' CHROME '" --profile-directory="' PERFIL '" ' ARGS_CHROME ' --app="' URL (InStr(URL, "?") ? "&" : "?") "atajo=" accion '"'
        if !WinWait(TITULO " ahk_exe chrome.exe", , ESPERA_ARRANQUE)
            return
        ventana := WinExist()
        Activar(ventana)
        return  ; la acción ya va en la dirección: no se manda tecla (la página aún carga)
    }
    if !Activar(ventana)
        return
    Send teclaInterna
}

Activar(ventana) {
    minimizada := WinGetMinMax(ventana) = -1
    ; Minimizada pero aún «activa» (p. ej. Win+D): restaurarla no devuelve el teclado a la página; se activa otra antes.
    if minimizada && WinActive(ventana)
        WinActivate "ahk_class Shell_TrayWnd"
    if minimizada
        WinRestore ventana
    WinActivate ventana
    if !WinWaitActive(ventana, , 2)
        return false
    ; Chrome entrega el foco a la página un instante después de activarse (más al restaurar); antes, la tecla se pierde.
    Sleep minimizada ? 400 : 120
    return true
}

; Una sola ventana: prioriza la ventana propia de FAST LOOK; si no, una pestaña ACTIVA de Chrome con FAST LOOK.
VentanaFastLook() {
    global TITULO
    candidata := 0
    for id in WinGetList(TITULO " ahk_exe chrome.exe") {
        if !InStr(WinGetTitle(id), " - Google Chrome")
            return id
        candidata := candidata || id
    }
    return candidata
}

VentanaExcluida() {
    global EXCLUIDAS
    for criterio in EXCLUIDAS
        if (criterio != "" && WinActive(criterio))
            return true
    return false
}

AlternarActivos(nombre, *) {
    global INI
    Suspend -1
    A_TrayMenu.ToggleCheck(nombre)
    IniWrite A_IsSuspended ? "0" : "1", INI, "Atajos", "Activos"
    TrayTip A_IsSuspended ? "Atajos desactivados" : "Atajos activos", "FAST LOOK"
}

BuscarChrome(configurado) {
    for ruta in [configurado, A_ProgramFiles "\Google\Chrome\Application\chrome.exe", EnvGet("ProgramFiles(x86)") "\Google\Chrome\Application\chrome.exe", EnvGet("LOCALAPPDATA") "\Google\Chrome\Application\chrome.exe"]
        if (ruta != "" && FileExist(ruta))
            return ruta
    return ""
}
