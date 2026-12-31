'use client'

import { useState } from 'react'
import { Activity, BookOpen, ClipboardList, MessageSquare, Sparkles } from 'lucide-react'
import type { RolUsuario } from '@/types'
import ChatAdministrativo from './ChatAdministrativo'
import ChatVendedor from './ChatVendedor'
import PanelConocimiento from './PanelConocimiento'
import PanelInteligencia from './PanelInteligencia'
import PanelTareas from './PanelTareas'

type Pestana = 'chat' | 'conocimiento' | 'tareas' | 'inteligencia'

export default function CentroIA({ rol }: { rol: RolUsuario }) {
  // Todos los roles ven el tab Chat, pero el vendedor usa un chat sólo-lectura distinto.
  const [pestana, setPestana] = useState<Pestana>('chat')

  return <section className="fl-ai-center">
    <header className="fl-ai-center-header">
      <div className="fl-ai-center-title"><Sparkles size={22} /><h1>FAST LOOK AI</h1></div>
      <nav className="fl-ai-center-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={pestana === 'chat'} className={pestana === 'chat' ? 'is-active' : ''} onClick={() => setPestana('chat')}><MessageSquare size={16} />Chat</button>
        <button type="button" role="tab" aria-selected={pestana === 'conocimiento'} className={pestana === 'conocimiento' ? 'is-active' : ''} onClick={() => setPestana('conocimiento')}><BookOpen size={16} />Conocimiento</button>
        <button type="button" role="tab" aria-selected={pestana === 'tareas'} className={pestana === 'tareas' ? 'is-active' : ''} onClick={() => setPestana('tareas')}><ClipboardList size={16} />Tareas</button>
        {rol === 'Admin' && <button type="button" role="tab" aria-selected={pestana === 'inteligencia'} className={pestana === 'inteligencia' ? 'is-active' : ''} onClick={() => setPestana('inteligencia')}><Activity size={16} />Inteligencia</button>}
      </nav>
    </header>

    <div className="fl-ai-center-body">
      {pestana === 'chat' && (rol === 'Admin' ? <ChatAdministrativo /> : <ChatVendedor />)}
      {pestana === 'conocimiento' && <PanelConocimiento rol={rol} />}
      {pestana === 'tareas' && <PanelTareas rol={rol} />}
      {rol === 'Admin' && pestana === 'inteligencia' && <PanelInteligencia />}
    </div>
  </section>
}
