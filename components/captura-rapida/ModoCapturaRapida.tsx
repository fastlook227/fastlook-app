'use client'

import { ClipboardList, Download, FileDown, RefreshCw, ScanLine, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PerfilUsuario, Producto, RolUsuario } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'
import { clasificarEscaneo, descargarCsvEnNavegador, detectarDuplicadoAntesDeCrear, pendientesACsv, type ResultadoClasificacion } from '@/utils/capturaRapida'
import useSesionCaptura from '@/hooks/useSesionCaptura'
import SelectorPDFProductos from '@/components/codigos-barras/SelectorPDFProductos'
import ContadorSesion from '@/components/captura-rapida/ContadorSesion'
import ResultadoInventario from '@/components/captura-rapida/ResultadoInventario'
import ResultadoCatalogo from '@/components/captura-rapida/ResultadoCatalogo'
import MultiplesCoincidencias from '@/components/captura-rapida/MultiplesCoincidencias'
import ProductoDesconocido from '@/components/captura-rapida/ProductoDesconocido'
import EnviarPendienteDialog from '@/components/captura-rapida/EnviarPendienteDialog'
import ConfirmarCrearDesdeCatalogo from '@/components/captura-rapida/ConfirmarCrearDesdeCatalogo'

interface Props {
  perfilUsuario: PerfilUsuario
  usuarioRol: RolUsuario
  productosActivos: readonly Producto[]
  productosPorCodigoBarras: ReadonlyMap<string, Producto>
  productosPorClave: ReadonlyMap<string, Producto>
  supabase: SupabaseClient
  esDesktopPOS: boolean
  // Delegados al page para reutilizar handlers existentes:
  onEditarProducto: (producto: Producto) => void
  onRegistrarManual: (codigoBarras: string) => void
  onCrearDesdeCatalogo: (candidato: ArticuloCatalogoVenta) => Promise<
    | { estado: 'completo'; producto: Producto }
    | { estado: 'parcial'; producto: Producto; mensaje: string }
    | null
  >
  onImprimirTermica?: (productos: Producto[]) => void
  onGenerarCodigoSugerido: () => Promise<string>
}

type ModoVista = 'idle' | 'resultado'

