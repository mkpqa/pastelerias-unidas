import { useState, useEffect } from 'react'
import { comentariosAPI } from '../services/api'
import Estrellas from './Estrellas'
import { MessageSquare, CheckCircle, XCircle, Flag, Reply, Clock } from 'lucide-react'

// Lista cerrada de motivos para reportar (igual que en el backend)
const MOTIVOS_REPORTE = ['Spam', 'Ofensivo', 'Datos personales', 'No corresponde a la tienda', 'Posible reseña falsa']

const ESTADOS = {
  publicado: { label: 'Publicado', bg: '#e8f5e9', text: '#2d5a27' },
  pendiente: { label: 'Pendiente', bg: '#fff3e0', text: '#8a5300' },
  reportado: { label: 'Reportado', bg: '#f3e8ff', text: '#5b21b6' },
  rechazado: { label: 'Eliminado por el admin', bg: '#fde8e8', text: '#8b2f2f' },
}

/**
 * Sección "Comentarios" del panel del dueño de la tienda.
 * - Ve todos los comentarios de SU tienda con su estado.
 * - Pendientes por contradicción (asignados a él): "Publicar" o "Reportar al administrador".
 * - Publicados: puede reportarlos y escribir UNA respuesta pública.
 * El dueño nunca borra, oculta ni edita comentarios ni estrellas.
 *
 * `recarga`: cambia de valor para forzar una recarga (p. ej. al hacer clic en la campana).
 */
