'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { AlertTriangle, Banknote, Barcode, CheckCircle, ChevronDown, ChevronUp, CreditCard, Edit3, Hash, Landmark, Minus, MoreVertical, PackagePlus, Plus, Printer, RefreshCw, ScanLine, ShoppingCart, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import type {
  Cliente,
  CorteCaja,
  FormCliente,
  FormProducto,
  FormProveedor,
  MovimientoCliente,
  MovimientoInventario,
  PerfilUsuario,
  Producto,
  Proveedor,
  RolUsuario,
  Tab,
  Venta,
} from '@/types'
import type { Devolucion, DevolucionDetalle } from '@/types/devoluciones'
import type { ProductoCatalogoProveedor } from '@/types/catalogoProveedores'
import { detallesExternosDevolucion, detallesPersonalizadosDevolucion, lineasExternasDevolucion, lineasPersonalizadasDevolucion } from '@/utils/devoluciones'
import { COLUMNAS_DEVOLUCION_EXTERNA, COLUMNAS_VENTA_EXTERNA, esTablaNoDisponible } from '@/utils/catalogoProveedores'
import { obtenerFechaActualFastLook, obtenerFechaLocal } from '@/utils/fechas'
import { filtrarProductosPorBusqueda } from '@/utils/busqueda'
import { aplicarFiltrosProductos, crearFiltrosProductosVacios, esProductoStockBajo } from '@/utils/filtrosProductos'
import { intentarBloquearCobro, liberarBloqueoCobro } from '@/utils/ventaRapida'
import { agregarLineaAVenta, agregarPersonalizadoAVenta, agregarProductoAVenta, agregarVentaPendiente, motivoProductoNoVendible, actualizarVenta, cambiarCantidadEnVenta, cerrarVentaPendiente, crearEstadoVentasInicial, eliminarProductoDeVenta, obtenerVentaActiva, reconciliarVentasPendientes, restaurarVentasPendientes, type EstadoVentasPendientes } from '@/utils/ventasPendientes'
import { cambiarMotivoPrecioLinea, cambiarPrecioLinea, claveLinea, construirPayloadVenta, crearLineaCatalogo, esLineaCatalogo, esLineaInventario, esLineaPersonalizada, lineasSinMotivoPrecio, MOTIVOS_PRECIO, obtenerNombreLinea, obtenerPrecioLinea, precioModificadoLinea, resumirCarritoMixto, seleccionarRpcVenta, type NuevaLineaPersonalizada } from '@/utils/carritoMixto'
import { puedeAccederCorteCaja } from '@/lib/permisos/corteCaja'
import { generarTextoTicket } from '@/utils/ticket'
import { generarPdfTicketHistorico } from '@/utils/pdfTicket'
import { crearVariantesImagenProducto } from '@/utils/imagenes'
import PantallaCarga from '@/components/PantallaCarga'
import PantallaAcceso from '@/components/PantallaAcceso'
import Navegacion from '@/components/Navegacion'
import ListaPrecios from '@/components/ListaPrecios'
import StockBajo from '@/components/StockBajo'
import AsistenteInventario from '@/components/AsistenteInventario'
import Movimientos from '@/components/Movimientos'
import Dashboard from '@/components/Dashboard'
import Proveedores from '@/components/Proveedores'
import ListaCompras, {
  type ProductoCompra,
} from '@/components/ListaCompras'
import Clientes from '@/components/Clientes'
import GestionUsuarios from '@/components/GestionUsuarios'
import Interphone from '@/components/Interphone'
import Faltantes from '@/components/Faltantes'
import LoadingOverlay from '@/components/LoadingOverlay'
import SelectorImagen from '@/components/SelectorImagen'
import CorteCajaDashboard from '@/components/corte/CorteCajaDashboard'
import CatalogoCascos from '@/components/cascos/CatalogoCascos'
import Devoluciones from '@/components/devoluciones/Devoluciones'
import CambiarStockDialog from '@/components/CambiarStockDialog'
import CodigoBarrasDialog from '@/components/codigos-barras/CodigoBarrasDialog'
import HerramientasCodigosBarras from '@/components/codigos-barras/HerramientasCodigosBarras'
import EliminarProductoDialog from '@/components/EliminarProductoDialog'
import FiltrosProductos from '@/components/FiltrosProductos'
import VentaRapida from '@/components/VentaRapida'
import VentasPendientesTabs from '@/components/VentasPendientesTabs'
import CalculadorasPersonalizadas from '@/components/CalculadorasPersonalizadas'
import CarritoFlotanteGlobal from '@/components/CarritoFlotanteGlobal'
import usePOSDesktop from '@/hooks/usePOSDesktop'
import { CobroEfectivoDesktop, ConfirmarImpresionDesktop } from '@/components/pos/POSDesktop'
import ConfiguracionPOS from '@/components/pos/ConfiguracionPOS'
import VentaVozGlobal from '@/components/VentaVozGlobal'
import { etiquetarVentasVoz } from '@/utils/ventaVoz'
import { crearTicketPOS, requiereCapturaEfectivo, rpcPOS, type TicketPOS } from '@/utils/pos'
import { accionDeTecla, accionDeUrl, atajoPermitido, destinoCobro, type AccionAtajo } from '@/utils/atajosGlobales'
import CheckIn from '@/components/checkin/CheckInNomina'
import PreparacionCajasTianguis from '@/components/tianguis/PreparacionCajasTianguis'
import LocalizacionFastLook from '@/components/ubicaciones/LocalizacionFastLook'
import AccionesUbicacionProducto, { EVENTO_UBICAR_PRODUCTO, type SolicitudUbicarProducto } from '@/components/ubicaciones/AccionesUbicacionProducto'
import { ubicacionDeUrl } from '@/utils/ubicaciones'
import EntregasProximas from '@/components/entregas/EntregasProximas'
import ScannerCodigoBarras, { type FeedbackScanner } from '@/components/codigos-barras/ScannerCodigoBarras'
import { crearMapaClaves, crearMapaCodigosBarras, normalizarCodigoBarras } from '@/utils/codigoBarras'
import DialogoEtiquetasTermicas from '@/components/codigos-barras/DialogoEtiquetasTermicas'
import {
  comprobarCodigoProducto,
  generarCodigoProductoDisponible,
  normalizarCodigoProducto,
} from '@/utils/codigosProducto'
import {
  claveSemanticaTipoProducto,
  filtrarTiposProducto,
  normalizarTipoProducto,
  obtenerTiposProducto,
} from '@/utils/tiposProducto'
import { obtenerProductosActivos } from '@/utils/productos'
import { requiereConfirmacion } from '@/utils/entregas'
import type { PanelEntregas } from '@/types/entregas'
import ImagenProducto from '@/components/ImagenProducto'
import CargarMasProductos from '@/components/CargarMasProductos'
import useListaProgresiva from '@/hooks/useListaProgresiva'
import TarjetaProducto from '@/components/TarjetaProducto'
import TarjetaProductoPersonalizado from '@/components/TarjetaProductoPersonalizado'
import useNavegacionPOS from '@/hooks/useNavegacionPOS'
import { construirMovimientosCompletos } from '@/utils/movimientos'
import { construirPayloadProductoAdmin } from '@/utils/productosAdmin'
import CatalogoProveedores from '@/components/catalogo-proveedores/CatalogoProveedores'
import ResultadosProveedoresVenta from '@/components/catalogo-proveedores/ResultadosProveedoresVenta'
import BotonEscanerFoto from '@/components/escaner/BotonEscanerFoto'
import BandejaCarritosCaja from '@/components/caja/BandejaCarritosCaja'
import PropuestasPrecio from '@/components/PropuestasPrecio'
import { enviarCarritoCaja, firmaCarritoCaja, reconstruirCarritoCaja, serializarCarritoCaja, tomarCarritoCaja, type CarritoCajaPendiente, type InfoCatalogoActual } from '@/utils/carritosCaja'
import { buscarCatalogoVenta } from '@/utils/catalogoVenta'
import SugerenciasPrecio from '@/components/SugerenciasPrecio'
import ModoCapturaRapida from '@/components/captura-rapida/ModoCapturaRapida'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'
import type { CarritoLinea, MotivoPrecio } from '@/types'

// Interruptor de despliegue/rollback: desactivado, el carrito envía sólo el formato antiguo y la lectura de tickets externos sigue disponible.
const VENTA_FLEXIBLE = process.env.NEXT_PUBLIC_VENTA_FLEXIBLE === '1'

