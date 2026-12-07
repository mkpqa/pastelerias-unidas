import { Star } from 'lucide-react'

/**
 * Muestra (o permite elegir) de 1 a 5 estrellas.
 * - Solo lectura: <Estrellas valor={4} />
 * - Seleccionable: <Estrellas valor={n} onCambiar={setN} />
 */
export default function Estrellas({ valor = 0, onCambiar, tamano = 14, color = '#f5a623' }) {
  return (
    <span style={{ display: 'inline-flex', gap: '2px' }} aria-label={`${valor} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map(n => {
        const llena = n <= Math.round(valor)
        const icono = <Star size={tamano} color={llena ? color : '#d6cfc9'} fill={llena ? color : 'none'} />
        return onCambiar ? (
          <button key={n} type="button" onClick={() => onCambiar(n)} aria-label={`${n} estrella${n > 1 ? 's' : ''}`}
            style={{ background: 'none', border: 'none', padding: '2px', cursor: 'pointer', display: 'flex' }}>
            {icono}
          </button>
        ) : <span key={n} style={{ display: 'flex' }}>{icono}</span>
      })}
    </span>
  )
}