export default function ModoCapturaRapida({
  perfilUsuario,
  usuarioRol,
  productosActivos,
  productosPorCodigoBarras,
  productosPorClave,
  supabase,
  esDesktopPOS,
  onEditarProducto,
  onRegistrarManual,
  onCrearDesdeCatalogo,
  onImprimirTermica,
  onGenerarCodigoSugerido,
}: Props) {
  const sesion = useSesionCaptura()
  const [codigo, setCodigo] = useState('')
  const [resultado, setResultado] = useState<ResultadoClasificacion | null>(null)
  const [clasificando, setClasificando] = useState(false)
  const clasificandoRef = useRef(false)
  const busquedaVigenteRef = useRef(0)
  const [modo, setModo] = useState<ModoVista>('idle')
  const [mensaje, setMensaje] = useState<{ tipo: 'ok' | 'error' | 'aviso'; texto: string } | null>(null)
  const [dialogoPendienteAbierto, setDialogoPendienteAbierto] = useState(false)
  const [codigoParaPendiente, setCodigoParaPendiente] = useState('')
  const [candidatoParaCrear, setCandidatoParaCrear] = useState<ArticuloCatalogoVenta | null>(null)
  const [codigoFastLookSugerido, setCodigoFastLookSugerido] = useState('')
  const [duplicadoCrear, setDuplicadoCrear] = useState<Producto | null>(null)
  const [creandoDesdeCatalogo, setCreandoDesdeCatalogo] = useState(false)
  const [selectorPdfAbierto, setSelectorPdfAbierto] = useState(false)

  const inputRef = useRef<HTMLInputElement | null>(null)

  const productosEtiquetasSeleccionados = useMemo(
    () => {
      const ids = new Set(sesion.etiquetasIds)
      return productosActivos.filter((p) => ids.has(p.id))
    },
    [productosActivos, sesion.etiquetasIds],
  )

  const enfocarInput = useCallback(() => {
    if (typeof window === 'undefined') return
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }, [])

  // Autofocus al montar y cada vez que volvemos a la vista idle.
  useEffect(() => { enfocarInput() }, [enfocarInput, modo])

  const volverAIdle = useCallback(() => {
    busquedaVigenteRef.current += 1
    setResultado(null)
    setCodigo('')
    setMensaje(null)
    setModo('idle')
  }, [])

  const mostrarMensaje = useCallback((tipo: 'ok' | 'error' | 'aviso', texto: string) => {
    setMensaje({ tipo, texto })
    window.setTimeout(() => setMensaje((actual) => (actual && actual.texto === texto ? null : actual)), 4000)
  }, [])

  const handleClasificar = useCallback(async (codigoEscaneado: string) => {
    const codigoTrim = codigoEscaneado.trim()
    if (!codigoTrim) return
    if (clasificandoRef.current) return
    clasificandoRef.current = true
    const busquedaId = busquedaVigenteRef.current + 1
    busquedaVigenteRef.current = busquedaId
    setClasificando(true)
    setMensaje(null)
    try {
      const nuevoResultado = await clasificarEscaneo(codigoTrim, {
        productosActivos,
        productosPorCodigoBarras,
        productosPorClave,
        supabase,
      })
      if (busquedaVigenteRef.current !== busquedaId) return
      setResultado(nuevoResultado)
      setModo('resultado')
      if (nuevoResultado.tipo === 'inventario') {
        if (sesion.revisadosIds.includes(nuevoResultado.producto.id)) {
          mostrarMensaje('aviso', 'Este producto ya se había revisado en esta sesión.')
        }
      }
      if ('errorCatalogo' in nuevoResultado && nuevoResultado.errorCatalogo) {
        mostrarMensaje('aviso', `Catálogo proveedores no disponible: ${nuevoResultado.errorCatalogo}. El resultado puede estar incompleto.`)
      }
    } catch (causa) {
      if (busquedaVigenteRef.current !== busquedaId) return
      mostrarMensaje('error', causa instanceof Error ? causa.message : 'No fue posible clasificar el código escaneado.')
    } finally {
      clasificandoRef.current = false
      setClasificando(false)
    }
  }, [productosActivos, productosPorCodigoBarras, productosPorClave, supabase, sesion.revisadosIds, mostrarMensaje])

  const handleSubmit = useCallback((evento: React.FormEvent) => {
    evento.preventDefault()
    if (clasificandoRef.current) return
    if (modo === 'resultado' && resultado?.tipo === 'inventario') {
      // Enter con rama A visible → siguiente.
      sesion.marcarRevisado(resultado.producto.id)
      volverAIdle()
      return
    }
    void handleClasificar(codigo)
  }, [codigo, handleClasificar, modo, resultado, sesion, volverAIdle])

  const handleElegirInventario = useCallback((producto: Producto) => {
    setResultado({ tipo: 'inventario', codigo: resultado?.codigo ?? codigo, producto })
    setModo('resultado')
  }, [codigo, resultado])

  const abrirConfirmarCatalogo = useCallback(async (candidato: ArticuloCatalogoVenta) => {
    if (usuarioRol !== 'Admin') {
      mostrarMensaje('error', 'Sólo Admin puede crear productos. Envía el pendiente en su lugar.')
      return
    }
    const duplicado = detectarDuplicadoAntesDeCrear(productosActivos, candidato.codigo_barras)
    setDuplicadoCrear(duplicado)
    setCandidatoParaCrear(candidato)
    setCodigoFastLookSugerido('')
    if (!duplicado) {
      try {
        const sugerido = await onGenerarCodigoSugerido()
        setCodigoFastLookSugerido(sugerido)
      } catch {
        // No es crítico: el servidor asigna el final.
      }
    }
  }, [mostrarMensaje, onGenerarCodigoSugerido, productosActivos, usuarioRol])

  const handleConfirmarCrear = useCallback(async () => {
    if (!candidatoParaCrear) return
    if (duplicadoCrear) return
    if (creandoDesdeCatalogo) return
    setCreandoDesdeCatalogo(true)
    try {
      const resultadoCreacion = await onCrearDesdeCatalogo(candidatoParaCrear)
      if (resultadoCreacion?.estado === 'completo') {
        sesion.marcarNuevo(resultadoCreacion.producto.id)
        mostrarMensaje('ok', `Producto creado: ${resultadoCreacion.producto.nombre} (${resultadoCreacion.producto.codigo})`)
        setCandidatoParaCrear(null)
        volverAIdle()
      } else if (resultadoCreacion?.estado === 'parcial') {
        sesion.marcarNuevo(resultadoCreacion.producto.id)
        setCandidatoParaCrear(null)
        setDuplicadoCrear(null)
        setResultado({ tipo: 'inventario', codigo: resultadoCreacion.producto.codigo, producto: resultadoCreacion.producto })
        setModo('resultado')
        mostrarMensaje('error', resultadoCreacion.mensaje)
      } else {
        mostrarMensaje('error', 'No fue posible crear el producto. Intenta de nuevo o revisa en Inventario.')
      }
    } catch (causa) {
      mostrarMensaje('error', causa instanceof Error ? causa.message : 'Error al crear el producto.')
    } finally {
      setCreandoDesdeCatalogo(false)
    }
  }, [candidatoParaCrear, creandoDesdeCatalogo, duplicadoCrear, mostrarMensaje, onCrearDesdeCatalogo, sesion, volverAIdle])

  const handleAbrirPendiente = useCallback(() => {
    setCodigoParaPendiente(resultado?.codigo ?? codigo)
    setDialogoPendienteAbierto(true)
  }, [codigo, resultado])

  const handleConfirmarPendiente = useCallback((observaciones: string) => {
    const guardado = sesion.agregarPendiente(codigoParaPendiente, observaciones)
    setDialogoPendienteAbierto(false)
    if (guardado) {
      mostrarMensaje('ok', `Pendiente guardado localmente para «${guardado.codigoEscaneado}».`)
    } else {
      mostrarMensaje('aviso', 'Ese código ya estaba en la lista de pendientes.')
    }
    volverAIdle()
  }, [codigoParaPendiente, mostrarMensaje, sesion, volverAIdle])

  const handleAlternarEtiqueta = useCallback(() => {
    if (resultado?.tipo !== 'inventario') return
    sesion.alternarEtiqueta(resultado.producto.id)
  }, [resultado, sesion])

  const handleEditarInventario = useCallback(() => {
    if (resultado?.tipo !== 'inventario') return
    if (usuarioRol !== 'Admin') return
    onEditarProducto(resultado.producto)
  }, [onEditarProducto, resultado, usuarioRol])

  const handleRegistrarManualDesdeDesconocido = useCallback(() => {
    if (usuarioRol !== 'Admin') return
    if (!resultado) return
    onRegistrarManual(resultado.codigo)
  }, [onRegistrarManual, resultado, usuarioRol])

  const exportarPendientesCsv = useCallback(() => {
    if (sesion.pendientes.length === 0) {
      mostrarMensaje('aviso', 'No hay pendientes para exportar.')
      return
    }
    const csv = pendientesACsv(sesion.pendientes)
    const marca = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    descargarCsvEnNavegador(csv, `fastlook-captura-pendientes-${marca}.csv`)
    mostrarMensaje('ok', `${sesion.pendientes.length} pendiente(s) exportado(s). Los registros NO se borran automáticamente.`)
  }, [mostrarMensaje, sesion.pendientes])

  // Atajos de teclado globales dentro del modo.
  useEffect(() => {
    const handler = (evento: KeyboardEvent) => {
      if (dialogoPendienteAbierto || candidatoParaCrear) return
      if (evento.ctrlKey && (evento.key === 'e' || evento.key === 'E')) {
        if (resultado?.tipo === 'inventario' && usuarioRol === 'Admin') {
          evento.preventDefault()
          handleEditarInventario()
        }
      } else if (evento.ctrlKey && (evento.key === 'l' || evento.key === 'L')) {
        if (resultado?.tipo === 'inventario') {
          evento.preventDefault()
          handleAlternarEtiqueta()
        }
      } else if (evento.ctrlKey && (evento.key === 'p' || evento.key === 'P')) {
        evento.preventDefault()
        handleAbrirPendiente()
      } else if (evento.key === 'Escape') {
        if (modo === 'resultado') {
          evento.preventDefault()
          volverAIdle()
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [candidatoParaCrear, dialogoPendienteAbierto, handleAbrirPendiente, handleAlternarEtiqueta, handleEditarInventario, modo, resultado, usuarioRol, volverAIdle])

  const enEtiquetasActual = resultado?.tipo === 'inventario' ? sesion.etiquetasIds.includes(resultado.producto.id) : false
  const yaRevisadoActual = resultado?.tipo === 'inventario' ? sesion.revisadosIds.includes(resultado.producto.id) : false

  return (
    <div className="fl-captura">
      <header className="fl-captura-cabecera">
        <div>
          <span className="fl-captura-eyebrow"><ScanLine size={14} aria-hidden="true" />Captura rápida</span>
          <h1>Escanea y registra sin perder el ritmo</h1>
          <p>Sesión de {perfilUsuario.nombre} · rol <strong>{usuarioRol}</strong></p>
        </div>
      </header>

      <ContadorSesion
        inicioEnMs={sesion.inicioEnMs}
        revisados={sesion.revisadosIds.length}
        nuevos={sesion.nuevosIds.length}
        pendientes={sesion.pendientes.length}
      />

      <form className="fl-captura-form" onSubmit={handleSubmit} role="search">
        <label className="fl-captura-input">
          <span className="sr-only">Código escaneado</span>
          <input
            ref={inputRef}
            type="search"
            value={codigo}
            onChange={(evento) => setCodigo(evento.target.value)}
            placeholder="Escanea o escribe el código y pulsa Enter"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            aria-label="Código escaneado"
            disabled={clasificando}
          />
          <button type="submit" disabled={clasificando || !codigo.trim()} className="is-primary">
            {clasificando ? <RefreshCw size={18} className="fl-inventario-refresh-spinning" aria-hidden="true" /> : <ScanLine size={18} aria-hidden="true" />}
            {clasificando ? 'Buscando…' : 'Clasificar'}
          </button>
          <button type="button" onClick={volverAIdle} aria-label="Limpiar"><X size={18} aria-hidden="true" /></button>
        </label>
        <p className="fl-captura-help">Atajos: <kbd>Enter</kbd> clasifica o pasa al siguiente · <kbd>Ctrl</kbd>+<kbd>E</kbd> editar · <kbd>Ctrl</kbd>+<kbd>L</kbd> etiqueta · <kbd>Ctrl</kbd>+<kbd>P</kbd> pendiente · <kbd>Esc</kbd> limpia.</p>
      </form>

      {mensaje && <div className={`fl-captura-mensaje is-${mensaje.tipo}`} role="status">{mensaje.texto}</div>}

      {modo === 'resultado' && resultado && (
        <div className="fl-captura-resultado">
          {resultado.tipo === 'inventario' && (
            <ResultadoInventario
              producto={resultado.producto}
              rol={usuarioRol}
              yaRevisado={yaRevisadoActual}
              enEtiquetas={enEtiquetasActual}
              onSiguiente={() => { sesion.marcarRevisado(resultado.producto.id); volverAIdle() }}
              onEditar={usuarioRol === 'Admin' ? handleEditarInventario : undefined}
              onAlternarEtiqueta={handleAlternarEtiqueta}
              onEnviarPendiente={handleAbrirPendiente}
            />
          )}
          {resultado.tipo === 'catalogo' && (
            <ResultadoCatalogo
              candidato={resultado.candidato}
              rol={usuarioRol}
              onCrearProducto={() => abrirConfirmarCatalogo(resultado.candidato)}
              onEnviarPendiente={handleAbrirPendiente}
            />
          )}
          {resultado.tipo === 'multiples' && (
            <MultiplesCoincidencias
              codigo={resultado.codigo}
              inventario={resultado.inventario}
              catalogo={resultado.catalogo}
              errorCatalogo={resultado.errorCatalogo}
              onElegirInventario={handleElegirInventario}
              onElegirCatalogo={(c) => abrirConfirmarCatalogo(c)}
            />
          )}
          {resultado.tipo === 'desconocido' && (
            <ProductoDesconocido
              codigo={resultado.codigo}
              rol={usuarioRol}
              errorCatalogo={resultado.errorCatalogo}
              onRegistrarManual={handleRegistrarManualDesdeDesconocido}
              onEnviarPendiente={handleAbrirPendiente}
            />
          )}
        </div>
      )}

      <section className="fl-captura-pendientes" aria-labelledby="fl-captura-pendientes-titulo">
        <header>
          <h2 id="fl-captura-pendientes-titulo"><ClipboardList size={16} aria-hidden="true" />Pendientes de investigación ({sesion.pendientes.length})</h2>
          <div>
            <button type="button" onClick={exportarPendientesCsv}><Download size={16} aria-hidden="true" />Exportar CSV</button>
          </div>
        </header>
        <p className="fl-captura-hint">Guardados sólo en este navegador. No se sincronizan entre dispositivos. Exporta antes de cerrar la sesión.</p>
        {sesion.pendientes.length === 0 ? (
          <p className="fl-captura-vacio">Sin pendientes. Usa «Enviar a pendientes» cuando un producto no esté en inventario ni en catálogo.</p>
        ) : (
          <ul className="fl-captura-pendientes-lista">
            {sesion.pendientes.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.codigoEscaneado}</strong>
                  {p.observaciones && <small>{p.observaciones}</small>}
                  <small>{new Date(p.createdAt).toLocaleString()}</small>
                </div>
                <button type="button" aria-label={`Quitar pendiente ${p.codigoEscaneado}`} onClick={() => sesion.quitarPendiente(p.id)}>
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="fl-captura-etiquetas" aria-labelledby="fl-captura-etiquetas-titulo">
        <header>
          <h2 id="fl-captura-etiquetas-titulo">Etiquetas seleccionadas ({productosEtiquetasSeleccionados.length})</h2>
          <div>
            <button type="button" onClick={() => setSelectorPdfAbierto(true)} disabled={productosEtiquetasSeleccionados.length === 0}>
              <FileDown size={16} aria-hidden="true" />Abrir generador PDF / térmica
            </button>
            {productosEtiquetasSeleccionados.length > 0 && (
              <button type="button" onClick={sesion.limpiarEtiquetas}>Limpiar selección</button>
            )}
          </div>
        </header>
        {productosEtiquetasSeleccionados.length === 0 ? (
          <p className="fl-captura-vacio">Usa «Añadir a etiquetas» (Ctrl + L) sobre un producto encontrado para apilarlo aquí.</p>
        ) : (
          <ul className="fl-captura-etiquetas-lista">
            {productosEtiquetasSeleccionados.map((p) => (
              <li key={p.id}>
                <strong>{p.nombre}</strong><small>FL {p.codigo}</small>
              </li>
            ))}
          </ul>
        )}
      </section>

      <EnviarPendienteDialog
        codigo={codigoParaPendiente}
        abierto={dialogoPendienteAbierto}
        onConfirmar={handleConfirmarPendiente}
        onCancelar={() => setDialogoPendienteAbierto(false)}
      />

      {candidatoParaCrear && (
        <ConfirmarCrearDesdeCatalogo
          candidato={candidatoParaCrear}
          codigoFastLookSugerido={codigoFastLookSugerido}
          duplicado={duplicadoCrear}
          creando={creandoDesdeCatalogo}
          onConfirmar={handleConfirmarCrear}
          onCancelar={() => { setCandidatoParaCrear(null); setDuplicadoCrear(null) }}
          onVerDuplicado={(producto) => {
            setCandidatoParaCrear(null)
            setDuplicadoCrear(null)
            setResultado({ tipo: 'inventario', codigo: resultado?.codigo ?? codigo, producto })
            setModo('resultado')
          }}
        />
      )}

      {selectorPdfAbierto && productosEtiquetasSeleccionados.length > 0 && (
        <SelectorPDFProductos
          productos={productosEtiquetasSeleccionados}
          onCerrar={() => setSelectorPdfAbierto(false)}
          onAsignarFaltantes={() => {
            setSelectorPdfAbierto(false)
            mostrarMensaje('aviso', 'Para asignar códigos de barras pendientes usa la sección «Inventario → Códigos de barras».')
          }}
          onImprimirTermica={esDesktopPOS && onImprimirTermica ? onImprimirTermica : undefined}
        />
      )}
    </div>
  )
}