export default function Home() {
  const [tab, setTab] = useState<Tab>('venta')
  const [productos, setProductos] = useState<Producto[]>([])
  // La preferencia sólo se envía cuando la migración fastlook_preferencia_imagen_principal.sql ya expuso la columna.
  const columnaFuenteImagen = useMemo(() => productos.some((producto) => 'usar_imagen_principal' in producto), [productos])
  const [errorProductos, setErrorProductos] = useState('')
  const [ventas, setVentas] = useState<Venta[]>([])
  const [devoluciones, setDevoluciones] = useState<Devolucion[]>([])
  const [devolucionesDetalle, setDevolucionesDetalle] = useState<DevolucionDetalle[]>([])
  const [personalizadasDevolucion, setPersonalizadasDevolucion] = useState<Venta[]>([])
  const [externasDevolucion, setExternasDevolucion] = useState<Venta[]>([])
  const [ticketsCancelados, setTicketsCancelados] = useState<ReadonlySet<string>>(new Set())
  const [busqueda, setBusqueda] = useState('')
  const [busquedaVenta, setBusquedaVenta] = useState('')
  const [busquedaInventario, setBusquedaInventario] = useState('')
  const [filtrosVenta, setFiltrosVenta] = useState(crearFiltrosProductosVacios)
  const [filtrosInventario, setFiltrosInventario] = useState(crearFiltrosProductosVacios)
  const [estadoVentas, setEstadoVentas] = useState<EstadoVentasPendientes>(crearEstadoVentasInicial)
  const estadoVentasRef = useRef<EstadoVentasPendientes>(estadoVentas)
  const [ventasHidratadas, setVentasHidratadas] = useState(false)
  const [ventaCerrarId, setVentaCerrarId] = useState<string | null>(null)
  const [modoVenta, setModoVenta] = useState<'normal' | 'rapida'>('rapida')
  const [procesandoVenta, setProcesandoVenta] = useState(false)
  const [etiquetasProductos, setEtiquetasProductos] = useState<Producto[] | null>(null)
  const procesandoVentaRef = useRef(false)
  const intentosVentaRef = useRef(new Map<string, { idempotencyKey: string; metodoPago: string; efectivoRecibido: number | null; rpc: 'procesar_venta' | 'procesar_venta_mixta' | 'procesar_venta_pos' | 'procesar_venta_mixta_pos' } & ReturnType<typeof construirPayloadVenta>>())
  const ventaProcesandoIdRef = useRef<string | null>(null)
  const [resultadoVenta, setResultadoVenta] = useState<{ ticketId: string; folio: string; total: number } | null>(null)
  const [cobroEfectivoPOS, setCobroEfectivoPOS] = useState<{ ventaId: string; total: number } | null>(null)
  const [ticketPOS, setTicketPOS] = useState<TicketPOS | null>(null)
  const esDesktopPOS = usePOSDesktop()
  const [guardandoProducto, setGuardandoProducto] = useState(false)
  const guardandoProductoRef = useRef(false)
  const [actualizandoProductos, setActualizandoProductos] = useState(false)
  const actualizandoProductosRef = useRef(false)
  const solicitudCreacionProductoRef = useRef<string | null>(null)
  const [notificacionOperacion, setNotificacionOperacion] = useState<{ tipo: 'ok' | 'error'; mensaje: string } | null>(null)
  const [usuarioRol, setUsuarioRol] = useState<RolUsuario | null>(null)
  const [perfilUsuario, setPerfilUsuario] = useState<PerfilUsuario | null>(null)
  const [appLista, setAppLista] = useState(false)
  const [correoAcceso, setCorreoAcceso] = useState('')
  const [passwordAcceso, setPasswordAcceso] = useState('')
  const [errorAcceso, setErrorAcceso] = useState('')
  const [cargandoAcceso, setCargandoAcceso] = useState(false)
  const [verificandoSesion, setVerificandoSesion] = useState(true)
  const [subiendoImagen, setSubiendoImagen] = useState(false)
  const subiendoImagenRef = useRef(false)
  const [faseImagen, setFaseImagen] = useState('Procesando imagen…')
  const [notificacionImagen, setNotificacionImagen] = useState<{ tipo: 'ok' | 'error'; mensaje: string } | null>(null)
  const [proveedores, setProveedores] = useState<Proveedor[]>([])
  const [movimientos, setMovimientos] = useState<MovimientoInventario[]>([])
  const [productoCambioStock, setProductoCambioStock] = useState<Producto | null>(null)
  const [productoCodigoBarras, setProductoCodigoBarras] = useState<Producto | null>(null)
  const [productoEliminar, setProductoEliminar] = useState<Producto | null>(null)
  const [feedbackEscaneo, setFeedbackEscaneo] = useState<{ tipo: 'ok' | 'error'; nombre?: string; codigo?: string; cantidad?: number; mensaje: string } | null>(null)
  const feedbackEscaneoTimerRef = useRef<number | null>(null)
  const buscadorVentaRef = useRef<HTMLInputElement>(null)
  const [solicitudFocoVenta, setSolicitudFocoVenta] = useState(0)
  const [scannerContexto, setScannerContexto] = useState<'venta' | 'inventario' | 'precios' | null>(null)
  const [productoEscaneadoInventarioId, setProductoEscaneadoInventarioId] = useState<string | null>(null)
  const [scannerContinuo, setScannerContinuo] = useState(false)
  const disparadorScannerRef = useRef<HTMLElement | null>(null)
  const [cortes, setCortes] = useState<CorteCaja[]>([])
  const [avisoCorte, setAvisoCorte] = useState('')
  const [cantidadCompra, setCantidadCompra] = useState(1)
  const [clienteTelefono, setClienteTelefono] = useState('')
  const [clienteNombre, setClienteNombre] = useState('')
  const [carritoAbierto, setCarritoAbierto] = useState(false)
  const panelCarritoRef = useRef<HTMLDivElement>(null)
  const ventaPOSRef = useRef<HTMLElement>(null)
  const manejarTeclasVentaPOS = useNavegacionPOS(ventaPOSRef)
  const disparadorCarritoRef = useRef<HTMLElement | null>(null)
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [movimientosClientes, setMovimientosClientes] = useState<MovimientoCliente[]>([])
  const [busquedaClientes, setBusquedaClientes] = useState('')
  const [montoCliente, setMontoCliente] = useState('')
  const [notaCliente, setNotaCliente] = useState('')
  const [operacionAbono, setOperacionAbono] = useState<{ clienteId: string; tipo: 'ABONO' | 'LIQUIDACION' } | null>(null)
  const registrandoAbonoRef = useRef(false)
  const [fechaOperativa, setFechaOperativa] = useState(obtenerFechaActualFastLook)
  const [avisosEntregas, setAvisosEntregas] = useState(0)
  const [avisosUbicaciones, setAvisosUbicaciones] = useState(0)
  const [ubicacionQr, setUbicacionQr] = useState<{ id: string; n: number } | null>(null)
  const [ubicarProducto, setUbicarProducto] = useState<(SolicitudUbicarProducto & { n: number }) | null>(null)
  // Botones «¿Dónde está?» / «Asignar lugar» de las tarjetas de venta: sólo cambian de pestaña; la venta y el carrito quedan igual.
  useEffect(() => {
    const alPedir = (evento: Event) => { const detalle = (evento as CustomEvent<SolicitudUbicarProducto>).detail; setUbicarProducto({ ...detalle, n: Date.now() }); setTab('ubicaciones') }
    window.addEventListener(EVENTO_UBICAR_PRODUCTO, alPedir)
    return () => window.removeEventListener(EVENTO_UBICAR_PRODUCTO, alPedir)
  }, [])
  const [abrirTareasUbicaciones, setAbrirTareasUbicaciones] = useState(false)
  const [revisionVentaVoz, setRevisionVentaVoz] = useState(0)

  useEffect(() => {
    const temporizador = window.setInterval(() => setFechaOperativa(obtenerFechaActualFastLook()), 30_000)
    return () => window.clearInterval(temporizador)
  }, [])

  useEffect(() => {
    if (!perfilUsuario) { setAvisosEntregas(0); return }
    let activo = true
    const consultar = async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session?.access_token) return
      const respuesta = await fetch('/api/entregas', { headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: 'no-store' }).catch(() => null)
      if (!respuesta?.ok) return
      const body = await respuesta.json() as { panel?: PanelEntregas }
      if (activo) setAvisosEntregas((body.panel?.entregas || []).filter((entrega) => requiereConfirmacion(entrega)).length)
    }
    void consultar()
    const temporizador = window.setInterval(() => void consultar(), 60_000)
    return () => { activo = false; window.clearInterval(temporizador) }
  }, [perfilUsuario])

  // Tareas de búsqueda pendientes (FAST LOOK 3D) para la campana; sin la Fase B instalada el servidor responde 0.
  useEffect(() => {
    if (!perfilUsuario) return
    let activo = true
    const consultar = async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session?.access_token) return
      const respuesta = await fetch('/api/ubicaciones?vista=contador', { headers: { Authorization: `Bearer ${data.session.access_token}` }, cache: 'no-store' }).catch(() => null)
      if (!respuesta?.ok) return
      const body = await respuesta.json().catch(() => null) as { total?: number } | null
      if (activo) setAvisosUbicaciones(Number(body?.total) || 0)
    }
    void consultar()
    const temporizador = window.setInterval(() => void consultar(), 60_000)
    return () => { activo = false; window.clearInterval(temporizador) }
  }, [perfilUsuario])

  const ventasDevolucion = useMemo(() => [...ventas, ...personalizadasDevolucion, ...externasDevolucion].filter((venta) => !ticketsCancelados.has(String(venta.ticket_id))), [ventas, personalizadasDevolucion, externasDevolucion, ticketsCancelados])
  const ventaActiva = obtenerVentaActiva(estadoVentas)
  const carrito = ventaActiva.carrito
  const metodoPago = ventaActiva.metodoPago

  const establecerEstadoVentas = (siguiente: EstadoVentasPendientes) => {
    estadoVentasRef.current = siguiente
    setEstadoVentas(siguiente)
  }

  const setMetodoPago = (valor: string) => establecerEstadoVentas(actualizarVenta(estadoVentasRef.current, estadoVentasRef.current.activaId, (venta) => ({ ...venta, metodoPago: valor, updatedAt: Date.now() })))

  useEffect(() => {
    const restaurado = restaurarVentasPendientes(window.localStorage.getItem('fastlook_ventas_pendientes_v1'))
    if (restaurado) establecerEstadoVentas(restaurado)
    setVentasHidratadas(true)
  }, [])

  useEffect(() => {
    if (!ventasHidratadas) return
    window.localStorage.setItem('fastlook_ventas_pendientes_v1', JSON.stringify(estadoVentas))
  }, [estadoVentas, ventasHidratadas])

  useEffect(() => () => {
    if (feedbackEscaneoTimerRef.current !== null) window.clearTimeout(feedbackEscaneoTimerRef.current)
  }, [])

  useEffect(() => {
    if (tab === 'venta' && modoVenta === 'normal' && solicitudFocoVenta > 0) buscadorVentaRef.current?.focus()
  }, [tab, modoVenta, solicitudFocoVenta])

  const abrirCarrito = (disparador: HTMLElement) => {
    disparadorCarritoRef.current = disparador
    setCarritoAbierto(true)
  }

  const cerrarCarrito = () => {
    setCarritoAbierto(false)
    requestAnimationFrame(() => disparadorCarritoRef.current?.focus())
  }

  useEffect(() => {
    if (!carritoAbierto) return
    panelCarritoRef.current?.focus()
    const cerrarConEscape = (evento: KeyboardEvent) => {
      if (evento.key !== 'Escape') return
      evento.preventDefault()
      cerrarCarrito()
    }
    document.addEventListener('keydown', cerrarConEscape)
    return () => document.removeEventListener('keydown', cerrarConEscape)
  }, [carritoAbierto])

  const [formCliente, setFormCliente] = useState<FormCliente>({
    id: '',
    nombre: '',
    numero: '',
    moto: '',
    deuda: '',
  })

  const [formProveedor, setFormProveedor] = useState<FormProveedor>({
    id: '',
    nombre: '',
    telefono: '',
    productos: '',
    tiempo_entrega: '',
    notas: '',
  })

  const [form, setForm] = useState<FormProducto>({
    id: '',
    codigo: '',
    nombre: '',
    tipo: '',
    precio: '',
    costo: '',
    stock: '',
    stock_minimo: '',
    ubicacion: '',
    proveedor: '',
    imagen_url: '',
    imagen_thumbnail_url: '',
    usar_imagen_principal: false,
  })
  const formRef = useRef<HTMLDivElement>(null)
  const primerCampoInventarioRef = useRef<HTMLInputElement>(null)
  const formularioInventarioBaseRef = useRef<FormProducto>({
    id: '',
    codigo: '',
    nombre: '',
    tipo: '',
    precio: '',
    costo: '',
    stock: '',
    stock_minimo: '',
    ubicacion: '',
    proveedor: '',
    imagen_url: '',
    imagen_thumbnail_url: '',
    usar_imagen_principal: false,
  })
  const [formularioInventarioAbierto, setFormularioInventarioAbierto] = useState(Boolean(form.id))
  const [detallesProductoAbiertos, setDetallesProductoAbiertos] = useState(false)
  const [confirmarCierreInventario, setConfirmarCierreInventario] = useState(false)
  const [generarCodigoAutomatico, setGenerarCodigoAutomatico] = useState(true)
  const [generandoCodigo, setGenerandoCodigo] = useState(false)
  const [estadoCodigo, setEstadoCodigo] = useState<'idle' | 'disponible' | 'ocupado' | 'error' | 'regenerado'>('idle')
  const [mensajeCodigo, setMensajeCodigo] = useState('')
  const [tipoPersonalizado, setTipoPersonalizado] = useState('')
  const [tipoModificadoManualmente, setTipoModificadoManualmente] = useState(false)
  const [filtroTipo, setFiltroTipo] = useState('')
  const tipoOriginalEdicionRef = useRef('')
  const codigoOriginalEdicionRef = useRef('')
  const tiposProducto = useMemo(() => obtenerTiposProducto(productos.map((producto) => producto.tipo)), [productos])

  useEffect(() => {
    if (!perfilUsuario) return
    fetchProductos()
    fetchVentas()
    fetchDevoluciones()
    fetchProveedores()
    fetchMovimientos()
    if (puedeAccederCorteCaja(perfilUsuario.correo)) fetchCortes()
    fetchClientes()
    fetchMovimientosClientes()
  }, [perfilUsuario])

  useEffect(() => {
    const timer = setTimeout(() => {
      setAppLista(true)
    }, 1500)

    return () => clearTimeout(timer)
  }, [])

  useEffect(() => {
    let activo = true

    const sincronizarSesion = async (sesion: Session | null) => {
      if (!activo) return
      if (!sesion?.user) {
        setPerfilUsuario(null)
        setUsuarioRol(null)
        setCortes([])
        setAvisoCorte('')
        setTab('precios')
        setVerificandoSesion(false)
        return
      }

      const { data: perfil, error } = await supabase
        .from('usuarios')
        .select('id,correo,nombre,rol,activo')
        .eq('id', sesion.user.id)
        .maybeSingle()
      if (!activo) return
      if (error || !perfil) {
        setPerfilUsuario(null)
        setUsuarioRol(null)
        setErrorAcceso('No fue posible cargar el perfil autorizado.')
        setVerificandoSesion(false)
        return
      }
      if (perfil.activo !== true) {
        setPerfilUsuario(null)
        setUsuarioRol(null)
        setErrorAcceso('Tu usuario está inactivo.')
        setTimeout(() => { void supabase.auth.signOut() }, 0)
        setVerificandoSesion(false)
        return
      }
      if (!['Admin', 'Vendedor'].includes(perfil.rol)) {
        setPerfilUsuario(null)
        setUsuarioRol(null)
        setErrorAcceso('Tu perfil no tiene un rol válido.')
        setVerificandoSesion(false)
        return
      }
      const perfilValidado = { ...perfil, rol: perfil.rol as RolUsuario } as PerfilUsuario
      setPerfilUsuario(perfilValidado)
      setUsuarioRol(perfilValidado.rol)
      setErrorAcceso('')
      setVerificandoSesion(false)
    }

    void supabase.auth.getSession().then(({ data }) => sincronizarSesion(data.session))
    const { data: suscripcion } = supabase.auth.onAuthStateChange((_evento, sesion) => {
      void sincronizarSesion(sesion)
    })
    return () => {
      activo = false
      suscripcion.subscription.unsubscribe()
    }
  }, [])

  const fetchProductos = async (silencioso = false) => {
    const { data, error } = await supabase
      .from('productos')
      .select('*')
      .order('nombre', { ascending: true })

    if (error) {
      setErrorProductos(error.message)
      if (silencioso) throw new Error('No fue posible actualizar los productos: ' + error.message)
      alert('Error al cargar productos: ' + error.message)
      return
    }

    setProductos(data || [])
    setErrorProductos('')
  }

  const fetchVentas = async (silencioso = false) => {
    const { data, error } = await supabase
      .from('ventas')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      if (silencioso) throw new Error('No fue posible actualizar las ventas del corte: ' + error.message)
      alert('Error al cargar ventas: ' + error.message)
      return
    }

    setVentas(data || [])
  }


  const fetchProveedores = async () => {
    const { data, error } = await supabase
      .from('proveedores')
      .select('*')
      .order('nombre', { ascending: true })

    if (error) {
      alert('Error al cargar proveedores: ' + error.message)
      return
    }

    setProveedores(data || [])
  }

  const fetchMovimientos = async () => {
    const [inventario, cabeceras, normales, personalizadas, ventasVoz, externas, devolucionesTicket] = await Promise.all([
      supabase.from('movimientos_inventario').select('*').order('created_at', { ascending: false }),
      supabase.from('ventas_tickets').select('*').order('created_at', { ascending: false }),
      supabase.from('ventas').select('id,ticket_id,nombre,codigo,cantidad'),
      supabase.from('ventas_personalizadas').select('id,ticket_id,created_at,nombre,tipo_personalizado,cantidad,total,metodo_pago'),
      // Sin fastlook_venta_voz_lectura.sql falla por permisos y sólo se pierde la etiqueta.
      supabase.from('ventas_voz_operaciones').select('ticket_id').not('ticket_id', 'is', null),
      supabase.from('ventas_catalogo_proveedores').select('id,ticket_id,nombre,codigo,cantidad'),
      supabase.from('devoluciones').select('id,ticket_id,total_devuelto'),
    ])
    const error = inventario.error || cabeceras.error || normales.error || personalizadas.error || devolucionesTicket.error || (esTablaNoDisponible(externas.error) ? null : externas.error)
    if (error) {
      alert('Error al cargar movimientos: ' + error.message)
      return
    }
    setMovimientos(construirMovimientosCompletos((inventario.data || []) as MovimientoInventario[], cabeceras.data || [], normales.data || [], etiquetarVentasVoz(personalizadas.data || [], new Set((ventasVoz.data || []).map((v) => String(v.ticket_id)))), externas.data || [], devolucionesTicket.data || []))
  }


  const fetchCortes = async (silencioso = false) => {
    const { data: sesionData } = await supabase.auth.getSession()
    const token = sesionData.session?.access_token
    if (!token) {
      if (silencioso) throw new Error('Debes iniciar sesión.')
      return
    }
    const respuesta = await fetch('/api/corte-caja', { headers: { Authorization: `Bearer ${token}` } })
    const resultado = await respuesta.json() as { cortes?: CorteCaja[]; mensaje?: string }
    if (!respuesta.ok) {
      const mensaje = resultado.mensaje || 'No fue posible actualizar el historial de cortes.'
      if (silencioso) throw new Error(mensaje)
      alert(mensaje)
      return
    }
    setCortes(resultado.cortes || [])
  }

  const fetchDevoluciones = async (silencioso = false) => {
    const [cabeceras, detalles, detallesPersonalizados, personalizadas, cancelados, ventasVoz, externas, detallesExternos] = await Promise.all([
      // Columnas explícitas: authenticated no lee costo_revertido ni utilidad_revertida (fastlook_costos_proveedor_protegidos.sql).
      supabase.from('devoluciones').select('id,ticket_id,folio,total_devuelto,metodo_pago,motivo,motivo_otro,usuario_nombre,created_at').order('created_at', { ascending: false }),
      supabase.from('devoluciones_detalle').select('*').order('created_at', { ascending: false }),
      supabase.from('devoluciones_personalizadas_detalle').select('*').order('created_at', { ascending: false }),
      supabase.from('ventas_personalizadas').select('id,ticket_id,folio,created_at,nombre,tipo_personalizado,precio_unitario,cantidad,total,metodo_pago'),
      supabase.from('ventas_tickets').select('ticket_id').eq('estado', 'Cancelado'),
      supabase.from('ventas_voz_operaciones').select('ticket_id').not('ticket_id', 'is', null),
      supabase.from('ventas_catalogo_proveedores').select(COLUMNAS_VENTA_EXTERNA),
      supabase.from('devoluciones_externas_detalle').select(COLUMNAS_DEVOLUCION_EXTERNA).order('created_at', { ascending: false }),
    ])
    const fallo = cabeceras.error || detalles.error || personalizadas.error || cancelados.error || (esTablaNoDisponible(externas.error) ? null : externas.error) || (esTablaNoDisponible(detallesExternos.error) ? null : detallesExternos.error)
    if (fallo) {
      if (silencioso) throw new Error('No fue posible actualizar las devoluciones: ' + (fallo.message || 'Error desconocido.'))
      return
    }
    // Sin la tabla nueva (migración pendiente) las personalizadas no se ofrecen; ventasVoz sólo aporta la etiqueta.
    const conPersonalizadas = !detallesPersonalizados.error
    setDevoluciones((cabeceras.data || []) as Devolucion[])
    setDevolucionesDetalle([...((detalles.data || []) as DevolucionDetalle[]), ...detallesPersonalizadosDevolucion(conPersonalizadas ? detallesPersonalizados.data || [] : []), ...detallesExternosDevolucion(detallesExternos.data || [])])
    setExternasDevolucion(lineasExternasDevolucion(externas.data || []))
    setPersonalizadasDevolucion(conPersonalizadas ? lineasPersonalizadasDevolucion(personalizadas.data || [], new Set((ventasVoz.data || []).map((v) => String(v.ticket_id)))) : [])
    setTicketsCancelados(new Set((cancelados.data || []).map((t) => String(t.ticket_id))))
  }

  const fetchClientes = async () => {
  const { data, error } = await supabase
    .from('clientes')
    .select('*')
    .order('nombre', { ascending: true })

  if (error) {
    alert('Error al cargar clientes: ' + error.message)
    return
  }

  setClientes(data || [])
}

