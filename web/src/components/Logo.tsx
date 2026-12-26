import { Link } from 'react-router-dom'
import { LogoMark } from './LogoMark'

interface LogoProps {
  light?: boolean
  to?: string
}

export function Logo({ light = false, to = '/' }: LogoProps) {
  return (
    <Link to={to} className={`logo${light ? ' logo--light' : ''}`} aria-label="FestWand – Startseite">
      <LogoMark size={38} />
      <span className="logo__word">
        <span className="logo__fest">Fest</span>
        <span className="logo__wand">Wand</span>
      </span>
    </Link>
  )
}
