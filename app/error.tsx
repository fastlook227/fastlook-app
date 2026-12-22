'use client'

import { useEffect } from 'react'

// Next 16.3 estabilizó esta prop como `retry`; usar el nombre experimental anterior la deja como undefined y el botón no hace nada al tocarlo.
export default function ErrorAplicacion({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => { console.error('Error recuperable de FAST LOOK', error) }, [error])
  return <main className="fl-checkin-page" role="alert">
    <section className="fl-checkin-dialog">
      <h1>No se pudo mostrar este panel</h1>
      <p>Puedes volver a cargar el panel sin reiniciar toda la aplicación. Si estabas registrando asistencia, comprueba su estado antes de intentarlo otra vez.</p>
      <button type="button" className="is-primary" onClick={() => retry()}>Recuperar panel</button>
    </section>
  </main>
}