const fetchMovimientosClientes = async () => {
  const { data, error } = await supabase
    .from('movimientos_clientes')
    .select('*')
    .order('created_at', { ascending: false })

  if (error) {
    alert('Error al cargar movimientos de clientes: ' + error.message)
    return
  }

  setMovimientosClientes(data || [])
}

  useEffect(() => {
    const verificarCambioDia = async () => {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      const respuesta = await fetch('/api/corte-caja', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      if (!respuesta.ok) {
        const resultado = await respuesta.json() as { mensaje?: string }
        alert(resultado.mensaje || 'No fue posible generar el corte automático.')
        return
      }
      await fetchCortes()
    }

    if (perfilUsuario && puedeAccederCorteCaja(perfilUsuario.correo)) {
      void verificarCambioDia()
    }
  }, [perfilUsuario, fechaOperativa])

  useEffect(() => {
    const tabsAdmin = ['inventario', 'corte', 'proveedores', 'compras', 'movimientos', 'dashboard', 'usuarios', 'productos-personalizados']

    if (tab === 'corte' && !puedeAccederCorteCaja(perfilUsuario?.correo)) {
      setAvisoCorte('No tienes permiso para acceder a Corte de caja.')
      setTab('precios')
    } else if (usuarioRol !== 'Admin' && tab !== 'corte' && tabsAdmin.includes(tab)) {
      setTab('precios')
    }
  }, [usuarioRol, perfilUsuario?.correo, tab])

  const subirImagenProducto = async (file: File) => {
    if (!file) return

    const tiposPermitidos = ['image/jpeg', 'image/png', 'image/webp']
    const tamanoMaximo = 15 * 1024 * 1024

    if (!tiposPermitidos.includes(file.type)) {
      setNotificacionImagen({ tipo: 'error', mensaje: 'Formato no válido. Selecciona una imagen JPEG, PNG o WebP.' })
      return
    }

    if (file.size > tamanoMaximo) {
      setNotificacionImagen({ tipo: 'error', mensaje: 'La imagen es demasiado grande. El tamaño máximo permitido es 15 MB.' })
      return
    }

    if (subiendoImagenRef.current) return
    subiendoImagenRef.current = true

    setFaseImagen('Procesando imagen…')
    setNotificacionImagen(null)
    setSubiendoImagen(true)
    try {

    let archivoComprimido: File
    let miniatura: File

    try {
      const variantes = await crearVariantesImagenProducto(file)
      archivoComprimido = variantes.principal
      miniatura = variantes.miniatura
    } catch (error) {
      const mensaje =
        error instanceof Error ? error.message : 'Error desconocido'
      setNotificacionImagen({ tipo: 'error', mensaje: 'Error al comprimir imagen: ' + mensaje })
      return
    }

    const reduccion =
      file.size > 0
        ? ((file.size - archivoComprimido.size) / file.size) * 100
        : 0

    console.log('Peso original:', file.size, 'bytes')
    console.log('Peso comprimido:', archivoComprimido.size, 'bytes')
    console.log('Porcentaje de reducción:', `${reduccion.toFixed(2)}%`)

    const nombreLimpio = form.codigo || 'producto'
    const sello = Date.now()
    const nombreArchivo = `${nombreLimpio}-${sello}.${archivoComprimido.type === 'image/webp' ? 'webp' : 'jpg'}`
    const nombreMiniatura = `thumbnails/${nombreLimpio}-${sello}.${miniatura.type === 'image/webp' ? 'webp' : 'jpg'}`

    setFaseImagen('Subiendo imagen…')
    const [subidaPrincipal, subidaMiniatura] = await Promise.all([
      supabase.storage.from('productos').upload(nombreArchivo, archivoComprimido, { contentType: archivoComprimido.type, cacheControl: '31536000' }),
      supabase.storage.from('productos').upload(nombreMiniatura, miniatura, { contentType: miniatura.type, cacheControl: '31536000' }),
    ])
    const error = subidaPrincipal.error || subidaMiniatura.error

    if (error) {
      setNotificacionImagen({ tipo: 'error', mensaje: 'Error al subir imagen: ' + error.message })
      return
    }

    const { data } = supabase.storage
      .from('productos')
      .getPublicUrl(nombreArchivo)

    setForm((prev) => ({
      ...prev,
      imagen_url: data.publicUrl,
      imagen_thumbnail_url: supabase.storage.from('productos').getPublicUrl(nombreMiniatura).data.publicUrl,
      usar_imagen_principal: false,
    }))

    setNotificacionImagen({ tipo: 'ok', mensaje: 'Imagen subida correctamente.' })
    } finally {
      subiendoImagenRef.current = false
      setSubiendoImagen(false)
    }
  }

  const productosActivos = useMemo(() => obtenerProductosActivos(productos), [productos])
  useEffect(() => {
    if (!ventasHidratadas || !productosActivos.length) return
    const resultado = reconciliarVentasPendientes(estadoVentasRef.current, productosActivos)
    establecerEstadoVentas(resultado.estado)
    if (resultado.retirados || resultado.ajustados) setNotificacionOperacion({ tipo: 'error', mensaje: `Carritos recuperados: ${resultado.retirados} producto(s) retirado(s) y ${resultado.ajustados} cantidad(es) ajustada(s) al stock actual.` })
  }, [productosActivos, ventasHidratadas])
  const establecerVentasReconciliadas = (siguiente: EstadoVentasPendientes) =>
    establecerEstadoVentas(reconciliarVentasPendientes(siguiente, productosActivos).estado)
  const productosPorCodigoBarras = useMemo(() => crearMapaCodigosBarras(productosActivos), [productosActivos])
  // Respaldo del escáner: una etiqueta sin código de barras lleva la clave del producto en Code 128.
  const productosPorClave = useMemo(() => crearMapaClaves(productosActivos), [productosActivos])
  const productosFiltrados = useMemo(
    () => filtrarProductosPorBusqueda(productosActivos, busqueda),
    [productosActivos, busqueda]
  )
  const productosVentaFiltrados = useMemo(
    () => aplicarFiltrosProductos(productosActivos, busquedaVenta, filtrosVenta),
    [productosActivos, busquedaVenta, filtrosVenta]
  )
  const productosInventarioFiltrados = useMemo(() => {
    if (productoEscaneadoInventarioId) {
      const escaneado = productosActivos.find((producto) => producto.id === productoEscaneadoInventarioId)
      if (escaneado) return [escaneado]
    }
    return aplicarFiltrosProductos(productosActivos, busquedaInventario, filtrosInventario, {
      permitirBarcode: true,
      permitirImagen: true,
      permitirPrecio: true,
      permitirCosto: usuarioRol === 'Admin',
    })
  }, [productosActivos, busquedaInventario, filtrosInventario, usuarioRol, productoEscaneadoInventarioId])
  const listaVenta = useListaProgresiva(productosVentaFiltrados)
  const listaInventario = useListaProgresiva(productosInventarioFiltrados)
  const idsInventarioVenta = useMemo(() => new Set(productosVentaFiltrados.map((p) => p.id)), [productosVentaFiltrados])

  const actualizarProductosInventario = async () => {
    if (actualizandoProductosRef.current) return
    actualizandoProductosRef.current = true
    setActualizandoProductos(true)
    const scrollY = typeof window !== 'undefined' ? window.scrollY : 0
    const visiblesAntes = listaInventario.visibles.length
    try {
      await fetchProductos(true)
      listaInventario.expandirHasta(visiblesAntes)
      if (typeof window !== 'undefined') {
        requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: 'auto' }))
      }
      setNotificacionOperacion({ tipo: 'ok', mensaje: 'Productos actualizados.' })
    } catch (causa) {
      setNotificacionOperacion({ tipo: 'error', mensaje: causa instanceof Error ? causa.message : 'No fue posible actualizar los productos.' })
    } finally {
      actualizandoProductosRef.current = false
      setActualizandoProductos(false)
    }
  }

  const clientesFiltrados = clientes.filter((c) => {
  const texto = busquedaClientes.toLowerCase()

  return (
    c.nombre?.toLowerCase().includes(texto) ||
    c.numero?.toLowerCase().includes(texto) ||
    c.moto?.toLowerCase().includes(texto)
  )
})

  const productosBajoStock = productosActivos.filter(esProductoStockBajo)

  const abandonarIntentoVenta = (ventaId = estadoVentasRef.current.activaId) => {
    intentosVentaRef.current.delete(ventaId)
    setResultadoVenta(null)
  }

  const carritoActivoProcesando = () => ventaProcesandoIdRef.current === estadoVentasRef.current.activaId

  const agregarAlCarrito = (producto: Producto, mostrarAlertas = true): { ok: boolean; mensaje: string; cantidad?: number } => {
    if (carritoActivoProcesando()) return { ok: false, mensaje: 'Espera a que termine el cobro de este cliente.' }
    if (producto.archivado === true) return { ok: false, mensaje: 'Este producto fue eliminado y no está disponible para venta.' }
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    const resultado = agregarProductoAVenta(estadoVentasRef.current, ventaId, producto, Date.now(), !VENTA_FLEXIBLE)
    if (!resultado.ok) {
      if (mostrarAlertas) alert(resultado.mensaje)
      return resultado
    }
    establecerVentasReconciliadas(resultado.estado)
    return resultado
  }

  const mostrarFeedbackEscaneo = (feedback: NonNullable<typeof feedbackEscaneo>) => {
    if (feedbackEscaneoTimerRef.current !== null) window.clearTimeout(feedbackEscaneoTimerRef.current)
    setFeedbackEscaneo(feedback)
    feedbackEscaneoTimerRef.current = window.setTimeout(() => {
      setFeedbackEscaneo(null)
      feedbackEscaneoTimerRef.current = null
    }, 1800)
  }

  const manejarCodigoDetectado = (codigo: string, contexto: 'venta' | 'inventario' | 'precios'): FeedbackScanner => {
    const normalizado = normalizarCodigoBarras(codigo)
    if (!normalizado) return { tipo: 'error', titulo: 'Código no válido' }
    // El código de barras manda; si no hay, la clave exacta del producto (etiquetas térmicas impresas con la clave).
    const producto = productosPorCodigoBarras.get(normalizado) ?? productosPorClave.get(normalizarCodigoProducto(normalizado))
    if (!producto || producto.archivado === true) {
      if (contexto === 'venta') mostrarFeedbackEscaneo({ tipo: 'error', mensaje: 'Código de barras no registrado', codigo: normalizado })
      return { tipo: 'error', titulo: 'Código no registrado', detalle: normalizado }
    }
    if (contexto === 'venta') {
      const resultado = agregarAlCarrito(producto, false)
      mostrarFeedbackEscaneo(resultado.ok
        ? { tipo: 'ok', mensaje: 'Producto agregado', nombre: producto.nombre, cantidad: resultado.cantidad }
        : { tipo: 'error', mensaje: resultado.mensaje, nombre: producto.nombre, codigo: normalizado })
      setBusquedaVenta('')
      requestAnimationFrame(() => buscadorVentaRef.current?.focus())
      return resultado.ok
        ? { tipo: 'ok', titulo: producto.nombre, detalle: `Cantidad: ${resultado.cantidad}` }
        : { tipo: 'error', titulo: resultado.mensaje, detalle: producto.nombre }
    }
    if (contexto === 'inventario') {
      setProductoEscaneadoInventarioId(producto.id)
      setBusquedaInventario(normalizado)
    }
    else setBusqueda(normalizado)
    return { tipo: 'ok', titulo: producto.nombre, detalle: producto.codigo }
  }

  const abrirScanner = (contexto: 'venta' | 'inventario' | 'precios', disparador: HTMLElement) => {
    disparadorScannerRef.current = disparador
    setScannerContexto(contexto)
  }

  const cerrarScanner = () => {
    setScannerContexto(null)
    requestAnimationFrame(() => disparadorScannerRef.current?.focus())
  }

  const aumentarCantidad = (id: string, mostrarAlerta = true) => {
    if (carritoActivoProcesando()) return
    const estado = estadoVentasRef.current
    const ventaId = estado.activaId
    const item = obtenerVentaActiva(estado).carrito.find((linea) => claveLinea(linea) === id)
    if (!item) return
    const stockTotal = esLineaInventario(item) ? Number(productosActivos.find((producto) => producto.id === item.producto.id)?.stock ?? 0) : 2147483647
    abandonarIntentoVenta(ventaId)
    const resultado = cambiarCantidadEnVenta(estado, ventaId, id, item.cantidad + 1, stockTotal, Date.now(), !VENTA_FLEXIBLE)
    establecerVentasReconciliadas(resultado.estado)
    if (resultado.cantidad === item.cantidad) {
      if (mostrarAlerta) alert('No hay más stock disponible')
      else mostrarFeedbackEscaneo({ tipo: 'error', mensaje: `Disponibles para esta venta: ${resultado.disponible}`, nombre: obtenerNombreLinea(item) })
    }
  }

  const disminuirCantidad = (id: string) => {
    if (carritoActivoProcesando()) return
    const estado = estadoVentasRef.current
    const ventaId = estado.activaId
    const item = obtenerVentaActiva(estado).carrito.find((linea) => claveLinea(linea) === id)
    if (!item) return
    const stockTotal = esLineaInventario(item) ? Number(productosActivos.find((producto) => producto.id === item.producto.id)?.stock ?? 0) : 2147483647
    abandonarIntentoVenta(ventaId)
    establecerVentasReconciliadas(item.cantidad <= 1 ? eliminarProductoDeVenta(estado, ventaId, id) : cambiarCantidadEnVenta(estado, ventaId, id, item.cantidad - 1, stockTotal, Date.now(), !VENTA_FLEXIBLE).estado)
  }

  const cambiarCantidad = (id: string, cantidad: number, mostrarAlerta = true) => {
    if (carritoActivoProcesando()) return
    const estado = estadoVentasRef.current
    const ventaId = estado.activaId
    const item = obtenerVentaActiva(estado).carrito.find((linea) => claveLinea(linea) === id)
    if (!item) return
    const stockTotal = esLineaInventario(item) ? Number(productosActivos.find((producto) => producto.id === item.producto.id)?.stock ?? 0) : 2147483647
    abandonarIntentoVenta(ventaId)
    const resultado = cambiarCantidadEnVenta(estado, ventaId, id, cantidad, stockTotal, Date.now(), !VENTA_FLEXIBLE)
    if (mostrarAlerta && resultado.cantidad !== Math.trunc(cantidad)) alert('No hay suficiente stock')
    establecerVentasReconciliadas(resultado.estado)
  }

  const eliminarDelCarrito = (id: string) => {
    if (carritoActivoProcesando()) return
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    establecerVentasReconciliadas(eliminarProductoDeVenta(estadoVentasRef.current, ventaId, id))
  }

  const cambiarPrecioEnCarrito = (id: string, precio: number) => {
    if (carritoActivoProcesando() || !Number.isFinite(precio) || precio < 0) return
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    establecerEstadoVentas(actualizarVenta(estadoVentasRef.current, ventaId, (venta) => ({ ...venta, carrito: cambiarPrecioLinea(venta.carrito, id, precio), updatedAt: Date.now() })))
  }

  const cambiarMotivoEnCarrito = (id: string, motivo: MotivoPrecio | undefined) => {
    if (carritoActivoProcesando()) return
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    establecerEstadoVentas(actualizarVenta(estadoVentasRef.current, ventaId, (venta) => ({ ...venta, carrito: cambiarMotivoPrecioLinea(venta.carrito, id, motivo), updatedAt: Date.now() })))
  }

  // Desde el catálogo independiente o desde el buscador universal de Generar venta (sin costos ni ofertas).
  const agregarCatalogoAlCarrito = (producto: Pick<ProductoCatalogoProveedor, 'id' | 'ambiguo' | 'inventario_producto_id' | 'codigo_original' | 'nombre' | 'proveedor_nombre' | 'imagen_url' | 'imagen_thumbnail_url'> & { precio_venta?: number | null; precio_venta_sugerido?: number | null }, cantidad = 1) => {
    if (!VENTA_FLEXIBLE || producto.ambiguo) return
    const unidades = Math.min(999, Math.max(1, Math.trunc(cantidad) || 1))
    // Vinculado: se vende como producto FAST LOOK para descontar su inventario real.
    if (producto.inventario_producto_id) {
      const local = productos.find((p) => p.id === producto.inventario_producto_id)
      if (!local) { setNotificacionOperacion({ tipo: 'error', mensaje: 'El producto vinculado no está disponible en el inventario cargado.' }); return }
      for (let i = 0; i < unidades && agregarAlCarrito(local, i === 0).ok; i++);  // misma regla de stock que el botón normal
      setTab('venta')
      return
    }
    const precio = producto.precio_venta ?? producto.precio_venta_sugerido
    if (precio == null) return
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    const linea = crearLineaCatalogo({ idLocal: `catalogo:${producto.id}`, catalogoProductoId: producto.id, codigo: producto.codigo_original, nombre: producto.nombre, proveedor: producto.proveedor_nombre, imagenUrl: producto.imagen_url, imagenThumbnailUrl: producto.imagen_thumbnail_url, precioLista: Number(precio), precioUnitarioCobrado: Number(precio), cantidad: unidades })
    establecerEstadoVentas(agregarLineaAVenta(estadoVentasRef.current, ventaId, linea))
    setNotificacionOperacion({ tipo: 'ok', mensaje: `${unidades > 1 ? `${unidades} × ` : ''}${producto.nombre} agregado como artículo externo.` })
    setTab('venta')
  }

  const cancelarTicket = () => {
    if (carritoActivoProcesando()) return
    setVentaCerrarId(estadoVentasRef.current.activaId)
  }

  const agregarPersonalizado = (linea: NuevaLineaPersonalizada) => {
    const ventaId = estadoVentasRef.current.activaId
    abandonarIntentoVenta(ventaId)
    establecerEstadoVentas(agregarPersonalizadoAVenta(estadoVentasRef.current, ventaId, linea))
    setNotificacionOperacion({ tipo: 'ok', mensaje: `${linea.nombre} agregado a la venta activa.` })
    setTab('venta')
    setSolicitudFocoVenta((valor) => valor + 1)
  }


  const entradaStock = async (producto: Producto, cantidad: number) => {
    if (usuarioRol !== 'Admin') {
      alert('Solo el administrador puede modificar stock')
      return
    }

    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      alert('La cantidad debe ser un número entero mayor a 0')
      return
    }

    // El servidor suma sobre el saldo bloqueado (aunque sea negativo) y registra el movimiento auditado.
    const { data, error } = await supabase.rpc('recibir_mercancia_producto', { p_idempotency_key: crypto.randomUUID(), p_producto_id: producto.id, p_cantidad: cantidad, p_motivo: 'Entrada manual de inventario' })

    if (error) {
      alert(error.code === 'PGRST202' ? 'Falta aplicar fastlook_inventario_stock_negativo.sql para registrar entradas.' : 'Error al actualizar stock: ' + error.message)
      return
    }

    const resultado = data as { stock_anterior: number; stock_nuevo: number }
    await Promise.all([fetchProductos(), fetchMovimientos()])
    alert(`Stock actualizado: ${resultado.stock_anterior} → ${resultado.stock_nuevo}`)
  }

  const totalCarrito = resumirCarritoMixto(carrito).total

  const gananciaCarrito = carrito.reduce(
    (total, item) =>
      total + (esLineaInventario(item) ? (obtenerPrecioLinea(item) - Number(item.producto.costo || 0)) * item.cantidad : 0),
    0
  )

  const mensajesVenta: Record<string, string> = {
    SIN_SESION: 'Tu sesión terminó. Inicia sesión nuevamente.', ROL_NO_PERMITIDO: 'Tu usuario no puede registrar ventas.', USUARIO_INACTIVO: 'Tu usuario está inactivo.', PERFIL_INVALIDO: 'Tu perfil no está completo.', IDEMPOTENCIA_INVALIDA: 'No fue posible identificar la operación.', METODO_INVALIDO: 'Selecciona un método de pago válido.', CARRITO_VACIO: 'Agrega al menos un producto.', LINEAS_INVALIDAS: 'Revisa los productos y cantidades.', PRODUCTO_INEXISTENTE: 'Uno de los productos ya no existe.', PRODUCTO_ARCHIVADO: 'Uno de los productos está archivado.', PRECIO_INVALIDO: 'Uno de los productos no tiene un precio válido.', STOCK_INVALIDO: 'Uno de los productos no tiene un stock válido.', STOCK_INSUFICIENTE: 'No hay stock suficiente. El inventario fue actualizado.', EFECTIVO_INSUFICIENTE: 'El total del servidor supera el efectivo recibido. Revisa el total e ingresa nuevamente el pago.', MOTIVO_PRECIO_REQUERIDO: 'Indica el motivo de cada precio modificado.', CATALOGO_INEXISTENTE: 'Un artículo de proveedor ya no está publicado.', CATALOGO_VINCULADO: 'Un artículo de proveedor está vinculado al inventario; agrégalo como producto FAST LOOK.', PRECIO_CATALOGO_INVALIDO: 'Un artículo de proveedor no tiene precio vigente.', VERSION_INCOMPATIBLE: 'Esta función está temporalmente deshabilitada. Recarga la aplicación.',
  }

  const finalizarVenta = async (metodoSeleccionado = metodoPago, efectivoRecibido?: number): Promise<boolean> => {
    const ventaIdProcesada = estadoVentasRef.current.activaId
    const carritoProcesado = obtenerVentaActiva(estadoVentasRef.current).carrito
    if (carritoProcesado.length === 0) { setNotificacionOperacion({ tipo: 'error', mensaje: 'El carrito está vacío.' }); return false }
    if (lineasSinMotivoPrecio(carritoProcesado).length) { setNotificacionOperacion({ tipo: 'error', mensaje: mensajesVenta.MOTIVO_PRECIO_REQUERIDO }); return false }
    if (!intentarBloquearCobro(procesandoVentaRef)) return false
    ventaProcesandoIdRef.current = ventaIdProcesada
    setProcesandoVenta(true); setNotificacionOperacion(null)
    if (!intentosVentaRef.current.has(ventaIdProcesada)) {
      const payload = construirPayloadVenta(carritoProcesado)
      const esMixta = seleccionarRpcVenta(carritoProcesado) === 'procesar_venta_mixta'
      const usarPos = esDesktopPOS && metodoSeleccionado === 'Efectivo'
      intentosVentaRef.current.set(ventaIdProcesada, { idempotencyKey: crypto.randomUUID(), metodoPago: metodoSeleccionado, efectivoRecibido: usarPos ? (efectivoRecibido ?? null) : null, rpc: usarPos ? rpcPOS(esMixta) : (esMixta ? 'procesar_venta_mixta' : 'procesar_venta'), ...payload })
    }
    const intento = intentosVentaRef.current.get(ventaIdProcesada)!
    try {
      const { data, error } = intento.rpc === 'procesar_venta_mixta_pos'
        ? await supabase.rpc('procesar_venta_mixta_pos', { p_idempotency_key: intento.idempotencyKey, p_metodo_pago: intento.metodoPago, p_lineas_normales: intento.lineasNormales, p_lineas_personalizadas: intento.lineasPersonalizadas, p_efectivo_recibido: intento.efectivoRecibido })
        : intento.rpc === 'procesar_venta_pos'
          ? await supabase.rpc('procesar_venta_pos', { p_idempotency_key: intento.idempotencyKey, p_metodo_pago: intento.metodoPago, p_lineas: intento.lineasNormales, p_efectivo_recibido: intento.efectivoRecibido })
          : intento.rpc === 'procesar_venta_mixta'
            ? await supabase.rpc('procesar_venta_mixta', { p_idempotency_key: intento.idempotencyKey, p_metodo_pago: intento.metodoPago, p_lineas_normales: intento.lineasNormales, p_lineas_personalizadas: intento.lineasPersonalizadas })
            : await supabase.rpc('procesar_venta', { p_idempotency_key: intento.idempotencyKey, p_metodo_pago: intento.metodoPago, p_lineas: intento.lineasNormales })
      if (error) throw error
      const respuesta = data as { ok?: boolean; ticket_id?: string; folio?: string; total?: number | string; metodo_pago?: string; efectivo_recibido?: number | string | null; cambio?: number | string | null }
      if (!respuesta.ok || !respuesta.ticket_id || !respuesta.folio) throw new Error('RESULTADO_INCIERTO: La venta no fue confirmada.')
      setResultadoVenta({ ticketId: respuesta.ticket_id, folio: respuesta.folio, total: Number(respuesta.total || 0) })
      if (esDesktopPOS) setTicketPOS(crearTicketPOS({ ticketId: respuesta.ticket_id, folio: respuesta.folio, fecha: new Date().toISOString(), cajero: perfilUsuario?.nombre || 'Fast Look', metodoPago: respuesta.metodo_pago || intento.metodoPago, total: Number(respuesta.total || 0), efectivoRecibido: respuesta.efectivo_recibido == null ? null : Number(respuesta.efectivo_recibido), cambio: respuesta.cambio == null ? null : Number(respuesta.cambio) }, carritoProcesado))
      setCobroEfectivoPOS(null)
      intentosVentaRef.current.delete(ventaIdProcesada)
      establecerEstadoVentas(cerrarVentaPendiente(estadoVentasRef.current, ventaIdProcesada, crypto.randomUUID()))
      setCarritoAbierto(false)
      const cantidadesVendidas = new Map(intento.lineasNormales.filter((linea) => linea.producto_id).map((linea) => [linea.producto_id as string, linea.cantidad]))
      setProductos((actuales) => actuales.map((producto) => cantidadesVendidas.has(producto.id) ? { ...producto, stock: Number(producto.stock) - (cantidadesVendidas.get(producto.id) || 0) } : producto))
      setNotificacionOperacion({ tipo: 'ok', mensaje: `Venta registrada. Folio ${respuesta.folio}.` })
      void Promise.allSettled([fetchProductos(true), fetchVentas(true), fetchMovimientos()]).then((actualizaciones) => {
        if (actualizaciones.some((actualizacion) => actualizacion.status === 'rejected')) setNotificacionOperacion({ tipo: 'error', mensaje: `La venta ${respuesta.folio} está guardada, pero no se pudo actualizar toda la información en segundo plano.` })
      })
      return true
    } catch (causa) {
      const mensajeOriginal = causa && typeof causa === 'object' && 'message' in causa ? String(causa.message) : String(causa)
      const prefijo = Object.keys(mensajesVenta).find((clave) => mensajeOriginal.includes(`${clave}:`))
      setNotificacionOperacion({ tipo: 'error', mensaje: prefijo ? mensajesVenta[prefijo] : 'No se confirmó la venta. Reintenta: se conservará la misma operación.' })
      if (prefijo === 'EFECTIVO_INSUFICIENTE') intentosVentaRef.current.delete(ventaIdProcesada)
      if (prefijo === 'STOCK_INSUFICIENTE' || prefijo === 'EFECTIVO_INSUFICIENTE') await fetchProductos(true)
      return false
    } finally {
      ventaProcesandoIdRef.current = null
      liberarBloqueoCobro(procesandoVentaRef); setProcesandoVenta(false)
    }
  }

  const agregarProductoVentaRapida = (producto: Producto) => {
    const resultado = agregarAlCarrito(producto, false)
    mostrarFeedbackEscaneo(resultado.ok
      ? { tipo: 'ok', mensaje: 'Agregado', nombre: producto.nombre, cantidad: resultado.cantidad }
      : { tipo: 'error', mensaje: !VENTA_FLEXIBLE && Number(producto.stock) <= 0 ? 'Producto sin stock' : !VENTA_FLEXIBLE && resultado.mensaje.includes('máximo') ? `Stock máximo disponible: ${producto.stock}` : resultado.mensaje, nombre: producto.nombre })
  }

  const solicitarFinalizarVenta = async () => {
    if (requiereCapturaEfectivo(esDesktopPOS, metodoPago)) { setCobroEfectivoPOS({ ventaId: estadoVentasRef.current.activaId, total: totalCarrito }); return }
    await finalizarVenta()
  }

  const nuevaVentaPendiente = () => {
    setCobroEfectivoPOS(null)
    const siguiente = agregarVentaPendiente(estadoVentasRef.current, crypto.randomUUID())
    establecerEstadoVentas(siguiente)
    setCarritoAbierto(false)
  }

  const seleccionarVentaPendiente = (ventaId: string) => {
    if (!estadoVentasRef.current.ventas.some((venta) => venta.id === ventaId)) return
    establecerEstadoVentas({ ...estadoVentasRef.current, activaId: ventaId })
    setCobroEfectivoPOS(null)
    setCarritoAbierto(false)
  }

  const solicitarCerrarVentaPendiente = (ventaId: string) => {
    if (ventaProcesandoIdRef.current === ventaId) return
    const venta = estadoVentasRef.current.ventas.find((item) => item.id === ventaId)
    if (!venta) return
    if (!venta.carrito.length) {
      intentosVentaRef.current.delete(ventaId)
      establecerVentasReconciliadas(cerrarVentaPendiente(estadoVentasRef.current, ventaId, crypto.randomUUID()))
      return
    }
    setVentaCerrarId(ventaId)
  }

  const descartarVentaPendiente = () => {
    if (!ventaCerrarId || ventaProcesandoIdRef.current === ventaCerrarId) return
    intentosVentaRef.current.delete(ventaCerrarId)
    establecerVentasReconciliadas(cerrarVentaPendiente(estadoVentasRef.current, ventaCerrarId, crypto.randomUUID()))
    setVentaCerrarId(null)
    setCarritoAbierto(false)
  }

  // «Enviar a caja principal» (teléfono): el carrito queda pendiente en Supabase; no se cobra ni toca inventario. La clave
  // de envío se guarda en la venta pendiente (sobrevive a recargas): reintentar el MISMO carrito no lo duplica.
  const enviandoCajaRef = useRef(false)
  const enviarACajaPrincipal = async () => {
    const venta = obtenerVentaActiva(estadoVentasRef.current)
    if (enviandoCajaRef.current || carritoActivoProcesando() || !venta.carrito.length) return
    const lineas = serializarCarritoCaja(venta.carrito), firma = firmaCarritoCaja(venta.nombre, lineas)
    const clave = venta.envioCaja?.firma === firma ? venta.envioCaja.clave : crypto.randomUUID()
    establecerEstadoVentas(actualizarVenta(estadoVentasRef.current, venta.id, (v) => ({ ...v, envioCaja: { clave, firma } })))
    enviandoCajaRef.current = true
    try {
      await enviarCarritoCaja(supabase, clave, venta.nombre, lineas)
      intentosVentaRef.current.delete(venta.id)
      establecerVentasReconciliadas(cerrarVentaPendiente(estadoVentasRef.current, venta.id, crypto.randomUUID()))
      setCarritoAbierto(false)
      setNotificacionOperacion({ tipo: 'ok', mensaje: `Carrito enviado a caja principal (${lineas.length} línea(s)). Sigue su estado en «Carritos recibidos».` })
    } catch (error) {
      setNotificacionOperacion({ tipo: 'error', mensaje: `${error instanceof Error ? error.message : 'No se pudo enviar.'} El carrito sigue en este teléfono; puedes reintentar sin duplicarlo.` })
    } finally { enviandoCajaRef.current = false }
  }

  // Caja principal: revalida con datos vigentes ANTES de aceptar (si algo falla, el carrito sigue pendiente) y lo abre en una
  // venta NUEVA; la venta que ya estaba abierta no se toca. Cobrar usa el flujo normal (idempotencia, venta flexible, POS).
  const aceptarCarritoCaja = async (c: CarritoCajaPendiente) => {
    const catalogo = new Map<string, InfoCatalogoActual>()
    const externos = c.lineas.filter((l) => l.tipo === 'catalogo')
    for (let i = 0; i < externos.length; i += 20) {
      const lote = externos.slice(i, i + 20)
      const { productos: encontrados } = await buscarCatalogoVenta(supabase, { codigos: lote.map((l) => l.codigo), limite: 50 })
      for (const p of encontrados) if (lote.some((l) => l.catalogo_producto_id === p.id) && p.coincidencia === 'EXACTA') catalogo.set(p.id, { id: p.id, precio_venta: p.precio_venta, ambiguo: p.ambiguo, inventario_producto_id: p.inventario_producto_id, imagen_url: p.imagen_url, imagen_thumbnail_url: p.imagen_thumbnail_url })
    }
    const { carrito: lineas, avisos } = reconstruirCarritoCaja(c.lineas, productosActivos, catalogo, () => crypto.randomUUID())
    if (!lineas.length) throw new Error(`Ningún artículo de este carrito sigue disponible. ${avisos.join(' ')}`)
    const tomado = await tomarCarritoCaja(supabase, c.id)
    const ventaId = crypto.randomUUID()
    const conVenta = agregarVentaPendiente(estadoVentasRef.current, ventaId)
    establecerVentasReconciliadas(actualizarVenta(conVenta, ventaId, (v) => ({ ...v, nombre: `${tomado.nombre} · ${tomado.enviado_por_nombre}`.slice(0, 40), carrito: lineas, updatedAt: Date.now() })))
    setTab('venta'); setCarritoAbierto(true)
    setNotificacionOperacion({ tipo: avisos.length ? 'error' : 'ok', mensaje: avisos.length ? `Carrito de ${tomado.enviado_por_nombre} abierto en una venta nueva. Revisa: ${avisos.join(' ')}` : `Carrito de ${tomado.enviado_por_nombre} abierto en una venta nueva. Revisa y cobra.` })
  }

  // «Proponer como precio oficial»: registra una propuesta PENDIENTE; el precio permanente sólo cambia si un Admin la aprueba.
  const proponerPrecioOficial = async (item: CarritoLinea) => {
    if (esLineaPersonalizada(item)) return
    const precio = obtenerPrecioLinea(item), nombre = obtenerNombreLinea(item)
    const motivo = prompt(`Proponer $${precio.toFixed(2)} como precio oficial de ${nombre}. Motivo (lo revisará un administrador):`)?.trim()
    if (!motivo) return
    const { data, error } = await supabase.rpc('proponer_precio_oficial', { p_tipo: esLineaInventario(item) ? 'inventario' : 'externo', p_articulo_id: esLineaInventario(item) ? item.producto.id : item.catalogoProductoId, p_precio: precio, p_motivo: motivo.slice(0, 250) })
    setNotificacionOperacion(error
      ? { tipo: 'error', mensaje: error.code === 'PGRST202' ? 'Las propuestas de precio aún no están instaladas.' : (error.message.match(/^[A-Z_]+: (.+)$/)?.[1] ?? 'No se pudo registrar la propuesta.') }
      : { tipo: 'ok', mensaje: (data as { duplicada?: boolean })?.duplicada ? 'Esa propuesta ya estaba pendiente de revisión.' : 'Propuesta enviada al administrador. El precio oficial no cambia hasta su aprobación.' })
  }

  useEffect(() => {
    const atajoNuevaVenta = (evento: KeyboardEvent) => {
      if (!(evento.ctrlKey && evento.altKey && evento.key.toLowerCase() === 'n')) return
      if (evento.target instanceof HTMLInputElement || evento.target instanceof HTMLTextAreaElement || evento.target instanceof HTMLSelectElement) return
      evento.preventDefault()
      nuevaVentaPendiente()
    }
    document.addEventListener('keydown', atajoNuevaVenta)
    return () => document.removeEventListener('keydown', atajoNuevaVenta)
  }, [])

  // Atajos globales (atajos-windows/) y Ctrl+Alt+V/B/C/Enter en el navegador: sólo navegan y enfocan; nunca cobran.
  const ejecutarAtajoRef = useRef<(accion: AccionAtajo) => void>(() => undefined)
  useEffect(() => {
    ejecutarAtajoRef.current = (accion) => {
      if (!atajoPermitido({ procesando: procesandoVenta, capturandoEfectivo: Boolean(cobroEfectivoPOS), ticketEnPantalla: Boolean(ticketPOS), dictando: Boolean(document.querySelector('.fl-voice-overlay')) })) return
      // Espera a que Generar venta/carrito estén montados (hasta 3 s) antes de enfocar.
      const enfocar = (selector: string, intentos = 60) => {
        const elemento = document.querySelector<HTMLElement>(selector)
        if (elemento) { elemento.focus(); if (elemento instanceof HTMLInputElement) elemento.select() }
        else if (intentos > 0) window.setTimeout(() => enfocar(selector, intentos - 1), 50)
      }
      setTab('venta')
      if (accion === 'venta' || accion === 'buscar') { setCarritoAbierto(false); if (accion === 'buscar') enfocar('.fl-sale-pos .fl-product-search input'); return }
      if (accion === 'cobro' && destinoCobro(carrito.length === 0, requiereCapturaEfectivo(esDesktopPOS, metodoPago)) === 'captura-efectivo') {
        setCarritoAbierto(false); setCobroEfectivoPOS({ ventaId: estadoVentasRef.current.activaId, total: totalCarrito }); return
      }
      setCarritoAbierto(true)
      if (accion === 'cobro' && carrito.length > 0) enfocar('.fl-cart-panel .fl-cart-charge:not(:disabled)')
    }
  })
  const sesionLista = Boolean(perfilUsuario && usuarioRol)
  useEffect(() => {
    if (!sesionLista) return
    let enterRetenido = false
    const soltar = (evento: KeyboardEvent) => { if (evento.key === 'Enter') enterRetenido = false }
    const alPresionar = (evento: KeyboardEvent) => {
      // Si sueltan Ctrl/Alt antes que Enter, la repetición de Enter tampoco debe pulsar «Cobrar».
      if (enterRetenido && evento.key === 'Enter') { evento.preventDefault(); evento.stopImmediatePropagation(); return }
      const accion = accionDeTecla(evento)
      if (!accion) return
      if (evento.key === 'Enter') enterRetenido = true
      // Siempre se consume la tecla: Ctrl+Alt+Enter nunca debe llegar al Enter del carrito ni de la captura de efectivo.
      evento.preventDefault(); evento.stopImmediatePropagation()
      if (!evento.repeat) ejecutarAtajoRef.current(accion)
    }
    window.addEventListener('keydown', alPresionar, true); window.addEventListener('keyup', soltar, true)
    // Arranque en frío desde el script (FAST LOOK cerrado): ?atajo=<acción>, una sola vez y se limpia de la dirección.
    const inicial = accionDeUrl(window.location.search)
    if (inicial) {
      const url = new URL(window.location.href); url.searchParams.delete('atajo')
      window.history.replaceState(window.history.state, '', url)
      ejecutarAtajoRef.current(inicial)
    }
    return () => { window.removeEventListener('keydown', alPresionar, true); window.removeEventListener('keyup', soltar, true) }
  }, [sesionLista])

  // Etiqueta QR de ubicación (?ubicacion=<id>): abre «¿Dónde está?» en esa ubicación y se limpia de la dirección.
  useEffect(() => {
    if (!sesionLista) return
    const id = ubicacionDeUrl(window.location.search)
    if (!id) return
    const url = new URL(window.location.href); url.searchParams.delete('ubicacion')
    window.history.replaceState(window.history.state, '', url)
    queueMicrotask(() => { setTab('ubicaciones'); setUbicacionQr({ id, n: Date.now() }) })
  }, [sesionLista])

  const cargarTicketHistorico = async (ticketId: string) => {
    const [normales, personalizadas, externas, cabecera, ventaVoz, devolucionesTicket] = await Promise.all([
      supabase.from('ventas').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true }),
      supabase.from('ventas_personalizadas').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true }),
      supabase.from('ventas_catalogo_proveedores').select(COLUMNAS_VENTA_EXTERNA).eq('ticket_id', ticketId).order('created_at', { ascending: true }),
      supabase.from('ventas_tickets').select('*').eq('ticket_id', ticketId).maybeSingle(),
      supabase.from('ventas_voz_operaciones').select('ticket_id').eq('ticket_id', ticketId).maybeSingle(),
      supabase.from('devoluciones').select('total_devuelto').eq('ticket_id', ticketId),
    ])
    const errorExternas = esTablaNoDisponible(externas.error) ? null : externas.error
    if (normales.error || personalizadas.error || errorExternas || cabecera.error || devolucionesTicket.error) throw normales.error || personalizadas.error || errorExternas || cabecera.error || devolucionesTicket.error
    const encabezado = (cabecera.data || {}) as Record<string, unknown>
    const meta = { efectivo_recibido: encabezado.efectivo_recibido ?? null, cambio: encabezado.cambio ?? null }
    const lineasExternas = (externas.data || []) as Venta[]
    const devuelto = (devolucionesTicket.data || []).reduce((suma, d) => suma + Number(d.total_devuelto || 0), 0)
    const lineas = [...(normales.data || []), ...lineasExternas, ...etiquetarVentasVoz(personalizadas.data || [], new Set(ventaVoz.data ? [ticketId] : [])).map((linea) => ({ ...linea, precio: linea.precio_unitario, nombre: linea.nombre || linea.tipo_personalizado }))].map((linea) => ({ ...linea, ...meta })) as Venta[]
    if (!lineas.length) throw new Error('TICKET_SIN_LINEAS')
    const primera = lineas[0]
    const totalLineas = lineas.reduce((suma, linea) => suma + Number(linea.total ?? Number(linea.precio || 0) * Number(linea.cantidad || 0)), 0)
    const ticket: TicketPOS = {
      ticketId,
      folio: String(encabezado.folio || primera.folio || ticketId),
      fecha: String(encabezado.created_at || primera.created_at),
      cajero: String(encabezado.cajero || encabezado.usuario_nombre || primera.cajero || 'No disponible'),
      metodoPago: String(encabezado.metodo_pago || primera.metodo_pago || 'No disponible'),
      total: Number(encabezado.total ?? totalLineas),
      efectivoRecibido: encabezado.efectivo_recibido == null ? null : Number(encabezado.efectivo_recibido),
      cambio: encabezado.cambio == null ? null : Number(encabezado.cambio),
      lineas: lineas.map((linea) => { const precio = Number(linea.precio || 0); const cantidad = Number(linea.cantidad || 0); return { nombre: String(linea.nombre || 'Producto'), cantidad, precio, subtotal: Number(linea.total ?? precio * cantidad), personalizada: !linea.producto_id && !linea.catalogo_producto_id } }),
    }
    return { lineas, ticket, devuelto }
  }

  const generarTicketPorId = async (ticketId: string) => {
    try {
      const { lineas, devuelto } = await cargarTicketHistorico(ticketId)
      await generarPdfTicketHistorico(lineas, devuelto)
      setNotificacionOperacion({ tipo: 'ok', mensaje: 'Ticket generado.' })
    } catch {
      setNotificacionOperacion({ tipo: 'error', mensaje: 'No se pudo generar el ticket.' })
    }
  }

  const reimprimirTicketPorId = async (ticketId: string) => {
    try {
      const { ticket, devuelto } = await cargarTicketHistorico(ticketId)
      const { servicioPOSLocal } = await import('@/lib/pos/servicioPOS')
      await servicioPOSLocal.imprimirTicket(devuelto > 0 ? { ...ticket, devuelto: Math.round(devuelto * 100) / 100 } : ticket)
      setNotificacionOperacion({ tipo: 'ok', mensaje: 'Ticket reimpreso. El cajón no fue abierto.' })
    } catch {
      setNotificacionOperacion({ tipo: 'error', mensaje: 'No se pudo reimprimir. Verifica Fast Look POS Bridge.' })
    }
  }

  const enviarWhatsApp = () => {
    const texto = encodeURIComponent(
      generarTextoTicket(carrito, metodoPago, totalCarrito)
    )
    window.open(`https://wa.me/?text=${texto}`, '_blank')
  }

  const generarCodigoInventario = async (mensajeRegenerado = false) => {
    if (usuarioRol !== 'Admin') return null
    setGenerandoCodigo(true)
    setEstadoCodigo('idle')
    setMensajeCodigo('Generando código…')
    try {
      const codigo = await generarCodigoProductoDisponible(supabase)
      setForm((actual) => ({ ...actual, codigo }))
      setEstadoCodigo(mensajeRegenerado ? 'regenerado' : 'disponible')
      setMensajeCodigo(mensajeRegenerado ? 'Se generó otro código porque el anterior ya fue ocupado.' : 'Código disponible')
      return codigo
    } catch (error) {
      setEstadoCodigo('error')
      setMensajeCodigo(error instanceof Error ? error.message : 'No fue posible generar el código')
      return null
    } finally {
      setGenerandoCodigo(false)
    }
  }

  const validarCodigoManual = async () => {
    if (generarCodigoAutomatico || !form.codigo.trim()) return
    const codigo = normalizarCodigoProducto(form.codigo)
    setForm((actual) => ({ ...actual, codigo }))
    try {
      const ocupado = await comprobarCodigoProducto(supabase, codigo, form.id || undefined)
      setEstadoCodigo(ocupado ? 'ocupado' : 'disponible')
      setMensajeCodigo(ocupado ? 'Código ocupado' : 'Código disponible')
    } catch (error) {
      setEstadoCodigo('error')
      setMensajeCodigo(error instanceof Error ? error.message : 'No fue posible validar el código')
    }
  }

  const abrirDetallesPorError = () => {
    setDetallesProductoAbiertos(true)
    requestAnimationFrame(() => document.getElementById('detalles-producto-contenido')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  const resolverTipoParaGuardar = () => {
    if (form.id && !tipoModificadoManualmente) return tipoOriginalEdicionRef.current
    const seleccionado = normalizarTipoProducto(form.tipo)
    if (!seleccionado) {
      alert('Selecciona un tipo de producto.')
      return null
    }
    if (seleccionado !== 'OTROS') return seleccionado
    const nuevoTipo = normalizarTipoProducto(tipoPersonalizado)
    if (!nuevoTipo) {
      abrirDetallesPorError()
      alert('Especifica el nuevo tipo de producto.')
      return null
    }
    const claveNueva = claveSemanticaTipoProducto(nuevoTipo)
    const tipoExistente = tiposProducto.find((tipo) => tipo !== 'OTROS' && claveSemanticaTipoProducto(tipo) === claveNueva)
    if (tipoExistente) {
      alert(`Ese tipo ya existe como ${tipoExistente}. Selecciónalo en la lista.`)
      return null
    }
    if (!confirm(`Se creará el nuevo tipo “${nuevoTipo}”. ¿Deseas continuar?`)) return null
    return nuevoTipo
  }

  const ejecutarGuardadoProducto = async () => {
    const editando = Boolean(form.id)
    let productoGuardado: Producto | null = null
    if (usuarioRol !== 'Admin') {
      alert('Solo el administrador puede editar inventario')
      return
    }

    let codigoFinal = form.id && form.codigo === codigoOriginalEdicionRef.current
      ? codigoOriginalEdicionRef.current
      : normalizarCodigoProducto(form.codigo)
    if (!form.id && generarCodigoAutomatico && !codigoFinal) {
      codigoFinal = await generarCodigoInventario() || ''
    }
    if (!codigoFinal || !form.nombre || !form.precio) {
      if (!codigoFinal) abrirDetallesPorError()
      alert('Código, nombre y precio son obligatorios')
      return
    }
    const tipoFinal = resolverTipoParaGuardar()
    if (!tipoFinal) return

    const crearDatosProducto = (codigo: string) => construirPayloadProductoAdmin({
      form, codigo, tipo: tipoFinal, editando, preferenciaImagenDisponible: columnaFuenteImagen,
    })

    const { data: sesion } = await supabase.auth.getSession()
    if (!sesion.session?.access_token) {
      alert('Tu sesión terminó. Inicia sesión nuevamente.')
      return
    }
    if (!editando && !solicitudCreacionProductoRef.current) solicitudCreacionProductoRef.current = crypto.randomUUID()
    const respuesta = await fetch('/api/productos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sesion.session.access_token}` },
      body: JSON.stringify(editando
        ? { operacion: 'EDITAR', productoId: form.id, producto: crearDatosProducto(codigoFinal) }
        : { operacion: 'CREAR', solicitudId: solicitudCreacionProductoRef.current, producto: crearDatosProducto(codigoFinal) }),
    }).catch(() => null)
    const resultado = respuesta ? await respuesta.json().catch(() => null) as { ok?: boolean; codigo?: string; campo?: string; mensaje?: string; producto?: Producto } | null : null
    if (!respuesta || !resultado) {
      alert('No se recibió respuesta del servidor. Reintenta: el alta conserva la misma clave para evitar duplicados.')
      return
    }
    if (!respuesta.ok || !resultado.ok || !resultado.producto) {
      if (respuesta.status === 409) {
        abrirDetallesPorError()
        setEstadoCodigo('ocupado')
        setMensajeCodigo(resultado.mensaje || 'El código ya existe.')
        if (!editando) solicitudCreacionProductoRef.current = null
        return
      }
      alert(`${editando ? 'Error al editar producto' : 'Error al agregar producto'}: ${resultado.mensaje || 'No fue posible guardar el producto.'}`)
      return
    }
    productoGuardado = resultado.producto
    if (!editando) solicitudCreacionProductoRef.current = null

    if (!productoGuardado) return
    setProductos((actuales) => {
      const siguiente = editando ? actuales.map((producto) => producto.id === productoGuardado!.id ? productoGuardado! : producto) : [...actuales, productoGuardado!]
      return siguiente.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX'))
    })
    limpiarFormulario()
    setNotificacionOperacion({ tipo: 'ok', mensaje: editando ? 'Producto actualizado.' : 'Producto guardado.' })
  }

  const guardarProducto = async () => {
    if (guardandoProductoRef.current) return
    guardandoProductoRef.current = true
    setGuardandoProducto(true)
    try {
      await ejecutarGuardadoProducto()
    } finally {
      guardandoProductoRef.current = false
      setGuardandoProducto(false)
    }
  }

  const limpiarFormulario = () => {
    const formularioVacio: FormProducto = {
      id: '',
      codigo: '',
      nombre: '',
      tipo: '',
      precio: '',
      costo: '',
      stock: '',
      stock_minimo: '',
      ubicacion: '',
      proveedor: '',
      imagen_url: '',
      imagen_thumbnail_url: '',
      usar_imagen_principal: false,
    }
    setForm(formularioVacio)
    solicitudCreacionProductoRef.current = null
    formularioInventarioBaseRef.current = formularioVacio
    setGenerarCodigoAutomatico(true)
    setGenerandoCodigo(false)
    setEstadoCodigo('idle')
    setMensajeCodigo('')
    setTipoPersonalizado('')
    setTipoModificadoManualmente(false)
    tipoOriginalEdicionRef.current = ''
    codigoOriginalEdicionRef.current = ''
    setConfirmarCierreInventario(false)
    setFormularioInventarioAbierto(false)
    setDetallesProductoAbiertos(false)
  }

  const formularioInventarioTieneCambios =
    JSON.stringify(form) !== JSON.stringify(formularioInventarioBaseRef.current)

  const abrirFormularioInventario = async () => {
    if (usuarioRol !== 'Admin') {
      alert('Solo el administrador puede crear productos')
      return
    }
    setGenerarCodigoAutomatico(true)
    setTipoPersonalizado('')
    setTipoModificadoManualmente(false)
    setFormularioInventarioAbierto(true)
    setDetallesProductoAbiertos(false)
    await generarCodigoInventario()
    requestAnimationFrame(() => primerCampoInventarioRef.current?.focus())
  }

  const solicitarCerrarFormularioInventario = () => {
    if (formularioInventarioTieneCambios) {
      setConfirmarCierreInventario(true)
      return
    }
    limpiarFormulario()
  }

  const editarProducto = (p: Producto) => {
    if (usuarioRol !== 'Admin') {
      alert('Solo el administrador puede editar inventario')
      return
    }

    const productoParaEditar: FormProducto = {
      id: p.id,
      codigo: p.codigo || '',
      nombre: p.nombre || '',
      tipo: normalizarTipoProducto(p.tipo || ''),
      precio: p.precio || '',
      costo: p.costo || '',
      stock: p.stock || '',
      stock_minimo: p.stock_minimo || '',
      ubicacion: p.ubicacion || '',
      proveedor: p.proveedor || '',
      imagen_url: p.imagen_url || '',
      imagen_thumbnail_url: p.imagen_thumbnail_url || '',
      usar_imagen_principal: Boolean(p.usar_imagen_principal),
    }
    formularioInventarioBaseRef.current = productoParaEditar
    tipoOriginalEdicionRef.current = p.tipo || ''
    codigoOriginalEdicionRef.current = p.codigo || ''
    setTipoModificadoManualmente(false)
    setTipoPersonalizado('')
    setGenerarCodigoAutomatico(false)
    setEstadoCodigo('idle')
    setMensajeCodigo('')
    setForm(productoParaEditar)
    setFormularioInventarioAbierto(true)
    setDetallesProductoAbiertos(false)

    setTab('inventario')
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
      primerCampoInventarioRef.current?.focus({ preventScroll: true })
    })
  }

  const registrarManualDesdeCaptura = (codigoBarras: string) => {
    if (usuarioRol !== 'Admin') return
    limpiarFormulario()
    setGenerarCodigoAutomatico(true)
    setFormularioInventarioAbierto(true)
    setDetallesProductoAbiertos(true)
    setMensajeCodigo(`Escaneado: ${codigoBarras}. Asigna este código de barras después de guardar el producto.`)
    setTab('inventario')
    void generarCodigoInventario()
    requestAnimationFrame(() => primerCampoInventarioRef.current?.focus())
  }

  const crearProductoDesdeCatalogo = async (candidato: ArticuloCatalogoVenta): Promise<
    | { estado: 'completo'; producto: Producto }
    | { estado: 'parcial'; producto: Producto; mensaje: string }
    | null
  > => {
    if (usuarioRol !== 'Admin') throw new Error('Sólo Admin puede crear productos.')
    const codigoBarras = normalizarCodigoBarras(candidato.codigo_barras || candidato.codigo_original)
    if (!codigoBarras) throw new Error('El artículo no tiene un código utilizable.')

    // Segunda comprobación contra servidor justo antes del alta; la primera se hace al abrir la confirmación.
    const { data: existentes, error: errorDuplicado } = await supabase
      .from('productos')
      .select('*')
      .eq('codigo_barras', codigoBarras)
      .limit(1)
    if (errorDuplicado) throw new Error('No fue posible comprobar duplicados. No se creó ningún producto.')
    if (existentes?.[0]) throw new Error(`El código ya pertenece a ${existentes[0].nombre}. Actualiza el inventario antes de continuar.`)

    const codigo = await generarCodigoProductoDisponible(supabase)
    const { data: sesion } = await supabase.auth.getSession()
    if (!sesion.session?.access_token) throw new Error('Tu sesión terminó. Inicia sesión nuevamente.')
    const respuesta = await fetch('/api/productos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sesion.session.access_token}` },
      body: JSON.stringify({
        operacion: 'CREAR',
        solicitudId: crypto.randomUUID(),
        producto: {
          codigo,
          nombre: candidato.nombre.trim() || candidato.codigo_original,
          tipo: normalizarTipoProducto(candidato.categoria || '') || 'OTROS',
          precio: Number(candidato.precio_venta || 0),
          costo: 0,
          stock: 0,
          stock_minimo: 5,
          ubicacion: null,
          proveedor: candidato.proveedor_nombre,
          imagen_url: candidato.imagen_url,
          imagen_thumbnail_url: candidato.imagen_thumbnail_url,
          usar_imagen_principal: false,
        },
      }),
    }).catch(() => null)
    const resultado = respuesta ? await respuesta.json().catch(() => null) as { ok?: boolean; mensaje?: string; producto?: Producto } | null : null
    if (!respuesta || !resultado?.ok || !resultado.producto) throw new Error(resultado?.mensaje || 'No fue posible crear el producto.')

    const creado = resultado.producto
    const { data: asignacion, error: errorAsignacion } = await supabase.rpc('asignar_codigo_barras_producto', {
      p_producto_id: creado.id,
      p_codigo_barras: codigoBarras,
    })
    const confirmacion = asignacion as { ok?: boolean; codigo?: string } | null
    if (errorAsignacion || !confirmacion?.ok) {
      await fetchProductos(true).catch(() => undefined)
      const causa = confirmacion?.codigo === 'CODIGO_BARRAS_DUPLICADO'
        ? 'otro producto tomó el código de barras durante el alta'
        : 'no se pudo asignar el código de barras'
      return {
        estado: 'parcial',
        producto: creado,
        mensaje: `Alta parcial: se creó ${creado.nombre} (${creado.codigo}, ID ${creado.id}), pero ${causa}. No vuelvas a crear el producto. Ábrelo en Inventario y asigna o corrige el código de barras.`,
      }
    }
    const actualizado = { ...creado, codigo_barras: codigoBarras }
    setProductos((actuales) => [...actuales, actualizado].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es-MX')))
    return { estado: 'completo', producto: actualizado }
  }

  const guardarProveedor = async () => {
    if (!formProveedor.nombre) {
      alert('El nombre del proveedor es obligatorio')
      return
    }

    const proveedor = {
      nombre: formProveedor.nombre,
      telefono: formProveedor.telefono,
      productos: formProveedor.productos,
      tiempo_entrega: formProveedor.tiempo_entrega,
      notas: formProveedor.notas,
    }

    if (formProveedor.id) {
      const { error } = await supabase
        .from('proveedores')
        .update(proveedor)
        .eq('id', formProveedor.id)

      if (error) {
        alert('Error al editar proveedor: ' + error.message)
        return
      }
    } else {
      const { error } = await supabase
        .from('proveedores')
        .insert([proveedor])

      if (error) {
        alert('Error al guardar proveedor: ' + error.message)
        return
      }
    }

    limpiarProveedor()
    fetchProveedores()
    alert('Proveedor guardado')
  }

  const editarProveedor = (p: Proveedor) => {
    setFormProveedor({
      id: p.id,
      nombre: p.nombre || '',
      telefono: p.telefono || '',
      productos: p.productos || '',
      tiempo_entrega: p.tiempo_entrega || '',
      notas: p.notas || '',
    })
  }

  const limpiarProveedor = () => {
    setFormProveedor({
      id: '',
      nombre: '',
      telefono: '',
      productos: '',
      tiempo_entrega: '',
      notas: '',
    })
  }

  const abrirWhatsAppProveedor = (telefono: string, mensaje: string) => {
    if (!telefono) {
      alert('Este proveedor no tiene teléfono registrado')
      return
    }

    const numeroLimpio = telefono.replace(/\D/g, '')
    const texto = encodeURIComponent(mensaje)

    window.open(`https://wa.me/52${numeroLimpio}?text=${texto}`, '_blank')
  }

  const guardarCliente = async () => {
  if (!formCliente.nombre) {
    alert('El nombre del cliente es obligatorio')
    return
  }

  const cliente = {
    nombre: formCliente.nombre,
    numero: formCliente.numero,
    moto: formCliente.moto,
    deuda: Number(formCliente.deuda || 0),
  }

  if (formCliente.id) {
    const { error } = await supabase
      .from('clientes')
      .update(cliente)
      .eq('id', formCliente.id)

    if (error) {
      alert('Error al editar cliente: ' + error.message)
      return
    }
  } else {
    const { error } = await supabase
      .from('clientes')
      .insert([cliente])

    if (error) {
      alert('Error al guardar cliente: ' + error.message)
      return
    }
  }

  limpiarCliente()
  fetchClientes()
  alert('Cliente guardado')
}

