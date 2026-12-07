import { useState, useEffect, useRef } from 'react'
import { comentariosAPI } from '../services/api'
import { Bell } from 'lucide-react'

const ETIQUETAS = {
  contradiccion: 'Comentario por revisar (contradicción)',
  queja: 'Nueva queja: puedes responder',
  revision: 'Comentario por revisar',
  reporte: 'Comentario reportado por un dueño',
}

/**
 * Campana con las notificaciones NO leídas del usuario logueado (dueño o admin).
 * Al hacer clic en una notificación se marca como leída (solo esa) y se llama a
 * onSeleccionar(notificacion), p. ej. para abrir la sección de comentarios.
 */
export default function CampanaNotificaciones({ onSeleccionar }) {
  const [notificaciones, setNotificaciones] = useState([])
  const [abierta, setAbierta] = useState(false)
  const contenedor = useRef(null)

  useEffect(() => { cargar() }, [])

  // Cierra el menú al hacer clic fuera
  useEffect(() => {
    if (!abierta) return
    const cerrar = (e) => { if (contenedor.current && !contenedor.current.contains(e.target)) setAbierta(false) }
    document.addEventListener('mousedown', cerrar)
    return () => document.removeEventListener('mousedown', cerrar)
  }, [abierta])

  // Trae las no leídas desde el backend
  const cargar = async () => {
    try {
      const r = await comentariosAPI.obtenerNotificaciones()
      setNotificaciones(r.notificaciones)
    } catch { /* la campana no debe romper el panel */ }
  }

  // Marca una notificación como leída y la quita de la lista
  const handleClic = async (n) => {
    try {
      await comentariosAPI.marcarLeida(n.id)
      setNotificaciones(prev => prev.filter(x => x.id !== n.id))
    } catch { /* si falla, sigue apareciendo como no leída */ }
    setAbierta(false)
    onSeleccionar?.(n)
  }

  const total = notificaciones.length

  return (
    <div ref={contenedor} style={{ position: 'relative' }}>
      <button onClick={() => { setAbierta(!abierta); if (!abierta) cargar() }} aria-label={`Notificaciones (${total} sin leer)`}
        style={{ position: 'relative', background: '#fff', border: '1px solid #e8d5cc', borderRadius: '50%', width: '36px', height: '36px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Bell size={18} color="#5a4a4a" />
        {total > 0 && (
          <span style={{ position: 'absolute', top: '-4px', right: '-4px', background: '#d32f2f', color: '#fff', borderRadius: '10px', minWidth: '18px', height: '18px', fontSize: '10px', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
            {total > 99 ? '99+' : total}
          </span>
        )}
      </button>

      {abierta && (
        <div style={{ position: 'absolute', right: 0, top: '44px', width: '300px', maxHeight: '360px', overflowY: 'auto', background: '#fff', border: '1px solid #e8d5cc', borderRadius: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 50 }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid #f3e9e4', fontSize: '12px', fontWeight: '700', color: '#3a1a1a' }}>
            Notificaciones
          </div>
          {total === 0 ? (
            <p style={{ padding: '16px', margin: 0, fontSize: '12px', color: '#9a7a7a', textAlign: 'center' }}>No tienes notificaciones nuevas.</p>
          ) : notificaciones.map(n => (
            <button key={n.id} onClick={() => handleClic(n)}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderBottom: '1px solid #f3e9e4', padding: '10px 14px', cursor: 'pointer' }}>
              <div style={{ fontSize: '12px', fontWeight: '600', color: '#3a1a1a' }}>{ETIQUETAS[n.tipo] || 'Notificación'}</div>
              {n.comentario && (
                <div style={{ fontSize: '11px', color: '#7a6a6a', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {'★'.repeat(n.comentario.estrellas)} · {n.comentario.texto}
                </div>
              )}
              <div style={{ fontSize: '10px', color: '#b0a0a0', marginTop: '2px' }}>{new Date(n.fecha).toLocaleString('es-PE')}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
