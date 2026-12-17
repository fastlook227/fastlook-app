'use client'

import { ClipboardList, Download, FileDown, RefreshCw, ScanLine, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PerfilUsuario, Producto, RolUsuario } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'
import type { BorradorRevisionCaptura, PendienteCapturaV2 } from '@/types/capturaRapida'
import { clasificarEscaneo, crearBorradorRevision, descargarCsvEnNavegador, pendientesACsv, type ResultadoClasificacion } from '@/utils/capturaRapida'
import { guardarProductoExistente, guardarProductoNuevo } from '@/utils/guardadoCapturaRapida'
import useSesionCaptura from '@/hooks/useSesionCaptura'
import SelectorPDFProductos from '@/components/codigos-barras/SelectorPDFProductos'
import ContadorSesion from './ContadorSesion'
import MultiplesCoincidencias from './MultiplesCoincidencias'
import PanelRevisionProducto from './PanelRevisionProducto'

interface Props {
  perfilUsuario: PerfilUsuario
  usuarioRol: RolUsuario
  productosActivos: readonly Producto[]
  productosPorCodigoBarras: ReadonlyMap<string, Producto>
  productosPorClave: ReadonlyMap<string, Producto>
  supabase: SupabaseClient
  esDesktopPOS: boolean
  onProductoGuardado: (producto: Producto) => void
  onImprimirTermica?: (productos: Producto[]) => void
  onGenerarCodigoSugerido: () => Promise<string>
}

const ocultarCosto = (borrador: BorradorRevisionCaptura, rol: RolUsuario) => {
  if (rol === 'Vendedor') { borrador.original.costo = null; borrador.propuesta.costo = null }
  return borrador
}

const catalogoDesdePendiente = (pendiente: PendienteCapturaV2): ArticuloCatalogoVenta | null => pendiente.catalogoProductoId ? {
  id: pendiente.catalogoProductoId, proveedor_clave: 'REMO', proveedor_nombre: pendiente.propuesta.proveedor,
  codigo_original: pendiente.propuesta.referencia, codigo_barras: pendiente.propuesta.codigoBarras || null,
  nombre: pendiente.propuesta.nombre, descripcion: '', categoria: pendiente.propuesta.tipo, marca: '',
  compatibilidades: pendiente.propuesta.compatibilidades, imagen_url: pendiente.propuesta.imagenUrl || null,
  imagen_thumbnail_url: pendiente.propuesta.imagenThumbnailUrl || null, ambiguo: false,
  inventario_producto_id: pendiente.productoId, inventario_precio: null, precio_venta: pendiente.propuesta.precio, coincidencia: 'EXACTA',
} : null