const editarCliente = (cliente: Cliente) => {
  setFormCliente({
    id: cliente.id,
    nombre: cliente.nombre || '',
    numero: cliente.numero || '',
    moto: cliente.moto || '',
    deuda: cliente.deuda || '',
  })
}

const limpiarCliente = () => {
  setFormCliente({
    id: '',
    nombre: '',
    numero: '',
    moto: '',
    deuda: '',
  })
}

const registrarAbonoEnCorte = async (cliente: Cliente, monto: number, concepto: string) => {
  const { error } = await supabase.from('ventas').insert([
    {
      ticket_id: null,
      folio: null,
      producto_id: null,
      codigo: 'ABONO',
      nombre: `${concepto} - ${cliente.nombre}`,
      precio: monto,
      costo_unitario: null,
      cantidad: 1,
      total: monto,
      metodo_pago: 'Abono',
    },
  ])

  if (error) {
    alert('El movimiento se guardó, pero no se pudo agregar al corte: ' + error.message)
  }
}

const ejecutarMovimientoCliente = async (
  cliente: Cliente,
  tipo: string,
  monto: number,
  nota: string
) => {
  if (monto <= 0) {
    alert('El monto debe ser mayor a 0')
    return
  }

  let nuevaDeuda = Number(cliente.deuda || 0)

  if (tipo === 'DEUDA') {
    nuevaDeuda += monto
  }

  if (tipo === 'ABONO') {
    nuevaDeuda -= monto
    if (nuevaDeuda < 0) nuevaDeuda = 0
  }

  if (tipo === 'LIQUIDACION') {
    nuevaDeuda = 0
  }

  const { error: errorMovimiento } = await supabase
    .from('movimientos_clientes')
    .insert([
      {
        cliente_id: cliente.id,
        tipo,
        monto,
        nota,
      },
    ])

  if (errorMovimiento) {
    alert('Error al registrar movimiento: ' + errorMovimiento.message)
    return
  }

  const { error: errorCliente } = await supabase
    .from('clientes')
    .update({ deuda: nuevaDeuda })
    .eq('id', cliente.id)

  if (errorCliente) {
    alert('Error al actualizar deuda: ' + errorCliente.message)
    return
  }

  if (tipo === 'ABONO' || tipo === 'LIQUIDACION') {
    await registrarAbonoEnCorte(cliente, monto, tipo === 'ABONO' ? 'ABONO' : 'LIQUIDACIÓN')
  }

  setMontoCliente('')
  setNotaCliente('')
  fetchClientes()
  fetchMovimientosClientes()
  fetchVentas()

  alert('Movimiento registrado')
}

