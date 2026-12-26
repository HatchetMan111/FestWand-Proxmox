import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Logo } from '../components/Logo'

export function NotFoundPage() {
  return (
    <div className="notfound-page">
      <header className="container notfound-page__nav">
        <Logo />
      </header>
      <main className="container notfound-page__main">
        <p className="eyebrow">Seite 404</p>
        <h1>
          Hier ist wohl <em>nichts passiert.</em>
        </h1>
        <p>Die Seite gibt es nicht oder der Link ist nicht mehr gültig.</p>
        <Link to="/" className="btn btn--dark btn--lg">
          <ArrowLeft size={17} aria-hidden="true" /> Zur Startseite
        </Link>
      </main>
    </div>
  )
}