export default function ComentariosManager({ color, recarga }) {
  const [comentarios, setComentarios] = useState([])
  const [cargando, setCargando] = useState(true)
  const [mensaje, setMensaje] = useState({ text: '', type: '' })

  // Formulario abierto: { id, tipo: 'reporte' | 'respuesta' }
  const [formAbierto, setFormAbierto] = useState(null)
  const [motivo, setMotivo] = useState('')
  const [nota, setNota] = useState('')
  const [respuesta, setRespuesta] = useState('')
  const [procesando, setProcesando] = useState(false)

  useEffect(() => { cargar() }, [recarga])

  // Trae todos los comentarios de la tienda del vendedor
  const cargar = async () => {
    try {
      setCargando(true)
      const r = await comentariosAPI.obtenerMiTienda()
      setComentarios(r.comentarios)
    } catch {
      setMensaje({ text: 'Error al cargar los comentarios.', type: 'error' })
    } finally {
      setCargando(false)
    }
  }

  const flash = (text, type = 'success') => { setMensaje({ text, type }); setTimeout(() => setMensaje({ text: '', type: '' }), 3000) }

  const abrirForm = (id, tipo) => { setFormAbierto({ id, tipo }); setMotivo(''); setNota(''); setRespuesta('') }

  // Ejecuta una acción del dueño y recarga la lista
  const ejecutar = async (accion, textoExito) => {
    try {
      setProcesando(true)
      await accion()
      setFormAbierto(null)
      flash(textoExito)
      await cargar()
    } catch (err) {
      flash(err.message, 'error')
    } finally {
      setProcesando(false)
    }
  }

  const handlePublicar = (id) => ejecutar(() => comentariosAPI.publicarComoDueno(id), 'Comentario publicado.')
  const handleReportar = (id) => {
    if (!motivo) { flash('Elige un motivo.', 'error'); return }
    ejecutar(() => comentariosAPI.reportar(id, motivo, nota.trim()), 'Comentario reportado al administrador.')
  }
  const handleResponder = (id) => {
    if (!respuesta.trim()) { flash('Escribe una respuesta.', 'error'); return }
    ejecutar(() => comentariosAPI.responder(id, respuesta.trim()), 'Respuesta publicada.')
  }

  const btn = (bg, fg) => ({ background: bg, color: fg, border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' })
  const porRevisar = comentarios.filter(c => c.estado === 'pendiente' && c.asignadoA === 'dueno').length

  return (
    <div id="comentarios-tienda">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        <h3 style={{ fontSize: '14px', color: '#3a1a1a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <MessageSquare size={16} color={color} /> Comentarios
        </h3>
        <span style={{ fontSize: '11px', color: '#9a7a7a' }}>
          {comentarios.length} en total{porRevisar > 0 && <> · <strong style={{ color: '#8a5300' }}>{porRevisar} por revisar</strong></>}
        </span>
      </div>

      {mensaje.text && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderRadius: '10px', padding: '8px 12px', marginBottom: '12px', fontSize: '12px',
          background: mensaje.type === 'error' ? '#fde8e8' : '#e8f5e9', color: mensaje.type === 'error' ? '#8b2f2f' : '#2d5a27' }}>
          {mensaje.type === 'error' ? <XCircle size={14} /> : <CheckCircle size={14} />} {mensaje.text}
        </div>
      )}

      {cargando && comentarios.length === 0 ? (
        <p style={{ fontSize: '13px', color: '#9a7a7a', textAlign: 'center' }}>Cargando comentarios...</p>
      ) : comentarios.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '24px 0', color: '#c4a499', fontSize: '13px' }}>
          <MessageSquare size={28} style={{ marginBottom: '8px', opacity: 0.4 }} />
          <p style={{ margin: 0 }}>Tu tienda aún no tiene comentarios.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {comentarios.map(c => {
            const est = ESTADOS[c.estado] || ESTADOS.pendiente
            const esContradiccion = c.estado === 'pendiente' && c.asignadoA === 'dueno'
            const puedeReportar = esContradiccion || c.estado === 'publicado'
            const puedeResponder = c.estado === 'publicado' && !c.respuesta
            const form = formAbierto?.id === c.id ? formAbierto.tipo : null

            return (
              <div key={c.id} style={{ border: `1px solid ${esContradiccion ? '#f5c77e' : '#e8d5cc'}`, borderRadius: '10px', padding: '12px', background: esContradiccion ? '#fffaf2' : '#fff' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ fontSize: '13px', color: '#3a1a1a' }}>{c.nombre}</strong>
                    <Estrellas valor={c.estrellas} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '10px', fontWeight: '700', background: est.bg, color: est.text, borderRadius: '4px', padding: '2px 8px' }}>{est.label}</span>
                    <span style={{ fontSize: '11px', color: '#9a7a7a' }}>{new Date(c.fecha).toLocaleDateString('es-PE')}</span>
                  </div>
                </div>

                <p style={{ fontSize: '13px', color: '#4a3a3a', margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.texto}</p>

                {c.estado === 'pendiente' && (
                  <div style={{ fontSize: '11px', color: '#8a5300', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Clock size={12} /> {esContradiccion ? c.motivo : 'En revisión por el administrador del marketplace.'}
                  </div>
                )}
                {c.estado === 'reportado' && (
                  <div style={{ fontSize: '11px', color: '#5b21b6' }}>Reportado: {c.motivoReporte}. El administrador lo revisará.</div>
                )}

                {c.respuesta && (
                  <div style={{ marginTop: '6px', background: '#fdf8f5', borderLeft: `3px solid ${color}`, borderRadius: '6px', padding: '6px 10px', fontSize: '12px', color: '#4a3a3a' }}>
                    <strong style={{ color }}>Tu respuesta:</strong> {c.respuesta}
                  </div>
                )}

                {/* Acciones */}
                {(esContradiccion || puedeReportar || puedeResponder) && !form && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                    {esContradiccion && (
                      <button onClick={() => handlePublicar(c.id)} disabled={procesando} style={btn('#e8f5e9', '#2d5a27')}>
                        <CheckCircle size={12} /> Publicar
                      </button>
                    )}
                    {puedeReportar && (
                      <button onClick={() => abrirForm(c.id, 'reporte')} style={btn('#f3e8ff', '#5b21b6')}>
                        <Flag size={12} /> Reportar al administrador
                      </button>
                    )}
                    {puedeResponder && (
                      <button onClick={() => abrirForm(c.id, 'respuesta')} style={btn('#f0f4ff', '#1e3a8a')}>
                        <Reply size={12} /> Responder
                      </button>
                    )}
                  </div>
                )}

                {/* Formulario de reporte */}
                {form === 'reporte' && (
                  <div style={{ marginTop: '8px', background: '#faf7ff', borderRadius: '8px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <select value={motivo} onChange={e => setMotivo(e.target.value)} style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px' }}>
                      <option value="">Elige un motivo...</option>
                      {MOTIVOS_REPORTE.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                    <textarea value={nota} onChange={e => setNota(e.target.value)} maxLength={500} rows={2} placeholder="Comentario para el administrador (opcional)"
                      style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px', fontFamily: 'inherit', resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => handleReportar(c.id)} disabled={procesando} style={btn('#5b21b6', '#fff')}>Enviar reporte</button>
                      <button onClick={() => setFormAbierto(null)} style={btn('#f5f5f5', '#666')}>Cancelar</button>
                    </div>
                  </div>
                )}

                {/* Formulario de respuesta */}
                {form === 'respuesta' && (
                  <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <textarea value={respuesta} onChange={e => setRespuesta(e.target.value)} maxLength={1000} rows={2} placeholder="Tu respuesta pública (solo puedes responder una vez)"
                      style={{ padding: '6px', borderRadius: '6px', border: '1px solid #ddd', fontSize: '12px', fontFamily: 'inherit', resize: 'vertical' }} />
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button onClick={() => handleResponder(c.id)} disabled={procesando} style={btn(color, '#fff')}>Publicar respuesta</button>
                      <button onClick={() => setFormAbierto(null)} style={btn('#f5f5f5', '#666')}>Cancelar</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