const registrarMovimientoCliente = async (
  cliente: Cliente,
  tipo: string,
  monto: number,
  nota: string
) => {
  const esAbono = tipo === 'ABONO' || tipo === 'LIQUIDACION'
  if (esAbono && registrandoAbonoRef.current) return

  if (esAbono) {
    registrandoAbonoRef.current = true
    setOperacionAbono({ clienteId: cliente.id, tipo: tipo as 'ABONO' | 'LIQUIDACION' })
  }

  try {
    await ejecutarMovimientoCliente(cliente, tipo, monto, nota)
  } finally {
    if (esAbono) {
      registrandoAbonoRef.current = false
      setOperacionAbono(null)
    }
  }
}

const abonarCliente = async (cliente: Cliente) => {
  if (registrandoAbonoRef.current) return
  const monto = Number(prompt('¿Cuánto abonó el cliente?'))

  if (isNaN(monto) || monto <= 0) {
    alert('Monto inválido')
    return
  }

  await registrarMovimientoCliente(cliente, 'ABONO', monto, 'Abono a deuda')
}

const liquidarCliente = async (cliente: Cliente) => {
  if (registrandoAbonoRef.current) return
  const deudaActual = Number(cliente.deuda || 0)

  if (deudaActual <= 0) {
    alert('Este cliente no tiene deuda pendiente')
    return
  }

  if (!confirm(`¿Liquidar deuda total de $${deudaActual}?`)) {
    return
  }

  await registrarMovimientoCliente(cliente, 'LIQUIDACION', deudaActual, 'Liquidación total')
}

