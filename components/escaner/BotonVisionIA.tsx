'use client'

import { AlertTriangle, Camera, CheckCircle2, ImageUp, RefreshCw, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { detenerMediaStream } from '@/utils/codigoBarras'

interface ProductoCandidato { id: string; nombre: string; codigo: string; precio: number; existencia: number; ubicacion: string; proveedor: string; categoria: string }
type TipoCoincidencia = 'codigo_barras_exacto' | 'codigo_interno_exacto' | 'ambiguo' | 'textual' | 'parecido'
interface ResultadoCandidato { producto: ProductoCandidato; puntaje: number; motivoCoincidencia: string; tipo: TipoCoincidencia; codigo_detonante: string | null; ambiguedad: boolean }
interface Observacion {
  marca: string | null; modelo: string | null; referencia: string | null; codigo_impreso: string | null
  descripcion: string; medidas: string | null; lado: 'izquierdo' | 'derecho' | null
  conectores: string | null; numero_pines: number | null
  terminos_busqueda: string[]; es_etiqueta_legible: boolean; pistas: string[]
}
interface RespuestaVision { ok: true; observacion: Observacion; candidatos: ResultadoCandidato[]; ambiguo: boolean; modelo: string; latencia_ms: number; aviso: string | null; presupuesto: { gasto_usd: number; tope_usd: number; llamadas_hora: number; limite_hora: number } }
type Estado = { fase: 'inicio' } | { fase: 'camara' } | { fase: 'procesando'; etapa: string } | { fase: 'resultados'; datos: RespuestaVision } | { fase: 'error'; mensaje: string }

const mensajeCamara = (error: unknown) => {
  const nombre = error instanceof DOMException ? error.name : ''
  if (nombre === 'NotAllowedError') return 'Permiso de cámara denegado. Autorízalo en el navegador o usa «Elegir imagen».'
  if (nombre === 'NotFoundError') return 'No se encontró una cámara. Usa «Elegir imagen».'
  if (nombre === 'NotReadableError') return 'La cámara está en uso por otra aplicación.'
  return 'Cámara no disponible. Usa «Elegir imagen».'
}

const describir = (o: Observacion): string => [o.marca, o.modelo, o.referencia || o.codigo_impreso, o.medidas, o.lado && `lado ${o.lado}`, o.conectores, o.numero_pines ? `${o.numero_pines} pines` : null]
  .filter(Boolean).join(' · ') || o.descripcion

/** Identificación con IA multimodal (OpenAI). Comprime en el dispositivo, llama a /api/vision/identificar y entrega la clave
 *  o el término que el usuario elija al buscador. No sube nada a Storage; la imagen vive sólo mientras dura la solicitud. */
export default function BotonVisionIA({ onElegir, etiqueta = 'IA' }: { onElegir: (valor: string) => void; etiqueta?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [estado, setEstado] = useState<Estado>({ fase: 'inicio' })
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const archivoRef = useRef<HTMLInputElement>(null)
  const capturaRef = useRef<HTMLInputElement>(null)
  const botonRef = useRef<HTMLButtonElement>(null)
  const vigenteRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const apagarCamara = () => { detenerMediaStream(streamRef.current); streamRef.current = null }
  const cerrar = () => {
    vigenteRef.current++; abortRef.current?.abort(); abortRef.current = null
    apagarCamara(); setAbierto(false); setEstado({ fase: 'inicio' })
    requestAnimationFrame(() => botonRef.current?.focus())
  }
  useEffect(() => () => { apagarCamara(); abortRef.current?.abort() }, [])
  useEffect(() => {
    if (!abierto) return
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  })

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
    canvas.toBlob((blob) => { if (blob) void procesar(blob) }, 'image/jpeg', 0.9)
  }

  const procesar = async (imagen: Blob) => {
    const turno = ++vigenteRef.current
    const sigue = () => turno === vigenteRef.current
    setEstado({ fase: 'procesando', etapa: 'Preparando imagen…' })
    try {
      const { imagenACanvas } = await import('@/utils/lectorFoto')
      const canvas = await imagenACanvas(imagen)
      if (!sigue()) return
      const comprimida = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.82))
      if (!comprimida) { setEstado({ fase: 'error', mensaje: 'No se pudo preparar la imagen.' }); return }
      if (!sigue()) return

      setEstado({ fase: 'procesando', etapa: 'Enviando a la IA…' })
      const { data } = await supabase.auth.getSession()
      if (!data.session?.access_token) { setEstado({ fase: 'error', mensaje: 'Tu sesión expiró. Inicia sesión otra vez.' }); return }

      const form = new FormData()
      form.append('imagen', comprimida, 'imagen.jpg')

      const controller = new AbortController()
      abortRef.current = controller
      const respuesta = await fetch('/api/vision/identificar', { method: 'POST', body: form, headers: { Authorization: `Bearer ${data.session.access_token}` }, signal: controller.signal })
      const body = await respuesta.json().catch(() => null) as (RespuestaVision & { mensaje?: string }) | null
      if (!sigue()) return
      if (!respuesta.ok || !body?.ok) { setEstado({ fase: 'error', mensaje: body?.mensaje || `La identificación falló (${respuesta.status}).` }); return }
      setEstado({ fase: 'resultados', datos: body })
    } catch (error) {
      if (!sigue()) return
      if (error instanceof Error && error.name === 'AbortError') { setEstado({ fase: 'error', mensaje: 'Identificación cancelada.' }); return }
      setEstado({ fase: 'error', mensaje: 'Sin conexión o la IA no respondió.' })
    }
  }

  const elegirArchivo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    if (archivo) void procesar(archivo)
  }
  const elegir = (valor: string) => { onElegir(valor); cerrar() }

  return <>
    <button ref={botonRef} type="button" className="fl-photo-scan-button" onClick={() => setAbierto(true)} aria-label="Identificar con inteligencia artificial" title="Identificar la pieza con IA">
      <Sparkles size={18} aria-hidden="true" /><span className="fl-photo-scan-label">{etiqueta}</span>
    </button>
    {abierto && <div className="fl-scanner-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) cerrar() }}>
      <section className="fl-scanner fl-photo-scan fl-vision-panel" role="dialog" aria-modal="true" aria-labelledby="titulo-vision-ia">
        <header><div><span>INTELIGENCIA</span><h2 id="titulo-vision-ia">Identificar con IA</h2></div><button type="button" aria-label="Cerrar" onClick={cerrar}><X /></button></header>
        <input ref={archivoRef} type="file" accept="image/*" hidden onChange={elegirArchivo} />
        <input ref={capturaRef} type="file" accept="image/*" capture="environment" hidden onChange={elegirArchivo} />

        {estado.fase === 'camara' && <div className="fl-scanner-preview"><video ref={videoRef} muted playsInline aria-label="Vista previa de la cámara" /></div>}
        {estado.fase === 'procesando' && <p className="fl-photo-scan-status" role="status"><RefreshCw className="is-spinning" />{estado.etapa}</p>}
        {estado.fase === 'error' && <p className="fl-photo-scan-status is-error" role="alert"><AlertTriangle />{estado.mensaje}</p>}
        {estado.fase === 'inicio' && <p className="fl-photo-scan-help">Fotografía la pieza, el empaque o la etiqueta. La IA describe lo que ve y busca coincidencias en FAST LOOK. No reemplaza la verificación del código real.</p>}

        {estado.fase === 'resultados' && <div className="fl-photo-scan-results">
          {estado.datos.aviso && <p className="fl-photo-scan-status is-warning" role="status"><AlertTriangle />{estado.datos.aviso}</p>}
          <h3>Lo que la IA observó</h3>
          <p className="fl-photo-scan-help"><strong>{describir(estado.datos.observacion)}</strong>
            {estado.datos.observacion.descripcion && <><br /><small>{estado.datos.observacion.descripcion}</small></>}
            {estado.datos.observacion.pistas.length > 0 && <><br /><small>Pistas: {estado.datos.observacion.pistas.join(' · ')}</small></>}
          </p>

          <h3>Candidatos en inventario</h3>
          {estado.datos.candidatos.length === 0 ? <p className="fl-photo-scan-help">Sin coincidencias en FAST LOOK. Prueba otra foto o busca por nombre.</p>
            : <ul>{estado.datos.candidatos.map((c) => {
              const exacto = c.tipo === 'codigo_barras_exacto'
              const claseUi = c.tipo === 'ambiguo' ? 'aproximada' : exacto ? 'exacta' : 'aproximada'
              const etiqueta = c.tipo === 'codigo_barras_exacto' ? 'Código de barras exacto'
                : c.tipo === 'codigo_interno_exacto' ? 'Código interno exacto'
                : c.tipo === 'ambiguo' ? 'Ambigüedad · confirma visualmente'
                : c.tipo === 'textual' ? 'Coincidencia textual · verifica'
                : 'Parecido · verifica'
              return <li key={c.producto.id}><button type="button" className={`fl-photo-scan-match is-${claseUi}`} onClick={() => elegir(c.producto.codigo || c.producto.nombre)}>
                <span>{exacto ? <><CheckCircle2 size={15} />{etiqueta}</> : <><AlertTriangle size={15} />{etiqueta}</>}</span>
                <strong>{c.producto.nombre}</strong><small>Código {c.producto.codigo} · {c.motivoCoincidencia}</small></button></li>
            })}</ul>}

          {estado.datos.observacion.terminos_busqueda.length > 0 && <>
            <h3>Buscar términos sugeridos</h3>
            <div className="fl-photo-scan-keys">{estado.datos.observacion.terminos_busqueda.map((t) => <button type="button" key={t} onClick={() => elegir(t)} title="Buscar este término"><Sparkles size={14} />{t}</button>)}</div>
          </>}

          <p className="fl-photo-scan-help"><small>Modelo {estado.datos.modelo} · {estado.datos.latencia_ms} ms · Presupuesto {estado.datos.presupuesto.gasto_usd.toFixed(4)} / {estado.datos.presupuesto.tope_usd.toFixed(2)} USD estimados · {estado.datos.presupuesto.llamadas_hora}/{estado.datos.presupuesto.limite_hora} llamadas en la última hora.</small></p>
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