export default function ModoCapturaRapida({ perfilUsuario, usuarioRol, productosActivos, productosPorCodigoBarras, productosPorClave, supabase, esDesktopPOS, onProductoGuardado, onImprimirTermica, onGenerarCodigoSugerido }: Props) {
  const sesion = useSesionCaptura()
  const [codigo, setCodigo] = useState('')
  const [resultado, setResultado] = useState<ResultadoClasificacion | null>(null)
  const [borrador, setBorrador] = useState<BorradorRevisionCaptura | null>(null)
  const [clasificando, setClasificando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const [mensaje, setMensaje] = useState('')
  const [selectorPdfAbierto, setSelectorPdfAbierto] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const clasificandoRef = useRef(false)
  const guardandoRef = useRef(false)
  const busquedaVigenteRef = useRef(0)

  const productosEtiquetas = useMemo(() => productosActivos.filter((producto) => sesion.etiquetasIds.includes(producto.id)), [productosActivos, sesion.etiquetasIds])
  const enfocar = useCallback(() => window.requestAnimationFrame(() => inputRef.current?.focus()), [])
  const limpiar = useCallback(() => {
    busquedaVigenteRef.current += 1; setResultado(null); setBorrador(null); setCodigo(''); setError(''); setMensaje(''); enfocar()
  }, [enfocar])

  const abrirRevision = useCallback((codigoEscaneado: string, producto?: Producto | null, catalogo?: ArticuloCatalogoVenta | null) => {
    setBorrador(ocultarCosto(crearBorradorRevision({ codigo: codigoEscaneado, producto, catalogo }), usuarioRol))
    setResultado(null); setError('')
  }, [usuarioRol])

  const buscar = useCallback(async (valor: string) => {
    const entrada = valor.trim()
    if (!entrada || clasificandoRef.current || guardandoRef.current) return
    if (borrador) { setError('Termina esta revisión o envíala a pendientes antes de escanear otro producto.'); return }
    clasificandoRef.current = true; setClasificando(true); setError(''); setMensaje('')
    const id = ++busquedaVigenteRef.current
    try {
      const encontrado = await clasificarEscaneo(entrada, { productosActivos, productosPorCodigoBarras, productosPorClave, supabase })
      if (id !== busquedaVigenteRef.current) return
      if (encontrado.tipo === 'inventario') abrirRevision(encontrado.codigo, encontrado.producto, encontrado.catalogo[0] || null)
      else if (encontrado.tipo === 'catalogo') abrirRevision(encontrado.codigo, null, encontrado.candidato)
      else if (encontrado.tipo === 'desconocido') {
        abrirRevision(encontrado.codigo)
        if (encontrado.errorCatalogo) setMensaje(`Catálogo no disponible: ${encontrado.errorCatalogo}. Puedes capturar manualmente.`)
      } else setResultado(encontrado)
    } catch (causa) { if (id === busquedaVigenteRef.current) setError(causa instanceof Error ? causa.message : 'No fue posible buscar el producto.') }
    finally { if (id === busquedaVigenteRef.current) setClasificando(false); clasificandoRef.current = false }
  }, [abrirRevision, borrador, productosActivos, productosPorClave, productosPorCodigoBarras, supabase])

  const guardarComoPendiente = useCallback(() => {
    if (!borrador) return
    const pendiente = sesion.guardarPendiente(borrador, borrador.operacion.productoCreadoId ? 'PARCIAL' : 'PENDIENTE', error ? [error] : [])
    limpiar()
    setMensaje(`Pendiente ${pendiente.estado.toLowerCase()} guardado sólo en este navegador.`)
  }, [borrador, error, limpiar, sesion])

  const confirmar = useCallback(async () => {
    if (!borrador || guardandoRef.current || usuarioRol !== 'Admin') return
    const requiereVinculo = Boolean(borrador.catalogo && !borrador.catalogo.inventario_producto_id)
    const sinCambios = borrador.origen === 'INVENTARIO' && !requiereVinculo && JSON.stringify(borrador.original) === JSON.stringify(borrador.propuesta)
    if (sinCambios && borrador.producto) {
      sesion.marcarRevisado(borrador.producto.id)
      if (borrador.pendienteId) sesion.resolverPendiente(borrador.pendienteId)
      limpiar(); return
    }
    guardandoRef.current = true; setGuardando(true); setError('')
    // Antes de cualquier escritura queda una operación recuperable con sus UUID estables.
    const registro = sesion.guardarPendiente(borrador, 'PENDIENTE')
    const operacion = structuredClone(borrador)
    operacion.pendienteId = registro.id
    try {
      const resultadoGuardado = operacion.origen === 'INVENTARIO'
        ? await guardarProductoExistente({ supabase, borrador: operacion })
        : await guardarProductoNuevo({ supabase, borrador: operacion, generarCodigo: onGenerarCodigoSugerido })
      onProductoGuardado(resultadoGuardado.producto)
      if (operacion.origen === 'INVENTARIO') sesion.marcarRevisado(resultadoGuardado.producto.id)
      else sesion.marcarNuevo(resultadoGuardado.producto.id)
      let mensajeFinal: string
      if (resultadoGuardado.correccionesCatalogoPendientes) {
        sesion.guardarPendiente(resultadoGuardado.borrador, 'PENDIENTE', ['Referencia o compatibilidades requieren una operación administrativa de catálogo que aún no existe.'])
        mensajeFinal = 'Producto guardado. La corrección de referencia/compatibilidad permanece pendiente.'
      } else {
        sesion.guardarPendiente(resultadoGuardado.borrador, 'RESUELTO')
        mensajeFinal = `Guardado confirmado: ${resultadoGuardado.producto.nombre}.`
      }
      limpiar()
      setMensaje(mensajeFinal)
    } catch (causa) {
      const texto = causa instanceof Error ? causa.message : 'No fue posible completar el guardado.'
      setError(texto)
      sesion.guardarPendiente(operacion, operacion.operacion.productoCreadoId || operacion.operacion.pasosCompletados.length ? 'PARCIAL' : 'PENDIENTE', [texto])
      setBorrador(operacion)
    } finally { guardandoRef.current = false; setGuardando(false); enfocar() }
  }, [borrador, enfocar, limpiar, onGenerarCodigoSugerido, onProductoGuardado, sesion, supabase, usuarioRol])

  const reabrir = useCallback((pendiente: PendienteCapturaV2) => {
    const esAltaParcial = Boolean(pendiente.operacion.productoCreadoId) && pendiente.origen !== 'INVENTARIO'
    const producto = !esAltaParcial && pendiente.productoId ? productosActivos.find((item) => item.id === pendiente.productoId) || null : null
    const reabierto: BorradorRevisionCaptura = {
      codigoEscaneado: pendiente.codigoEscaneado, origen: esAltaParcial ? pendiente.origen : producto ? 'INVENTARIO' : pendiente.origen, producto,
      catalogo: catalogoDesdePendiente(pendiente), original: structuredClone(pendiente.original), propuesta: structuredClone(pendiente.propuesta),
      motivos: [...pendiente.motivos], observaciones: pendiente.observaciones, pendienteId: pendiente.id, operacion: structuredClone(pendiente.operacion),
    }
    sesion.reabrirPendiente(pendiente.id); setBorrador(ocultarCosto(reabierto, usuarioRol)); setResultado(null); setError('')
  }, [productosActivos, sesion, usuarioRol])

  useEffect(() => { enfocar() }, [enfocar])
  useEffect(() => {
    const tecla = (evento: KeyboardEvent) => {
      if (evento.key === 'Escape' && !guardando) { evento.preventDefault(); limpiar() }
      if (evento.ctrlKey && evento.key.toLowerCase() === 'p' && borrador) { evento.preventDefault(); guardarComoPendiente() }
      if (evento.ctrlKey && evento.key.toLowerCase() === 's' && borrador && usuarioRol === 'Admin') { evento.preventDefault(); void confirmar() }
    }
    window.addEventListener('keydown', tecla); return () => window.removeEventListener('keydown', tecla)
  }, [borrador, confirmar, guardando, guardarComoPendiente, limpiar, usuarioRol])

  return <div className="fl-captura">
    <header className="fl-captura-cabecera"><div><span className="fl-captura-eyebrow"><ScanLine size={14} />Captura rápida 2.0</span><h1>Revisa, corrige y guarda sin salir</h1><p>Sesión de {perfilUsuario.nombre} · <strong>{usuarioRol}</strong></p></div></header>
    <ContadorSesion inicioEnMs={sesion.inicioEnMs} revisados={sesion.revisadosIds.length} nuevos={sesion.nuevosIds.length} pendientes={sesion.pendientes.filter((item) => item.estado !== 'RESUELTO').length} />
    <form className="fl-captura-form" onSubmit={(e) => { e.preventDefault(); void buscar(codigo) }} role="search">
      <label className="fl-captura-input"><span className="sr-only">Código o referencia</span><input ref={inputRef} type="search" value={codigo} onChange={(e) => setCodigo(e.target.value)} placeholder="Escanea o escribe código, referencia o código FL" autoComplete="off" spellCheck={false} disabled={clasificando || guardando} /><button type="submit" className="is-primary" disabled={clasificando || guardando || !codigo.trim()}>{clasificando ? <RefreshCw size={18} className="fl-inventario-refresh-spinning" /> : <ScanLine size={18} />}{clasificando ? 'Buscando…' : 'Buscar'}</button><button type="button" onClick={limpiar} aria-label="Limpiar"><X size={18} /></button></label>
      <p className="fl-captura-help"><kbd>Enter</kbd> buscar · <kbd>Ctrl</kbd>+<kbd>S</kbd> guardar · <kbd>Ctrl</kbd>+<kbd>P</kbd> pendiente · <kbd>Esc</kbd> limpiar.</p>
    </form>
    {mensaje && <div className="fl-captura-mensaje is-aviso" role="status">{mensaje}</div>}
    {error && !borrador && <div className="fl-captura-mensaje is-error" role="alert">{error}</div>}

    {resultado?.tipo === 'multiples' && <MultiplesCoincidencias codigo={resultado.codigo} inventario={resultado.inventario} catalogo={resultado.catalogo} errorCatalogo={resultado.errorCatalogo} onElegirInventario={(producto) => abrirRevision(resultado.codigo, producto)} onElegirCatalogo={(catalogo) => catalogo.inventario_producto_id ? setError('Este catálogo ya tiene vínculo de inventario. Actualiza la lista antes de continuar.') : abrirRevision(resultado.codigo, null, catalogo)} />}
    {borrador && <><PanelRevisionProducto key={borrador.operacion.solicitudCreacionId} borrador={borrador} rol={usuarioRol} guardando={guardando} error={error} onChange={(siguiente) => { setBorrador(siguiente); setError('') }} onConfirmar={() => void confirmar()} onPendiente={guardarComoPendiente} onCancelar={limpiar} />
      {borrador.producto && <button type="button" className={sesion.etiquetasIds.includes(borrador.producto.id) ? 'is-active' : undefined} onClick={() => sesion.alternarEtiqueta(borrador.producto!.id)}>{sesion.etiquetasIds.includes(borrador.producto.id) ? 'Quitar de etiquetas' : 'Añadir a etiquetas'}</button>}
    </>}

    <section className="fl-captura-pendientes" aria-labelledby="pendientes-captura"><header><h2 id="pendientes-captura"><ClipboardList size={16} />Revisiones locales ({sesion.pendientes.length})</h2><button type="button" onClick={() => descargarCsvEnNavegador(pendientesACsv(sesion.pendientes), `fastlook-captura-pendientes-${new Date().toISOString().slice(0, 10)}.csv`)} disabled={!sesion.pendientes.length}><Download size={16} />Exportar CSV</button></header>
      <p className="fl-captura-hint">Sólo en este navegador; no están sincronizadas. Los resueltos se conservan hasta que los elimines explícitamente.</p>
      <ul className="fl-captura-pendientes-lista">{sesion.pendientes.map((pendiente) => <li key={pendiente.id}><div><strong>{pendiente.propuesta.nombre || pendiente.codigoEscaneado}</strong><small>{pendiente.estado} · {pendiente.motivos.join(', ') || 'Sin motivo'}</small>{pendiente.errores.map((item, indice) => <small className="is-error" key={`${pendiente.id}-${indice}`}>{item}</small>)}</div><div><button type="button" onClick={() => reabrir(pendiente)}>Reabrir</button><button type="button" aria-label={`Eliminar ${pendiente.codigoEscaneado}`} onClick={() => sesion.quitarPendiente(pendiente.id)}><Trash2 size={16} /></button></div></li>)}</ul>
    </section>

    <section className="fl-captura-etiquetas"><header><h2>Etiquetas seleccionadas ({productosEtiquetas.length})</h2><button type="button" onClick={() => setSelectorPdfAbierto(true)} disabled={!productosEtiquetas.length}><FileDown size={16} />PDF / térmica</button></header></section>
    {selectorPdfAbierto && <SelectorPDFProductos productos={productosEtiquetas} onCerrar={() => setSelectorPdfAbierto(false)} onAsignarFaltantes={() => setSelectorPdfAbierto(false)} onImprimirTermica={esDesktopPOS ? onImprimirTermica : undefined} />}
  </div>
}