const agregarDeudaCliente = async (cliente: Cliente) => {
  const monto = Number(prompt('¿Cuánta deuda quieres añadir?'))

  if (isNaN(monto) || monto <= 0) {
    alert('Monto inválido')
    return
  }

  const nota = prompt('Nota de la deuda') || 'Nueva deuda'

  await registrarMovimientoCliente(cliente, 'DEUDA', monto, nota)
}

const eliminarClienteSinRegistro = async (cliente: Cliente) => {
  if (!confirm(`¿Eliminar a ${cliente.nombre} sin conservar registro?`)) {
    return
  }

  const { error } = await supabase
    .from('clientes')
    .delete()
    .eq('id', cliente.id)

  if (error) {
    alert('Error al eliminar cliente: ' + error.message)
    return
  }

  fetchClientes()
  fetchMovimientosClientes()
  alert('Cliente eliminado')
}

const abrirWhatsAppCliente = (cliente: Cliente) => {
  if (!cliente.numero) {
    alert('Este cliente no tiene número registrado')
    return
  }

  const numeroLimpio = cliente.numero.replace(/\D/g, '')

  const mensaje = encodeURIComponent(
    `Hola ${cliente.nombre}, te recordamos que tienes una deuda pendiente de $${Number(cliente.deuda || 0)} en Fast Look.`
  )

  window.open(`https://wa.me/52${numeroLimpio}?text=${mensaje}`, '_blank')
}

  const productosParaComprar = productosActivos.filter((p) => {
    return Number(p.stock) <= Number(p.stock_minimo || 5)
  })

  const comprasPorProveedor = productosParaComprar.reduce((acc: any, p) => {
    const proveedor = p.proveedor || 'Sin proveedor'

    if (!acc[proveedor]) {
      acc[proveedor] = []
    }

    acc[proveedor].push(p)

    return acc
  }, {})

  const comprasPorProveedorConCantidad = Object.keys(comprasPorProveedor).reduce(
    (acc: Record<string, ProductoCompra[]>, proveedor) => {
      acc[proveedor] = comprasPorProveedor[proveedor].map((p: Producto) => {
        const stockActual = Number(p.stock || 0)
        const stockMinimo = Number(p.stock_minimo || 5)
        const cantidadSugerida = Math.max(
          stockMinimo * 2 - stockActual,
          cantidadCompra
        )

        return {
          producto: p,
          stockActual,
          stockMinimo,
          cantidadSugerida,
        }
      })

      return acc
    },
    {}
  )
  const procesandoCarritoActivo = procesandoVenta && ventaProcesandoIdRef.current === ventaActiva.id
  // Buscador universal de Generar venta: la foto sólo llena el buscador; el catálogo de proveedores aparece si la venta
  // flexible está activa (sin ella, un artículo externo no se puede cobrar).
  const botonFotoVenta = <BotonEscanerFoto productos={productosActivos} incluirProveedores={VENTA_FLEXIBLE} onElegir={setBusquedaVenta} />
  const resultadosProveedoresVenta = VENTA_FLEXIBLE ? <ResultadosProveedoresVenta busqueda={busquedaVenta} idsInventario={idsInventarioVenta} deshabilitado={procesandoCarritoActivo} onAgregar={agregarCatalogoAlCarrito} /> : null

  const generarMensajeCompra = (proveedor: string, productosProveedor: any[]) => {
    let mensaje = `Hola, necesito cotizar/resurtir estos productos para Fast Look:\n\n`

    productosProveedor.forEach((p) => {
      const stockMinimo = Number(p.stock_minimo || 5)
      const stockActual = Number(p.stock || 0)
      const cantidadSugerida = Math.max(stockMinimo * 2 - stockActual, cantidadCompra)

      mensaje += `- ${p.nombre}\n`
      mensaje += `  Código: ${p.codigo}\n`
      mensaje += `  Stock actual: ${stockActual}\n`
      mensaje += `  Cantidad sugerida: ${cantidadSugerida}\n\n`
    })

    mensaje += `Quedo atento a precio y disponibilidad.`

    return mensaje
  }

  const enviarPedidoProveedor = (proveedor: string) => {
    const proveedorData = proveedores.find(
      (p) => p.nombre?.toLowerCase() === proveedor.toLowerCase()
    )

    abrirWhatsAppProveedor(
      proveedorData?.telefono || '',
      generarMensajeCompra(proveedor, comprasPorProveedor[proveedor])
    )
  }



  const iniciarSesion = async () => {
    if (!correoAcceso.trim() || !passwordAcceso) {
      setErrorAcceso('Ingresa tu correo y contraseña.')
      return
    }
    setCargandoAcceso(true)
    setErrorAcceso('')
    const { error } = await supabase.auth.signInWithPassword({
      email: correoAcceso.trim(),
      password: passwordAcceso,
    })
    if (error) {
      setErrorAcceso('Correo o contraseña incorrectos.')
      setCargandoAcceso(false)
      return
    }
    setPasswordAcceso('')
    setCargandoAcceso(false)
  }

  const cerrarSistema = async () => {
    setCargandoAcceso(true)
    const { error } = await supabase.auth.signOut()
    if (error) {
      setErrorAcceso('No fue posible cerrar la sesión.')
      setCargandoAcceso(false)
      return
    }
    setPerfilUsuario(null)
    setUsuarioRol(null)
    setCortes([])
    setAvisoCorte('')
    setPasswordAcceso('')
    setTab('venta')
    setCargandoAcceso(false)
  }
  if (!appLista || verificandoSesion) {
    return <PantallaCarga styles={styles} />
  }

  if (!perfilUsuario || !usuarioRol) {
    return (
      <PantallaAcceso
        correo={correoAcceso}
        password={passwordAcceso}
        error={errorAcceso}
        cargando={cargandoAcceso}
        onCambiarCorreo={setCorreoAcceso}
        onCambiarPassword={setPasswordAcceso}
        onIniciarSesion={iniciarSesion}
        styles={styles}
      />
    )
  }

  return (
    <Navegacion
      tab={tab}
      usuarioRol={usuarioRol}
      fechaOperativa={fechaOperativa}
      notificaciones={avisosEntregas + avisosUbicaciones}
      onNotificaciones={() => { if (avisosEntregas > 0 || !avisosUbicaciones) setTab('entregas-proximas'); else { setAbrirTareasUbicaciones(true); setTab('ubicaciones') } }}
      usuarioNombre={perfilUsuario.nombre}
      usuarioCorreo={perfilUsuario.correo}
      onCambiarTab={(nuevaTab) => {
        if (nuevaTab === 'corte' && !puedeAccederCorteCaja(perfilUsuario.correo)) {
          setAvisoCorte('No tienes permiso para acceder a Corte de caja.')
          setTab('venta')
          return
        }
        setAvisoCorte('')
        setTab(nuevaTab)
      }}
      onCerrarSistema={cerrarSistema}
      onBuscarProductos={() => { setModoVenta('normal'); setTab('venta'); setSolicitudFocoVenta((actual) => actual + 1) }}
      floatingCart={<CarritoFlotanteGlobal carrito={carrito} onAbrirVenta={() => { setTab('venta'); setCarritoAbierto(true) }} />}
    >
      <main style={styles.main}>
        {avisoCorte && <div style={styles.alert} role="alert">{avisoCorte}</div>}
        
        
        {tab === 'precios' && (
          <ListaPrecios
            busqueda={busqueda}
            productosFiltrados={productosFiltrados}
            onCambiarBusqueda={setBusqueda}
            onConfirmarBusqueda={(codigo) => {
              const normalizado = normalizarCodigoBarras(codigo)
              if (normalizado && productosPorCodigoBarras.has(normalizado)) setBusqueda(normalizado)
            }}
            onEscanear={(disparador) => abrirScanner('precios', disparador)}
            escanerFoto={<BotonEscanerFoto productos={productosActivos} onElegir={setBusqueda} />}
            styles={styles}
          />
        )}

        {tab === 'devoluciones' && (
          <Devoluciones
            ventas={ventasDevolucion}
            productos={productos}
            devoluciones={devoluciones}
            detalles={devolucionesDetalle}
            onActualizarDatos={async () => {
              await Promise.all([fetchVentas(true), fetchProductos(true), fetchDevoluciones(true)])
              await fetchMovimientos()
            }}
          />
        )}

{tab === 'venta' && (
  <section ref={ventaPOSRef} className="fl-sale-pos" onKeyDown={manejarTeclasVentaPOS}>
    <h2>Generar venta</h2>

    <VentasPendientesTabs ventas={estadoVentas.ventas} activaId={estadoVentas.activaId} procesandoId={ventaProcesandoIdRef.current} onSeleccionar={seleccionarVentaPendiente} onNueva={nuevaVentaPendiente} onCerrar={solicitarCerrarVentaPendiente} />
    <div className="fl-cashbox-bar"><BandejaCarritosCaja usuarioId={perfilUsuario.id} bloqueado={procesandoVenta} onAceptar={aceptarCarritoCaja} onAviso={setNotificacionOperacion} /></div>

    {modoVenta === 'rapida' ? <VentaRapida
      productos={productosActivos}
      resultados={productosVentaFiltrados}
      ventas={ventas}
      busqueda={busquedaVenta}
      filtros={filtrosVenta}
      procesando={procesandoCarritoActivo}
      scannerContinuo={scannerContinuo}
      esAdmin={usuarioRol === 'Admin'}
      feedback={feedbackEscaneo}
      onBusqueda={setBusquedaVenta}
      onFiltros={setFiltrosVenta}
      onAgregar={agregarProductoVentaRapida}
      limitarStock={!VENTA_FLEXIBLE}
      onEscanear={(elemento) => abrirScanner('venta', elemento)}
      onScannerContinuo={setScannerContinuo}
      onEnter={() => manejarCodigoDetectado(busquedaVenta, 'venta')}
      onAbrirPersonalizado={() => setTab('productos-personalizados')}
      escanerFoto={botonFotoVenta}
      resultadosProveedores={resultadosProveedoresVenta}
      accionesBusqueda={<div className="fl-sale-mode" role="group" aria-label="Modo de venta"><button type="button" className="is-active" onClick={() => setModoVenta('rapida')}>Venta rápida</button><button type="button" onClick={() => setModoVenta('normal')}>Venta normal</button></div>}
    /> : <>

    {resultadoVenta && <section className="fl-sale-result"><CheckCircle size={34} /><div><span>Venta registrada</span><strong>{resultadoVenta.folio}</strong><small>Total: ${resultadoVenta.total.toFixed(2)}</small></div><button type="button" onClick={() => setResultadoVenta(null)}>Nueva venta</button><button type="button" onClick={() => setTab('movimientos')}>Ver movimiento</button></section>}

    <FiltrosProductos
      contexto="venta"
      productos={productosActivos}
      busqueda={busquedaVenta}
      filtros={filtrosVenta}
      totalResultados={productosVentaFiltrados.length}
      esAdmin={usuarioRol === 'Admin'}
      inputRef={buscadorVentaRef}
      onBusqueda={setBusquedaVenta}
      onFiltros={setFiltrosVenta}
      onEnter={() => manejarCodigoDetectado(busquedaVenta, 'venta')}
      escanerFoto={botonFotoVenta}
      accionesBusqueda={<div className="fl-sale-mode" role="group" aria-label="Modo de venta"><button type="button" onClick={() => setModoVenta('rapida')}>Venta rápida</button><button type="button" className="is-active" onClick={() => setModoVenta('normal')}>Venta normal</button></div>}
      accionesFiltros={<><button type="button" className="fl-filter-scanner" onClick={(evento) => abrirScanner('venta', evento.currentTarget)}><ScanLine size={17} />Cámara</button><label className="fl-filter-continuous"><input type="checkbox" checked={scannerContinuo} onChange={(evento) => setScannerContinuo(evento.target.checked)} />Continuo</label></>}
    />

    {feedbackEscaneo && <section className={`fl-scan-feedback is-${feedbackEscaneo.tipo}`} role="status">
      <strong>{feedbackEscaneo.tipo === 'ok' ? '✓ ' : ''}{feedbackEscaneo.mensaje}</strong>
      {feedbackEscaneo.nombre && <span>{feedbackEscaneo.nombre}</span>}
      {feedbackEscaneo.cantidad !== undefined && <small>Cantidad carrito: {feedbackEscaneo.cantidad}</small>}
      {feedbackEscaneo.codigo && <small>Código: {feedbackEscaneo.codigo}</small>}
    </section>}

    <h3>Productos</h3>

    <div className="fl-product-grid">{usuarioRol === 'Admin' && <TarjetaProductoPersonalizado onSeleccionar={() => setTab('productos-personalizados')} />}{listaVenta.visibles.map((p) => <TarjetaProducto key={p.id} producto={p} accion="Añadir al ticket" disabled={procesandoCarritoActivo || motivoProductoNoVendible(p, !VENTA_FLEXIBLE) !== null} onSeleccionar={(producto) => { agregarAlCarrito(producto) }}><AccionesUbicacionProducto producto={p} /></TarjetaProducto>)}</div>
    <CargarMasProductos visibles={listaVenta.visibles.length} total={listaVenta.total} onCargarMas={listaVenta.cargarMas} />
    {resultadosProveedoresVenta}

    </>}
    {carritoAbierto && (
      <div className="fl-cart-backdrop" onClick={cerrarCarrito} role="presentation">
        <div ref={panelCarritoRef} className="fl-cart-panel" onClick={(evento) => evento.stopPropagation()} onKeyDown={(evento) => { if (evento.key === 'Enter' && evento.target === evento.currentTarget && carrito.length > 0 && !procesandoCarritoActivo) { evento.preventDefault(); void solicitarFinalizarVenta() } }} role="dialog" aria-modal="true" aria-labelledby="titulo-carrito" tabIndex={-1}>
          <header className="fl-cart-header"><div><span>FAST LOOK</span><h2 id="titulo-carrito">Venta actual</h2><small>{resumirCarritoMixto(carrito).unidades} artículos</small></div><button type="button" onClick={cerrarCarrito} aria-label="Cerrar carrito"><X /></button></header>
          <div className="fl-cart-lines">
            {carrito.length === 0 && <div className="fl-cart-empty"><ShoppingCart /><strong>Tu ticket está vacío</strong><span>Agrega productos para comenzar la venta.</span></div>}
            {carrito.map((item) => { const id = claveLinea(item); const nombre = obtenerNombreLinea(item); const precio = obtenerPrecioLinea(item); const inventario = esLineaInventario(item); return <article key={id} className={`fl-cart-line${esLineaCatalogo(item) ? ' is-supplier' : ''}`}><div className="fl-cart-line-image">{inventario && item.producto.imagen_url ? <ImagenProducto src={item.producto.imagen_url} miniatura={item.producto.imagen_thumbnail_url} usarPrincipal={item.producto.usar_imagen_principal} alt="" /> : esLineaCatalogo(item) && item.imagenUrl ? <ImagenProducto src={item.imagenUrl} miniatura={item.imagenThumbnailUrl} alt="" /> : <ShoppingCart aria-hidden="true" />}</div><div className="fl-cart-line-copy"><strong title={nombre}>{nombre}</strong>{esLineaPersonalizada(item) || !VENTA_FLEXIBLE ? <span>${precio.toFixed(2)} c/u</span> : <label className="fl-cart-price">Precio unitario<input type="number" inputMode="decimal" min="0" step="0.01" disabled={procesandoCarritoActivo} value={precio} onChange={(e) => cambiarPrecioEnCarrito(id, Number(e.target.value))} /></label>}{!esLineaPersonalizada(item) && precioModificadoLinea(item) && <label className="fl-cart-price">Motivo del precio<select disabled={procesandoCarritoActivo} value={item.motivoPrecio || ''} onChange={(e) => cambiarMotivoEnCarrito(id, (e.target.value || undefined) as MotivoPrecio | undefined)} aria-invalid={!item.motivoPrecio}><option value="">Selecciona…</option>{MOTIVOS_PRECIO.map((m) => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}</select></label>}{!esLineaPersonalizada(item) && precioModificadoLinea(item) && <button type="button" className="fl-cart-propose" disabled={procesandoCarritoActivo} onClick={() => void proponerPrecioOficial(item)}>Proponer como precio oficial</button>}{esLineaCatalogo(item) && <small>Proveedor · Sin movimiento de inventario</small>}{inventario && Number(item.producto.stock) <= 0 && <small>Se venderá con existencia negativa</small>}<div className="fl-cart-quantity"><button type="button" disabled={procesandoCarritoActivo} onClick={() => disminuirCantidad(id)} aria-label={`Restar ${nombre}`}><Minus /></button><input type="number" min="1" disabled={procesandoCarritoActivo} value={item.cantidad} onChange={(e) => cambiarCantidad(id, Number(e.target.value))} aria-label={`Cantidad de ${nombre}`} /><button type="button" disabled={procesandoCarritoActivo} onClick={() => aumentarCantidad(id)} aria-label={`Sumar ${nombre}`}><Plus /></button></div></div><div className="fl-cart-line-end"><strong>${(precio * item.cantidad).toFixed(2)}</strong><button type="button" className="fl-cart-remove" disabled={procesandoCarritoActivo} onClick={() => eliminarDelCarrito(id)} aria-label={`Eliminar ${nombre}`}><Trash2 /></button></div></article> })}
          </div>
          <footer className="fl-cart-summary"><fieldset disabled={procesandoCarritoActivo}><legend>Método de pago</legend><div className="fl-cart-payments">{([{ valor: 'Efectivo', icono: Banknote }, { valor: 'Transferencia', icono: Landmark }, { valor: 'Tarjeta', icono: CreditCard }] as const).map(({ valor, icono: Icono }) => <button type="button" key={valor} className={metodoPago === valor ? 'is-selected' : ''} aria-pressed={metodoPago === valor} onClick={() => { abandonarIntentoVenta(); setMetodoPago(valor) }}><Icono /><span>{valor}</span></button>)}</div></fieldset><div className="fl-cart-total"><span>Total</span><strong>${totalCarrito.toFixed(2)}</strong>{usuarioRol === 'Admin' && <small>Ganancia estimada: ${gananciaCarrito.toFixed(2)}</small>}</div><button type="button" className="fl-cart-charge" onClick={() => void solicitarFinalizarVenta()} disabled={procesandoCarritoActivo || carrito.length === 0}>{procesandoCarritoActivo ? 'Guardando venta…' : `Cobrar $${totalCarrito.toFixed(2)}`}</button><div className="fl-cart-secondary"><button type="button" className="fl-cart-send-cashbox" onClick={() => void enviarACajaPrincipal()} disabled={procesandoCarritoActivo || carrito.length === 0} title="Deja el carrito pendiente en la computadora principal para que allí se cobre e imprima">Enviar a caja principal</button><button type="button" onClick={enviarWhatsApp} disabled={procesandoCarritoActivo || carrito.length === 0}>Enviar por WhatsApp</button><button type="button" className="is-danger" onClick={cancelarTicket} disabled={procesandoCarritoActivo || carrito.length === 0}>Cancelar ticket</button></div></footer>
        </div>
      </div>
    )}
    {ventaCerrarId && estadoVentas.ventas.find((venta) => venta.id === ventaCerrarId)?.carrito.length ? <div className="fl-pending-close-backdrop" role="presentation"><section className="fl-pending-close-dialog" role="alertdialog" aria-modal="true" aria-labelledby="titulo-cerrar-venta"><h2 id="titulo-cerrar-venta">Esta venta tiene productos pendientes</h2><p>Si la descartas se eliminarán sus productos y cantidades de este dispositivo.</p><div><button type="button" onClick={() => setVentaCerrarId(null)}>Seguir atendiendo</button><button type="button" className="is-danger" onClick={descartarVentaPendiente}>Descartar venta</button></div></section></div> : null}
  </section>
)}

        {tab === 'inventario' && (
          <>
            {VENTA_FLEXIBLE && usuarioRol === 'Admin' && <SugerenciasPrecio onAprobado={() => fetchProductos()} />}
            {VENTA_FLEXIBLE && usuarioRol === 'Admin' && <PropuestasPrecio onAprobado={() => fetchProductos()} />}
            <div ref={formRef} className="fl-inventory-form-card" tabIndex={-1}>
              <div className="fl-inventory-form-header">
                <button
                  type="button"
                  className="fl-inventory-form-toggle"
                  onClick={() => formularioInventarioAbierto ? solicitarCerrarFormularioInventario() : abrirFormularioInventario()}
                  aria-expanded={formularioInventarioAbierto}
                  aria-controls="formulario-inventario-contenido"
                >
                  <span>
                    <strong>Agregar o editar producto</strong>
                    <small>{form.id ? 'Editando producto' : formularioInventarioAbierto ? 'Completa los datos del producto' : 'Formulario minimizado'}</small>
                  </span>
                  {formularioInventarioAbierto
                    ? <ChevronUp size={22} aria-hidden="true" />
                    : <ChevronDown size={22} aria-hidden="true" />}
                </button>
                {!formularioInventarioAbierto && (
                  <button type="button" className="fl-inventory-new-button" onClick={abrirFormularioInventario}>
                    <Plus size={18} aria-hidden="true" />
                    Nuevo producto
                  </button>
                )}
              </div>

              {formularioInventarioAbierto && (
                <div id="formulario-inventario-contenido" className="fl-inventory-form-content">
                  <h2>{form.id ? 'Editar producto' : 'Nuevo producto'}</h2>

              {usuarioRol !== 'Admin' && (
                <div style={styles.alert}>Estás en modo vendedor. No puedes editar inventario.</div>
              )}

            <div className="fl-product-code-summary"><Hash size={16} aria-hidden="true" /><span>Código: <strong>{form.codigo || (generandoCodigo ? 'Generando…' : 'Pendiente')}</strong></span>{mensajeCodigo && <small className={`is-${estadoCodigo}`}>{mensajeCodigo}</small>}</div>
            <div className="fl-product-main-grid">
              <label><span>Nombre</span><input ref={primerCampoInventarioRef} style={styles.input} placeholder="Nombre" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} /></label>
              <label className="fl-producto-tipo"><span>Tipo de producto</span><input type="search" className="fl-producto-tipo-buscar" value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value)} placeholder="Buscar tipo (bujías, baterias…)" aria-label="Buscar tipo de producto" /><select style={styles.input} value={form.tipo} onChange={(e) => { setForm({ ...form, tipo: e.target.value }); setTipoModificadoManualmente(true); if (e.target.value !== 'OTROS') setTipoPersonalizado('') }}>{(() => { const opciones = filtrarTiposProducto(tiposProducto, filtroTipo, form.tipo || null); const placeholder = !filtroTipo.trim() || opciones.length > (form.tipo ? 1 : 0) ? 'Selecciona un tipo' : 'Sin coincidencias; usa «OTROS» para dar de alta'; return <><option value="">{placeholder}</option>{opciones.map((tipo) => <option key={tipo} value={tipo}>{tipo}</option>)}</> })()}</select>{filtroTipo.trim() && <small className="fl-producto-tipo-conteo">{filtrarTiposProducto(tiposProducto, filtroTipo).length} de {tiposProducto.length} coinciden</small>}</label>
              <label><span>Precio de venta</span><input style={styles.input} placeholder="Precio de venta" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} /></label>
              <label><span>Stock</span><input style={styles.input} placeholder="Stock" value={form.stock} disabled={Boolean(form.id)} title={form.id ? 'Usa "Añadir stock" o "Cambiar stock a…" para modificar existencias.' : undefined} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></label>
              <div className="fl-product-photo-field"><span>Foto</span><SelectorImagen imagenUrl={form.imagen_url} deshabilitado={subiendoImagen} onSeleccionar={subirImagenProducto} onEliminar={() => setForm((actual) => ({ ...actual, imagen_url: '', imagen_thumbnail_url: '', usar_imagen_principal: false }))} />{subiendoImagen && <div className="fl-image-notice" role="status">{faseImagen}</div>}{notificacionImagen && <div className={`fl-image-notice is-${notificacionImagen.tipo}`} role="status">{notificacionImagen.mensaje}</div>}</div>
              {usuarioRol === 'Admin' && columnaFuenteImagen && form.id && form.imagen_url && form.imagen_thumbnail_url && <fieldset className="fl-image-source-picker"><legend>Imagen para tarjetas</legend><div><label><input type="radio" name="fuente-producto" checked={!form.usar_imagen_principal} onChange={() => setForm({ ...form, usar_imagen_principal: false })} /><span>Miniatura</span><span className="fl-image-source-preview"><ImagenProducto src={form.imagen_thumbnail_url} alt="Vista previa de la miniatura" /></span></label><label><input type="radio" name="fuente-producto" checked={Boolean(form.usar_imagen_principal)} onChange={() => setForm({ ...form, usar_imagen_principal: true })} /><span>Imagen principal</span><span className="fl-image-source-preview"><ImagenProducto src={form.imagen_url} alt="Vista previa de la imagen principal" /></span></label></div><small>Elige la principal si la miniatura existente está recortada.</small></fieldset>}
            </div>

            <section className={`fl-product-details ${detallesProductoAbiertos ? 'is-open' : ''}`}>
              <button type="button" className="fl-product-details-toggle" aria-expanded={detallesProductoAbiertos} aria-controls="detalles-producto-contenido" onClick={() => setDetallesProductoAbiertos((abiertos) => !abiertos)}><span>Detalles</span>{detallesProductoAbiertos ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}</button>
              {detallesProductoAbiertos && <div id="detalles-producto-contenido" className="fl-product-details-content">
                <section className="fl-product-code-box">
                  <div className="fl-product-code-heading"><span><Hash size={19} aria-hidden="true" /><strong>Código del producto</strong></span><label><input type="checkbox" role="switch" aria-label="Generar código automáticamente" checked={!form.id && generarCodigoAutomatico} disabled={Boolean(form.id)} onChange={(e) => { const activo = e.target.checked; setGenerarCodigoAutomatico(activo); setEstadoCodigo('idle'); setMensajeCodigo(''); if (activo) void generarCodigoInventario() }} />Generar automáticamente</label></div>
                  <input style={styles.input} placeholder="Código" value={form.codigo} disabled={!form.id && generarCodigoAutomatico} onChange={(e) => { setForm({ ...form, codigo: e.target.value.toUpperCase() }); setEstadoCodigo('idle'); setMensajeCodigo('') }} onBlur={() => void validarCodigoManual()} />
                  {!generarCodigoAutomatico && !form.id && <small className="fl-product-code-help">Puedes utilizar un código propio o del proveedor.</small>}
                  {form.id && <small className="fl-product-code-warning"><AlertTriangle size={15} aria-hidden="true" />Cambiar el código puede afectar búsquedas e historial.</small>}
                  {generarCodigoAutomatico && !form.id && <button type="button" className="fl-product-code-regenerate" onClick={() => void generarCodigoInventario()} disabled={generandoCodigo}><RefreshCw size={16} aria-hidden="true" />{generandoCodigo ? 'Generando código…' : 'Regenerar'}</button>}
                  {mensajeCodigo && <p className={`fl-product-code-status is-${estadoCodigo}`} role="status">{estadoCodigo === 'disponible' || estadoCodigo === 'regenerado' ? <CheckCircle size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}{mensajeCodigo}</p>}
                </section>
                {form.tipo === 'OTROS' && <label><span>Nuevo tipo</span><input style={styles.input} value={tipoPersonalizado} onChange={(e) => setTipoPersonalizado(e.target.value.toLocaleUpperCase('es-MX'))} placeholder="Nuevo tipo de producto" /></label>}
                <label><span>Costo / precio de compra</span><input style={styles.input} placeholder="Costo / precio de compra" value={form.costo} onChange={(e) => setForm({ ...form, costo: e.target.value })} /></label>
                <label><span>Stock mínimo</span><input style={styles.input} placeholder="Stock mínimo" value={form.stock_minimo} onChange={(e) => setForm({ ...form, stock_minimo: e.target.value })} /></label>
                <label><span>Ubicación</span><input style={styles.input} placeholder="Ubicación" value={form.ubicacion} onChange={(e) => setForm({ ...form, ubicacion: e.target.value })} /></label>
                <label><span>Proveedor</span><input style={styles.input} placeholder="Proveedor" value={form.proveedor} onChange={(e) => setForm({ ...form, proveedor: e.target.value })} /></label>
                  <label className="is-wide"><span>URL de imagen</span><input style={styles.input} placeholder="URL de imagen" value={form.imagen_url} onChange={(e) => setForm({ ...form, imagen_url: e.target.value, imagen_thumbnail_url: '', usar_imagen_principal: false })} /></label>
              </div>}
            </section>

            <button style={styles.bigButton} onClick={guardarProducto} disabled={guardandoProducto || subiendoImagen}>
              {guardandoProducto ? (form.id ? 'Actualizando…' : 'Guardando…') : (form.id ? 'Guardar cambios' : 'Agregar producto')}
            </button>
            {guardandoProducto && <div className="fl-image-notice" role="status">Guardando producto…</div>}

              <button style={styles.grayButton} onClick={limpiarFormulario} disabled={guardandoProducto || subiendoImagen}>
                Cancelar
              </button>
                </div>
              )}
            </div>

            {confirmarCierreInventario && (
              <div className="fl-confirm-backdrop" role="presentation">
                <section className="fl-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="titulo-cierre-inventario" aria-describedby="mensaje-cierre-inventario">
                  <h2 id="titulo-cierre-inventario">Cambios sin guardar</h2>
                  <p id="mensaje-cierre-inventario">Hay cambios sin guardar. ¿Deseas cerrar el formulario?</p>
                  <div className="fl-confirm-actions">
                    <button type="button" className="fl-confirm-danger" onClick={limpiarFormulario}>Cerrar sin guardar</button>
                    <button type="button" className="fl-confirm-secondary" onClick={() => setConfirmarCierreInventario(false)}>Continuar editando</button>
                  </div>
                </section>
              </div>
            )}

            {usuarioRol === 'Admin' && <HerramientasCodigosBarras
              productos={productosActivos}
              onActualizar={() => fetchProductos(true)}
              onImprimirTermica={esDesktopPOS ? setEtiquetasProductos : undefined}
            />}

                        <h3>Productos registrados</h3>

            <div className="fl-scanner-actions"><button type="button" onClick={(evento) => abrirScanner('inventario', evento.currentTarget)}><ScanLine size={18} />Escanear</button><button type="button" className="fl-inventario-refresh" onClick={() => void actualizarProductosInventario()} disabled={actualizandoProductos} aria-label="Actualizar productos"><RefreshCw size={18} className={actualizandoProductos ? 'fl-inventario-refresh-spinning' : undefined} aria-hidden="true" />{actualizandoProductos ? 'Actualizando…' : 'Actualizar productos'}</button></div>

            <FiltrosProductos
              contexto="inventario"
              productos={productosActivos}
              busqueda={busquedaInventario}
              filtros={filtrosInventario}
              totalResultados={productosInventarioFiltrados.length}
              esAdmin={usuarioRol === 'Admin'}
              onBusqueda={(valor) => { setProductoEscaneadoInventarioId(null); setBusquedaInventario(valor) }}
              onFiltros={(valor) => { setProductoEscaneadoInventarioId(null); setFiltrosInventario(valor) }}
              onEnter={() => manejarCodigoDetectado(busquedaInventario, 'inventario')}
              escanerFoto={<BotonEscanerFoto productos={productosActivos} onElegir={(valor) => { setProductoEscaneadoInventarioId(null); setBusquedaInventario(valor) }} />}
            />

            <div className="fl-product-grid">{listaInventario.visibles.map((p) => (
            <TarjetaProducto key={p.id} producto={p} mostrarCodigo onImprimirEtiqueta={esDesktopPOS ? (producto) => setEtiquetasProductos([producto]) : undefined}>
                <div className="fl-inventory-card-data">{usuarioRol === 'Admin' && <span><b>Costo:</b> ${p.costo || 0}</span>}<span><b>Stock mínimo:</b> {p.stock_minimo || 5}</span></div>
                {esDesktopPOS && <button type="button" className="fl-label-print-button" onClick={() => setEtiquetasProductos([p])}><Printer size={16} aria-hidden="true" />Imprimir etiqueta</button>}
                {usuarioRol === 'Admin' && <details className="fl-inventory-actions">
                  <summary aria-label={`Acciones para ${p.nombre}`}><MoreVertical size={20} />Acciones</summary>
                  <div>
                    <button type="button" onClick={(evento) => { evento.currentTarget.closest('details')?.removeAttribute('open'); editarProducto(p) }}><Edit3 size={16} />Editar</button>
                    <button type="button" onClick={(evento) => {
                      evento.currentTarget.closest('details')?.removeAttribute('open')
                      const cantidad = Number(prompt('¿Cuántas piezas entraron?'))
                      if (!isNaN(cantidad)) void entradaStock(p, cantidad)
                    }}><PackagePlus size={16} />Añadir stock</button>
                    <button type="button" onClick={(evento) => { evento.currentTarget.closest('details')?.removeAttribute('open'); setProductoCambioStock(p) }}><SlidersHorizontal size={16} />Cambiar stock a…</button>
                    <button type="button" onClick={(evento) => { evento.currentTarget.closest('details')?.removeAttribute('open'); setProductoCodigoBarras(p) }}><Barcode size={16} />Asignar / cambiar código de barras</button>
                    <button type="button" className="is-danger" onClick={(evento) => { evento.currentTarget.closest('details')?.removeAttribute('open'); setProductoEliminar(p) }}><Trash2 size={16} />Eliminar producto</button>
                  </div>
                </details>}
            </TarjetaProducto>
            ))}</div>
            <CargarMasProductos visibles={listaInventario.visibles.length} total={listaInventario.total} onCargarMas={listaInventario.cargarMas} />

            {usuarioRol === 'Admin' && productoCambioStock && <CambiarStockDialog
              producto={productoCambioStock}
              onCerrar={() => setProductoCambioStock(null)}
              onRefrescar={async () => { await Promise.all([fetchProductos(true), fetchMovimientos()]) }}
            />}
            {usuarioRol === 'Admin' && productoCodigoBarras && <CodigoBarrasDialog
              producto={productoCodigoBarras}
              productos={productos}
              onCerrar={() => setProductoCodigoBarras(null)}
              onActualizado={() => fetchProductos(true)}
            />}
            {usuarioRol === 'Admin' && productoEliminar && <EliminarProductoDialog
              producto={productoEliminar}
              onCancelar={() => setProductoEliminar(null)}
              onRefrescar={() => fetchProductos(true)}
              onArchivado={async () => {
                setProductos((actuales) => actuales.map((producto) => producto.id === productoEliminar.id ? { ...producto, archivado: true } : producto))
                setProductoEliminar(null)
                setNotificacionOperacion({ tipo: 'ok', mensaje: 'Producto eliminado correctamente.' })
                await fetchProductos(true).catch(() => setNotificacionOperacion({ tipo: 'error', mensaje: 'El producto fue eliminado, pero no fue posible refrescar el inventario.' }))
              }}
            />}
          </>
        )}

        {tab === 'corte' && puedeAccederCorteCaja(perfilUsuario.correo) && (
          <CorteCajaDashboard key={revisionVentaVoz} />
        )}
        {tab === 'corte' && !puedeAccederCorteCaja(perfilUsuario.correo) && (
          <div style={styles.alert} role="alert">No tienes permiso para acceder a Corte de caja.</div>
        )}

        {tab === 'stock' && (
          <StockBajo
            productosBajoStock={productosBajoStock}
            styles={styles}
          />
        )}

        {tab === 'cascos' && (
          <CatalogoCascos
            productos={productos}
            rol={usuarioRol}
            error={errorProductos}
            onReintentar={async () => { await fetchProductos(true) }}
            onProductoActualizado={(producto) => setProductos((actuales) => actuales.some((item) => item.id === producto.id) ? actuales.map((item) => item.id === producto.id ? producto : item) : [...actuales, producto])}
            onProductoEliminado={(productoId) => setProductos((actuales) => actuales.filter((producto) => producto.id !== productoId))}
            onVender={(producto) => agregarAlCarrito(producto, false)}
            onIrAVenta={() => setTab('venta')}
          />
        )}

        {tab === 'ia' && (
          <AsistenteInventario
            usuarioRol={usuarioRol}
            onInventarioActualizado={async () => {
              await Promise.all([fetchProductos(), fetchMovimientos()])
            }}
          />
        )}

        {tab === 'clientes' && (
          <Clientes
            clientesFiltrados={clientesFiltrados}
            clientes={clientes}
            movimientosClientes={movimientosClientes}
            busquedaClientes={busquedaClientes}
            formCliente={formCliente}
            guardarCliente={guardarCliente}
            limpiarCliente={limpiarCliente}
            agregarDeudaCliente={agregarDeudaCliente}
            abonarCliente={abonarCliente}
            liquidarCliente={liquidarCliente}
            operacionAbono={operacionAbono}
            abrirWhatsAppCliente={abrirWhatsAppCliente}
            editarCliente={editarCliente}
            eliminarClienteSinRegistro={eliminarClienteSinRegistro}
            setBusquedaClientes={setBusquedaClientes}
            setFormCliente={setFormCliente}
            obtenerFechaLocal={obtenerFechaLocal}
            styles={styles}
          />
)}

        {tab === 'proveedores' && (
          <Proveedores
            formProveedor={formProveedor}
            setFormProveedor={setFormProveedor}
            proveedores={proveedores}
            guardarProveedor={guardarProveedor}
            limpiarProveedor={limpiarProveedor}
            editarProveedor={editarProveedor}
            abrirWhatsAppProveedor={abrirWhatsAppProveedor}
            styles={styles}
          />
        )}

        {tab === 'compras' && (
          <ListaCompras
            cantidadCompra={cantidadCompra}
            setCantidadCompra={setCantidadCompra}
            comprasPorProveedor={comprasPorProveedorConCantidad}
            enviarPedidoProveedor={enviarPedidoProveedor}
            styles={styles}
          />
        )}

        {tab === 'movimientos' && (
          <Movimientos
            movimientos={movimientos}
            onGenerarTicket={generarTicketPorId}
            onReimprimirTicket={reimprimirTicketPorId}
            permitirReimpresion={esDesktopPOS}
          />
        )}

        {tab === 'dashboard' && <Dashboard />}
        {tab === 'check-in' && <CheckIn />}
        {tab === 'cajas-tianguis' && <PreparacionCajasTianguis />}
        {tab === 'ubicaciones' && <LocalizacionFastLook productos={productos} onAgregar={(producto) => agregarAlCarrito(producto, false)} onIrAVenta={() => setTab('venta')} ubicacionInicial={ubicacionQr} solicitudProducto={ubicarProducto} abrirTareas={abrirTareasUbicaciones} onTareasAbiertas={() => setAbrirTareasUbicaciones(false)} />}
        {tab === 'captura' && <ModoCapturaRapida
          perfilUsuario={perfilUsuario}
          usuarioRol={usuarioRol}
          productosActivos={productosActivos}
          productosPorCodigoBarras={productosPorCodigoBarras}
          productosPorClave={productosPorClave}
          supabase={supabase}
          esDesktopPOS={esDesktopPOS}
          onEditarProducto={editarProducto}
          onRegistrarManual={registrarManualDesdeCaptura}
          onCrearDesdeCatalogo={crearProductoDesdeCatalogo}
          onImprimirTermica={esDesktopPOS ? setEtiquetasProductos : undefined}
          onGenerarCodigoSugerido={() => generarCodigoProductoDisponible(supabase)}
        />}
        {tab === 'entregas-proximas' && <EntregasProximas />}
        {tab === 'usuarios' && <GestionUsuarios />}
        {tab === 'productos-personalizados' && usuarioRol === 'Admin' && <CalculadorasPersonalizadas onAgregar={agregarPersonalizado} />}
        {VENTA_FLEXIBLE && tab === 'catalogo-proveedores' && <CatalogoProveedores onAgregar={agregarCatalogoAlCarrito} ventaHabilitada />}
        {tab === 'interphone' && <Interphone usuarioId={perfilUsuario.id} usuarioNombre={perfilUsuario.nombre} usuarioRol={usuarioRol} />}
        {tab === 'faltantes' && <Faltantes />}
        {tab === 'pos-config' && usuarioRol === 'Admin' && esDesktopPOS && <ConfiguracionPOS />}
      </main>
      {esDesktopPOS && etiquetasProductos && <DialogoEtiquetasTermicas productos={etiquetasProductos} onCerrar={() => setEtiquetasProductos(null)} />}
      <ScannerCodigoBarras
        abierto={scannerContexto !== null}
        continuo={scannerContexto === 'venta' && scannerContinuo}
        onDetect={(codigo) => scannerContexto ? manejarCodigoDetectado(codigo, scannerContexto) : undefined}
        onCerrar={cerrarScanner}
      />
      <LoadingOverlay visible={Boolean(operacionAbono)} titulo="Registrando abono…" detalle="Actualizando el cliente y registrando el movimiento en Corte." />
      <VentaVozGlobal onActualizar={async () => {
        await Promise.allSettled([fetchVentas(true), fetchMovimientos(), ...(puedeAccederCorteCaja(perfilUsuario.correo) ? [fetchCortes(true)] : [])])
        setRevisionVentaVoz((actual) => actual + 1)
      }} />
      {esDesktopPOS && cobroEfectivoPOS && <CobroEfectivoDesktop total={cobroEfectivoPOS.total} onCancelar={() => setCobroEfectivoPOS(null)} onCobrar={async (recibido) => cobroEfectivoPOS.ventaId === estadoVentasRef.current.activaId && finalizarVenta('Efectivo', recibido)} />}
      {esDesktopPOS && ticketPOS && <ConfirmarImpresionDesktop ticket={ticketPOS} onCerrar={() => setTicketPOS(null)} />}
      {notificacionOperacion && <div className={`fl-operation-toast is-${notificacionOperacion.tipo}`} role="status"><span>{notificacionOperacion.mensaje}</span><button type="button" aria-label="Cerrar notificación" onClick={() => setNotificacionOperacion(null)}><X size={17} /></button></div>}
    </Navegacion>
  )
}

