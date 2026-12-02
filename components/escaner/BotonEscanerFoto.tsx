'use client'

import { AlertTriangle, Camera, CheckCircle2, ImageUp, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { detenerMediaStream } from '@/utils/codigoBarras'
import { coincidenciasLocales, extraerClaves, tipoCoincidencia, type ClaveDetectada, type CodigosProducto, type TipoCoincidencia } from '@/utils/escaneoClaves'
import { buscarCatalogoVenta } from '@/utils/catalogoVenta'

type ArticuloLocal = CodigosProducto & { id: string; nombre: string }
interface Coincidencia { clave: string; real: string; nombre: string; fuente: string; tipo: TipoCoincidencia; leida: string }
type Estado = { fase: 'inicio' } | { fase: 'camara' } | { fase: 'procesando'; etapa: string } | { fase: 'resultados'; claves: ClaveDetectada[]; coincidencias: Coincidencia[]; aviso: string } | { fase: 'error'; mensaje: string }

const mensajeCamara = (error: unknown) => {
  const nombre = error instanceof DOMException ? error.name : ''
  if (nombre === 'NotAllowedError') return 'Permiso de cámara denegado. Autorízalo en el navegador o usa «Elegir imagen».'
  if (nombre === 'NotFoundError') return 'No se encontró una cámara. Usa «Elegir imagen».'
  if (nombre === 'NotReadableError') return 'La cámara está en uso por otra aplicación.'
  return 'Cámara no disponible. Usa «Elegir imagen».'
}

/** Botón de cámara para cualquier buscador de productos. Lee códigos de barras y claves impresas de una foto tomada o
 *  elegida, muestra las coincidencias (exactas primero; aproximadas como sugerencia) y entrega al buscador la clave que el
 *  usuario elija. Nunca agrega al carrito ni guarda la imagen. */
export default function BotonEscanerFoto({ productos = [], incluirProveedores = false, onElegir, etiqueta = 'Foto' }: {
  productos?: readonly ArticuloLocal[]
  incluirProveedores?: boolean
  onElegir: (valor: string) => void
  etiqueta?: string
}) {
  const [abierto, setAbierto] = useState(false)
  const [estado, setEstado] = useState<Estado>({ fase: 'inicio' })
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const archivoRef = useRef<HTMLInputElement>(null)
  const capturaRef = useRef<HTMLInputElement>(null)
  const botonRef = useRef<HTMLButtonElement>(null)
  const vigenteRef = useRef(0)

  const apagarCamara = () => { detenerMediaStream(streamRef.current); streamRef.current = null }
  const cerrar = () => { vigenteRef.current++; apagarCamara(); setAbierto(false); setEstado({ fase: 'inicio' }); requestAnimationFrame(() => botonRef.current?.focus()) }
  useEffect(() => () => apagarCamara(), [])
  useEffect(() => {
    if (!abierto) return
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })

  // El permiso se pide aquí, sólo al pulsar «Tomar foto». Sin getUserMedia (o sin HTTPS) se usa la cámara del sistema.
  const tomarFoto = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { capturaRef.current?.click(); return }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
      streamRef.current = stream
      setEstado({ fase: 'camara' })
      requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play().catch(() => undefined) } })
    } catch (error) { setEstado({ fase: 'error', mensaje: mensajeCamara(error) }) }
  }

  const capturar = () => {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth; canvas.height = video.videoHeight
    canvas.getContext('2d')!.drawImage(video, 0, 0)
    apagarCamara()
    canvas.toBlob((blob) => { if (blob) void procesar(blob) }, 'image/jpeg', 0.92)
  }

  const procesar = async (imagen: Blob) => {
    const turno = ++vigenteRef.current
    const sigue = () => turno === vigenteRef.current
    setEstado({ fase: 'procesando', etapa: 'Preparando imagen…' })
    try {
      const { imagenACanvas, leerCodigosBarras, leerTexto } = await import('@/utils/lectorFoto')
      const canvas = await imagenACanvas(imagen)
      if (!sigue()) return
      setEstado({ fase: 'procesando', etapa: 'Buscando códigos de barras…' })
      const barras = await leerCodigosBarras(canvas).catch(() => [] as string[])
      if (!sigue()) return
      setEstado({ fase: 'procesando', etapa: 'Leyendo claves y texto… (la primera vez descarga el lector)' })
      let texto = '', aviso = ''
      try { texto = await leerTexto(canvas) } catch (e) { aviso = e instanceof Error ? e.message : 'No se pudo leer el texto.' }
      if (!sigue()) return
      const claves = extraerClaves(texto, barras)
      if (!claves.length) { setEstado({ fase: 'error', mensaje: aviso || 'No se encontró ningún código ni clave legible. Acerca la cámara, evita reflejos y que la etiqueta quede enfocada.' }); return }
      setEstado({ fase: 'procesando', etapa: 'Buscando coincidencias…' })
      const coincidencias: Coincidencia[] = coincidenciasLocales(productos, claves).map(({ articulo, clave, tipo }) => ({ clave: articulo.id, real: articulo.codigo || articulo.codigo_barras || clave.valor, nombre: articulo.nombre, fuente: 'Inventario FAST LOOK', tipo, leida: clave.valor }))
      const codigos = claves.filter((c) => c.origen !== 'texto').map((c) => c.valor)
      if (incluirProveedores && codigos.length) {
        try {
          const { productos: externos } = await buscarCatalogoVenta(supabase, { codigos, limite: 20 })
          for (const p of externos) {
            const leida = claves.find((c) => tipoCoincidencia(c.valor, { codigo: p.codigo_original, codigo_barras: p.codigo_barras }))
            coincidencias.push({ clave: p.id, real: p.codigo_original, nombre: p.nombre, fuente: `Proveedor ${p.proveedor_nombre}`, tipo: p.coincidencia === 'EXACTA' ? 'exacta' : 'aproximada', leida: leida?.valor ?? p.codigo_original })
          }
        } catch (e) { aviso = [aviso, e instanceof Error ? e.message : ''].filter(Boolean).join(' ') }
      }
      if (!sigue()) return
      coincidencias.sort((a, b) => Number(a.tipo === 'aproximada') - Number(b.tipo === 'aproximada'))
      setEstado({ fase: 'resultados', claves, coincidencias, aviso })
    } catch { if (sigue()) setEstado({ fase: 'error', mensaje: 'No se pudo procesar la imagen. Intenta con otra fotografía.' }) }
  }

  const elegirArchivo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''  // permite elegir la misma imagen otra vez
    if (archivo) void procesar(archivo)
  }
  const elegir = (valor: string) => { onElegir(valor); cerrar() }

  return <>
    <button ref={botonRef} type="button" className="fl-photo-scan-button" onClick={() => setAbierto(true)} aria-label="Buscar por fotografía" title="Buscar por fotografía (código de barras o clave impresa)"><Camera size={18} aria-hidden="true" /><span className="fl-photo-scan-label">{etiqueta}</span></button>
    {abierto && <div className="fl-scanner-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) cerrar() }}>
      <section className="fl-scanner fl-photo-scan" role="dialog" aria-modal="true" aria-labelledby="titulo-escaner-foto">
        <header><div><span>FOTOGRAFÍA</span><h2 id="titulo-escaner-foto">Buscar por foto</h2></div><button type="button" aria-label="Cerrar" onClick={cerrar}><X /></button></header>
        <input ref={archivoRef} type="file" accept="image/*" hidden onChange={elegirArchivo} />
        <input ref={capturaRef} type="file" accept="image/*" capture="environment" hidden onChange={elegirArchivo} />

        {estado.fase === 'camara' && <div className="fl-scanner-preview"><video ref={videoRef} muted playsInline aria-label="Vista previa de la cámara" /></div>}
        {estado.fase === 'procesando' && <p className="fl-photo-scan-status" role="status"><RefreshCw className="is-spinning" />{estado.etapa}</p>}
        {estado.fase === 'error' && <p className="fl-photo-scan-status is-error" role="alert"><AlertTriangle />{estado.mensaje}</p>}
        {estado.fase === 'inicio' && <p className="fl-photo-scan-help">Fotografía la etiqueta o el empaque: se leen códigos de barras y claves impresas. La imagen se procesa en este dispositivo y no se guarda.</p>}
        {estado.fase === 'resultados' && <div className="fl-photo-scan-results">
          {estado.aviso && <p className="fl-photo-scan-status is-warning" role="status"><AlertTriangle />{estado.aviso}</p>}
          <h3>Coincidencias</h3>
          {estado.coincidencias.length === 0 ? <p className="fl-photo-scan-help">Ninguna clave coincide con un código registrado. Elige abajo una clave detectada para buscarla.</p>
            : <ul>{estado.coincidencias.map((c) => <li key={`${c.fuente}:${c.clave}`}><button type="button" className={`fl-photo-scan-match is-${c.tipo}`} onClick={() => elegir(c.real)}>
              <span>{c.tipo === 'exacta' ? <><CheckCircle2 size={15} />Coincidencia exacta</> : <><AlertTriangle size={15} />Sugerencia aproximada · verifica</>}</span>
              <strong>{c.nombre}</strong><small>{c.fuente} · Código {c.real}{c.tipo === 'aproximada' ? ` · leído «${c.leida}»` : ''}</small></button></li>)}</ul>}
          <h3>Claves detectadas</h3>
          <div className="fl-photo-scan-keys">{estado.claves.map((c) => <button type="button" key={c.clave} onClick={() => elegir(c.valor)} title="Buscar este valor"><Search size={14} />{c.valor}<small>{c.origen === 'barcode' ? 'Código de barras' : c.origen === 'ocr' ? 'Clave impresa' : 'Texto'}</small></button>)}</div>
        </div>}

        <footer>
          {estado.fase === 'camara'
            ? <><button type="button" className="is-cancel" onClick={() => { apagarCamara(); setEstado({ fase: 'inicio' }) }}>Cancelar</button><button type="button" className="is-switch" onClick={capturar}><Camera size={17} />Capturar</button></>
            : <><button type="button" className="is-switch" disabled={estado.fase === 'procesando'} onClick={() => void tomarFoto()}><Camera size={17} />Tomar foto</button><button type="button" className="is-switch" disabled={estado.fase === 'procesando'} onClick={() => archivoRef.current?.click()}><ImageUp size={17} />Elegir imagen</button></>}
        </footer>
      </section>
    </div>}
  </>
}
