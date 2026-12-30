'use client'

import { AlertTriangle, Camera, CheckCircle2, ImageUp, RefreshCw, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { detenerMediaStream } from '@/utils/codigoBarras'

interface ProductoCandidato { id: string; nombre: string; codigo: string; precio: number; existencia: number; ubicacion: string; proveedor: string; categoria: string; imagen_url?: string | null }
type TipoCoincidencia = 'codigo_barras_exacto' | 'codigo_interno_exacto' | 'ambiguo' | 'textual' | 'parecido' | 'visual'
type ConfianzaMatch = 'alta' | 'media' | 'baja'
interface ResultadoCandidato { producto: ProductoCandidato; puntaje: number; motivoCoincidencia: string; tipo: TipoCoincidencia; codigo_detonante: string | null; ambiguedad: boolean; comentario_visual?: string | null; confianza_match: ConfianzaMatch }
interface Observacion {
  tipo_pieza: string | null; funcion_probable: string | null; nombres_comerciales_posibles: string[]
  material: string | null; color_principal: string | null; color_secundario: string | null
  componentes_visibles: string[]; tipo_montaje: string | null; cantidad_piezas: number | null
  medidas: string | null; lado: 'izquierdo' | 'derecho' | null; conectores: string | null; numero_pines: number | null
  marca: string | null; modelo: string | null; referencia: string | null; codigo_impreso: string | null; es_etiqueta_legible: boolean
  terminos_busqueda: string[]; descripcion: string; pistas: string[]
  nivel_incertidumbre: 'baja' | 'media' | 'alta'
}
interface DiagnosticoVisual { solicitado: boolean; candidatos_total: number; candidatos_con_imagen: number; imagenes_comparadas: number; resultado: 'ejecutada' | 'omitida_sin_fotos' | 'omitida_presupuesto' | 'omitida_no_solicitada' | 'error'; motivo: string | null }
interface IndiceVisualDiag { solicitado: boolean; proveedor: string; estado: 'ejecutado' | 'omitido_sin_proveedor' | 'omitido_sin_indice' | 'sin_resultados' | 'error'; vecinos_encontrados: number; motivo: string | null }
interface RespuestaVision { ok: true; observacion: Observacion; candidatos: ResultadoCandidato[]; ambiguo: boolean; modelo: string; latencia_ms: number; aviso: string | null; comparacion_visual_ejecutada?: boolean; diagnostico_visual?: DiagnosticoVisual; indice_visual?: IndiceVisualDiag; presupuesto: { gasto_usd: number; tope_usd: number; llamadas_hora: number; limite_hora: number } }
type Estado = { fase: 'inicio' } | { fase: 'camara' } | { fase: 'procesando'; etapa: string } | { fase: 'resultados'; datos: RespuestaVision } | { fase: 'error'; mensaje: string }

const mensajeCamara = (error: unknown) => {
  const nombre = error instanceof DOMException ? error.name : ''
  if (nombre === 'NotAllowedError') return 'Permiso de cámara denegado. Autorízalo en el navegador o usa «Elegir imagen».'
  if (nombre === 'NotFoundError') return 'No se encontró una cámara. Usa «Elegir imagen».'
  if (nombre === 'NotReadableError') return 'La cámara está en uso por otra aplicación.'
  return 'Cámara no disponible. Usa «Elegir imagen».'
}

const describir = (o: Observacion): string => [o.tipo_pieza, o.marca, o.modelo, o.referencia || o.codigo_impreso, o.medidas, o.lado && `lado ${o.lado}`, o.conectores, o.numero_pines ? `${o.numero_pines} pines` : null]
  .filter(Boolean).join(' · ') || o.descripcion

// Dos confianzas separadas: la visual (qué pieza cree la IA que es) y la de match (qué tan bien encaja el candidato).
// "Identificación confiable" sólo si AMBAS son altas; cualquier ambigüedad baja el mensaje a "verifica".
function etiquetaConfianza(datos: RespuestaVision): string {
  const visual = datos.observacion.nivel_incertidumbre
  const mejorMatch = datos.candidatos[0]?.confianza_match
  if (visual === 'alta') return 'Identificación incierta · requiere confirmación visual'
  if (visual === 'baja' && mejorMatch === 'alta') return 'Identificación confiable'
  if (visual === 'baja' && !mejorMatch) return 'Visualmente claro · sin coincidencia interna firme'
  return 'Identificación parcial · verifica'
}

const ETIQUETA_CONFIANZA_MATCH: Record<ConfianzaMatch, string> = {
  alta: 'Coincidencia firme', media: 'Coincidencia probable · verifica', baja: 'Coincidencia débil · verifica',
}

/** Identificación con IA multimodal (OpenAI). Comprime en el dispositivo, llama a /api/vision/identificar y entrega la clave
 *  o el término que el usuario elija al buscador. No sube nada a Storage; la imagen vive sólo mientras dura la solicitud. */
export default function BotonVisionIA({ onElegir, etiqueta = 'IA' }: { onElegir: (valor: string) => void; etiqueta?: string }) {
  const [abierto, setAbierto] = useState(false)
  const [estado, setEstado] = useState<Estado>({ fase: 'inicio' })
  // Opt-in: comparar la foto contra las fotos de los candidatos del inventario. Doble llamada al modelo.
  const [compararVisual, setCompararVisual] = useState(false)
  // Opt-in: búsqueda visual global por embeddings de imagen (V4). Requiere índice indexado por un Admin.
  const [modoVisualIndice, setModoVisualIndice] = useState(false)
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
      if (compararVisual) form.append('comparar_visual', '1')
      if (modoVisualIndice) form.append('modo_visual_indice', '1')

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
        {estado.fase === 'inicio' && <>
          <p className="fl-photo-scan-help">Fotografía la pieza, el empaque o la etiqueta. La IA describe lo que ve y busca coincidencias en FAST LOOK. No reemplaza la verificación del código real.</p>
          <p className="fl-photo-scan-help">
            <label><input type="checkbox" checked={compararVisual} onChange={(e) => setCompararVisual(e.target.checked)} /> Comparar también con las fotos del inventario (2 llamadas al modelo).</label>
          </p>
          <p className="fl-photo-scan-help">
            <label><input type="checkbox" checked={modoVisualIndice} onChange={(e) => setModoVisualIndice(e.target.checked)} /> Buscar por similitud visual en el inventario indexado (requiere índice activo).</label>
          </p>
        </>}

        {estado.fase === 'resultados' && <div className="fl-photo-scan-results">
          <p className="fl-photo-scan-status is-warning" role="status"><AlertTriangle />{etiquetaConfianza(estado.datos)}</p>
          {estado.datos.aviso && <p className="fl-photo-scan-status is-warning" role="status"><AlertTriangle />{estado.datos.aviso}</p>}
          {estado.datos.indice_visual?.solicitado && estado.datos.indice_visual.estado !== 'ejecutado' && (
            <p className="fl-photo-scan-status is-warning" role="status"><AlertTriangle />Índice visual no disponible: {estado.datos.indice_visual.motivo || estado.datos.indice_visual.estado}</p>
          )}

          <h3>Hipótesis de identidad</h3>
          <p className="fl-photo-scan-help"><strong>{describir(estado.datos.observacion)}</strong>
            {estado.datos.observacion.funcion_probable && <><br /><small>Función probable: {estado.datos.observacion.funcion_probable}</small></>}
            {estado.datos.observacion.nombres_comerciales_posibles.length > 0 && <><br /><small>Nombres posibles: {estado.datos.observacion.nombres_comerciales_posibles.join(', ')}</small></>}
          </p>

          {(estado.datos.observacion.material || estado.datos.observacion.color_principal || estado.datos.observacion.componentes_visibles.length > 0 || estado.datos.observacion.tipo_montaje) && <>
            <h3>Rasgos físicos observados</h3>
            <p className="fl-photo-scan-help"><small>
              {[
                estado.datos.observacion.material && `Material: ${estado.datos.observacion.material}`,
                estado.datos.observacion.color_principal && `Color: ${[estado.datos.observacion.color_principal, estado.datos.observacion.color_secundario].filter(Boolean).join(' / ')}`,
                estado.datos.observacion.tipo_montaje && `Montaje: ${estado.datos.observacion.tipo_montaje}`,
                estado.datos.observacion.cantidad_piezas && `${estado.datos.observacion.cantidad_piezas} piezas`,
                estado.datos.observacion.componentes_visibles.length > 0 && `Componentes: ${estado.datos.observacion.componentes_visibles.join(', ')}`,
              ].filter(Boolean).join(' · ')}
            </small></p>
          </>}

          {estado.datos.observacion.es_etiqueta_legible && (estado.datos.observacion.marca || estado.datos.observacion.modelo || estado.datos.observacion.referencia || estado.datos.observacion.codigo_impreso) && <>
            <h3>Lectura de etiqueta</h3>
            <p className="fl-photo-scan-help"><small>
              {[estado.datos.observacion.marca, estado.datos.observacion.modelo, estado.datos.observacion.referencia, estado.datos.observacion.codigo_impreso].filter(Boolean).join(' · ')}
            </small></p>
          </>}

          {estado.datos.observacion.pistas.length > 0 && <p className="fl-photo-scan-help"><small>Pistas: {estado.datos.observacion.pistas.join(' · ')}</small></p>}

          <h3>Candidatos en inventario{estado.datos.comparacion_visual_ejecutada ? ' (ordenados por comparación visual)' : ''}</h3>
          {estado.datos.candidatos.length === 0 ? <p className="fl-photo-scan-help">No encontramos una coincidencia confiable en el inventario registrado. Puedes tomar otra fotografía desde otro ángulo.</p>
            : <ul>{estado.datos.candidatos.map((c) => {
              const exacto = c.tipo === 'codigo_barras_exacto'
              const claseUi = c.tipo === 'ambiguo' ? 'aproximada' : exacto ? 'exacta' : 'aproximada'
              const etiqueta = c.tipo === 'codigo_barras_exacto' ? 'Código de barras exacto'
                : c.tipo === 'codigo_interno_exacto' ? 'Código interno exacto'
                : c.tipo === 'ambiguo' ? 'Ambigüedad · confirma visualmente'
                : c.tipo === 'visual' ? 'Coincidencia visual · verifica'
                : c.tipo === 'textual' ? 'Coincidencia textual · verifica'
                : 'Parecido · verifica'
              return <li key={c.producto.id}><button type="button" className={`fl-photo-scan-match is-${claseUi}`} onClick={() => elegir(c.producto.codigo || c.producto.nombre)}>
                <span>{exacto ? <><CheckCircle2 size={15} />{etiqueta}</> : <><AlertTriangle size={15} />{etiqueta}</>} · {ETIQUETA_CONFIANZA_MATCH[c.confianza_match]}</span>
                <strong>{c.producto.nombre}</strong>
                <small>Código {c.producto.codigo} · {c.motivoCoincidencia}{c.comentario_visual ? ` — ${c.comentario_visual}` : ''}</small>
              </button></li>
            })}</ul>}

          {estado.datos.observacion.terminos_busqueda.length > 0 && <>
            <h3>Buscar términos sugeridos</h3>
            <div className="fl-photo-scan-keys">{estado.datos.observacion.terminos_busqueda.map((t) => <button type="button" key={t} onClick={() => elegir(t)} title="Buscar este término"><Sparkles size={14} />{t}</button>)}</div>
          </>}

          <p className="fl-photo-scan-help"><small>Modelo {estado.datos.modelo} · {estado.datos.latencia_ms} ms{estado.datos.comparacion_visual_ejecutada ? ' · comparación visual activa' : ''} · Presupuesto {estado.datos.presupuesto.gasto_usd.toFixed(4)} / {estado.datos.presupuesto.tope_usd.toFixed(2)} USD estimados · {estado.datos.presupuesto.llamadas_hora}/{estado.datos.presupuesto.limite_hora} llamadas en la última hora.</small></p>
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