const styles: any = {
  page: { minHeight: '100vh', backgroundColor: '#ffffff', color: '#111', fontFamily: 'inherit' },
  header: { backgroundColor: '#000', color: '#fff', padding: 20, borderBottom: '5px solid var(--fl-red)' },
  logo: { margin: 0, color: '#fff', letterSpacing: 2 },
  subtitle: { margin: 0, color: '#ddd' },
  roleSelect: { marginTop: 10, padding: 8, borderRadius: 6 },
  nav: { display: 'flex', overflowX: 'auto', gap: 8, padding: 10, backgroundColor: '#111' },
  navBtn: { backgroundColor: '#fff', color: '#000', border: '1px solid var(--fl-red)', padding: '10px 14px', borderRadius: 6, whiteSpace: 'nowrap' },
  activeBtn: { backgroundColor: 'var(--fl-red)', color: '#fff', border: '1px solid var(--fl-red)', padding: '10px 14px', borderRadius: 6, whiteSpace: 'nowrap' },
  main: { padding: 16, maxWidth: 1200, margin: '0 auto' },
  input: { width: '100%', padding: 12, marginBottom: 12, border: '1px solid #999', borderRadius: 6, fontSize: 16 },
  card: { border: '1px solid #111', borderLeft: '6px solid var(--fl-red)', borderRadius: 8, padding: 14, marginBottom: 12, backgroundColor: '#fff' },
  redButton: { backgroundColor: 'var(--fl-red)', color: '#fff', border: 'none', borderRadius: 6, padding: 10, width: '100%', cursor: 'pointer', marginBottom: 8 },
  blackButton: { backgroundColor: '#000', color: '#fff', border: 'none', borderRadius: 6, padding: 10, width: '100%', cursor: 'pointer', marginBottom: 8 },
  grayButton: { backgroundColor: '#555', color: '#fff', border: 'none', borderRadius: 6, padding: 10, width: '100%', cursor: 'pointer', marginBottom: 8 },
  bigButton: { backgroundColor: 'var(--fl-red)', color: '#fff', border: 'none', borderRadius: 8, padding: 14, width: '100%', fontSize: 17, fontWeight: 'bold', cursor: 'pointer', marginBottom: 8 },
  ticketItem: { backgroundColor: '#f4f4f4', border: '1px solid #ccc', borderRadius: 8, padding: 12, marginBottom: 10 },
  ticketBox: { backgroundColor: '#111', color: '#fff', padding: 15, borderRadius: 8, marginBottom: 10 },
  qtyRow: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 },
  qtyBtn: { width: 40, height: 40, backgroundColor: 'var(--fl-red)', color: '#fff', border: 'none', borderRadius: 6, fontSize: 20 },
  qtyInput: { width: 80, padding: 10, textAlign: 'center' },
  image: { width: '100%', maxHeight: 180, objectFit: 'contain', marginBottom: 10, borderRadius: 8, backgroundColor: '#f1f1f1' },
  alert: { backgroundColor: 'var(--fl-red-soft)', border: '1px solid var(--fl-red)', color: 'var(--fl-red-dark)', padding: 12, borderRadius: 8, marginBottom: 12 },

  loginPage: {
    minHeight: '100vh',
    backgroundColor: '#111',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },

  loginBox: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 24,
    borderTop: '6px solid var(--fl-red)',
  },

  logoLogin: {
    margin: 0,
    color: 'var(--fl-red)',
    letterSpacing: 2,
    textAlign: 'center',
  },

  loginSubtitle: {
    textAlign: 'center',
    marginBottom: 20,
    color: '#555',
  },

  userBox: {
    marginTop: 10,
    display: 'flex',
    gap: 10,
    alignItems: 'center',
    flexWrap: 'wrap',
  },

  userText: {
    margin: 0,
    color: '#fff',
  },

  logoutButton: {
    backgroundColor: 'var(--fl-red)',
    color: '#fff',
    border: 'none',
    borderRadius: 6,
    padding: '8px 12px',
    cursor: 'pointer',
  },


  loadingPage: {
    minHeight: '100vh',
    backgroundColor: '#111',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },

  loadingLogo: {
    width: 120,
    height: 120,
    objectFit: 'contain',
    borderRadius: '50%',
    animation: 'girarLogo 1.4s linear infinite',
    marginBottom: 18,
  },

  loadingTitle: {
    color: '#fff',
    letterSpacing: 2,
    margin: 0,
  },

  loadingText: {
    color: '#ccc',
    marginTop: 8,
  },
  ventaLayout: {
  display: 'grid',
  gridTemplateColumns: '1fr 360px',
  gap: 16,
  alignItems: 'start',
},

productosVenta: {
  minWidth: 0,
},

'@media (max-width: 800px)': {
  ventaLayout: {
    gridTemplateColumns: '1fr',
  },
},
deudaBox: {
  backgroundColor: 'var(--fl-red-soft)',
  border: '1px solid var(--fl-red)',
  color: 'var(--fl-red-dark)',
  padding: 12,
  borderRadius: 8,
  marginBottom: 12,
},

sinDeudaBox: {
  backgroundColor: '#e9ffe5',
  border: '1px solid #198754',
  color: '#146c43',
  padding: 12,
  borderRadius: 8,
  marginBottom: 12,
},
}
