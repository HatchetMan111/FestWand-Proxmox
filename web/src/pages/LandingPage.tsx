import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  Check,
  Download,
  MonitorPlay,
  QrCode,
  Server,
  ShieldCheck,
  Sparkles,
  Tv,
} from 'lucide-react'
import { api } from '../api'
import { Logo } from '../components/Logo'
import { LogoMark } from '../components/LogoMark'
import { QrCanvas } from '../components/QrCanvas'

const steps = [
  {
    number: '01',
    icon: QrCode,
    title: 'QR-Code teilen',
    text: 'Event im Admin-Bereich anlegen, QR-Code herunterladen oder das Poster drucken – auf den Tisch stellen oder direkt an die Wand werfen.',
  },
  {
    number: '02',
    icon: Camera,
    title: 'Gäste knipsen',
    text: 'Gäste scannen den Code, wählen ein Foto aus Kamera oder Galerie und schicken es mit einem optionalen Gruß ab. Ohne Konto, ohne App.',
  },
  {
    number: '03',
    icon: MonitorPlay,
    title: 'Live an der Wand',
    text: 'Das Foto erscheint nach Wunsch sofort – oder erst nach deiner Freigabe. Die Wand wechselt automatisch durch alle Bilder.',
  },
]

const wallFeatures = [
  {
    icon: Tv,
    title: 'Vollbild für jeden Bildschirm',
    text: 'Wand-Link im Browser öffnen, F drücken – fertig. Skaliert auf TV, Beamer und Monitor.',
  },
  {
    icon: Sparkles,
    title: 'Ruhige Slideshow',
    text: 'Neue Fotos erscheinen sofort. Ohne neue Bilder wechselt die Wand automatisch mit sanftem Zoom.',
  },
  {
    icon: ShieldCheck,
    title: 'Freigabe, wenn du sie willst',
    text: 'Automatisch live oder erst nach deinem Okay – pro Event einstellbar. Fotos lassen sich jederzeit entfernen.',
  },
  {
    icon: Download,
    title: 'Alle Fotos als ZIP',
    text: 'Am Ende des Abends lädst du alle Fotos – auch noch wartende – in einem Paket herunter.',
  },
]

export function LandingPage() {
  const [authed, setAuthed] = useState(false)

  useEffect(() => {
    let active = true
    api<{ authenticated: boolean }>('/api/auth/me')
      .then((result) => {
        if (active) setAuthed(result.authenticated)
      })
      .catch(() => {
        // Öffentliche Seite funktioniert auch ohne Auth-Check.
      })
    return () => {
      active = false
    }
  }, [])

  const adminTarget = authed ? '/admin' : '/admin/login'

  return (
    <div className="landing">
      <section className="landing-hero">
        <div className="landing-hero__glow" aria-hidden="true" />
        <header className="landing-nav container">
          <Logo light />
          <nav className="landing-nav__links" aria-label="Hauptnavigation">
            <a href="#ablauf">So funktioniert&rsquo;s</a>
            <a href="#wand">Für TV &amp; Beamer</a>
          </nav>
          <Link to={adminTarget} className="btn btn--light btn--sm">
            {authed ? 'Zum Dashboard' : 'Admin-Login'}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </header>

        <div className="landing-hero__inner container">
          <div className="landing-hero__copy">
            <span className="hero-badge">
              <span className="dot dot--amber" aria-hidden="true" />
              Self-hosted · ohne App · ohne Cloud
            </span>
            <h1>
              Eure Fotos.
              <br />
              <em>Groß an der Wand.</em>
            </h1>
            <p className="landing-lead">
              Ein QR-Code, ein Handyfoto – und der Moment steht schon auf dem Bildschirm. FestWand
              ist die Foto-Wand für Hochzeiten, Geburtstage und Firmenfeste, die einfach läuft.
            </p>
            <div className="landing-cta">
              <Link to={adminTarget} className="btn btn--accent btn--lg">
                Event starten
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <a href="#ablauf" className="btn btn--ghost-light btn--lg">
                So funktioniert&rsquo;s
              </a>
            </div>
            <ul className="hero-points">
              <li>
                <Check size={16} aria-hidden="true" /> Kein Download für Gäste
              </li>
              <li>
                <Check size={16} aria-hidden="true" /> Fotos bleiben im eigenen Netz
              </li>
              <li>
                <Check size={16} aria-hidden="true" /> In zwei Minuten startklar
              </li>
            </ul>
          </div>

          <div className="hero-stage" aria-label="Vorschau der Live-Foto-Wand">
            <div className="hero-wall">
              <img className="hero-wall__photo" src="/demo/sunset.svg" alt="" aria-hidden="true" />
              <div className="hero-wall__shade" aria-hidden="true" />
              <div className="hero-wall__top">
                <span className="hero-wall__brand">
                  <LogoMark size={24} />
                  Sommerfest im Hof
                </span>
                <span className="live-pill">
                  <span className="dot dot--live" aria-hidden="true" />
                  LIVE
                </span>
              </div>
              <div className="hero-wall__qr">
                <QrCanvas
                  value="https://festwand.local/e/sommerfest"
                  size={82}
                  label="Beispiel-QR-Code"
                />
                <div>
                  <strong>Scannen &amp; mitmachen</strong>
                  <span>festwand.local/e/sommerfest</span>
                </div>
              </div>
            </div>

            <div className="hero-card hero-card--a" aria-hidden="true">
              <img src="/demo/lights.svg" alt="" />
              <div className="hero-card__meta">
                <span>von Mara</span>
                <small>„Was für ein Abend!“</small>
              </div>
            </div>
            <div className="hero-card hero-card--b" aria-hidden="true">
              <img src="/demo/table.svg" alt="" />
              <div className="hero-card__meta">
                <span>von Jonas</span>
                <small>Tisch 7</small>
              </div>
            </div>
            <div className="hero-toast" aria-hidden="true">
              <Camera size={16} />
              Neues Foto an der Wand
            </div>
          </div>
        </div>
      </section>

      <section id="ablauf" className="section container">
        <div className="section-head">
          <p className="eyebrow">In drei Schritten</p>
          <h2>
            Vom Handyfoto zur <em>großen Wand.</em>
          </h2>
          <p>Keine App, keine Anmeldung für Gäste. Einfach QR-Code scannen und los.</p>
        </div>
        <div className="steps-grid">
          {steps.map((step) => {
            const Icon = step.icon
            return (
              <article className="step-card" key={step.number}>
                <div className="step-card__top">
                  <span className="step-card__icon">
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <span className="step-card__num">{step.number}</span>
                </div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </article>
            )
          })}
        </div>
      </section>

      <section id="wand" className="section section--dark">
        <div className="container wall-promo">
          <div className="wall-promo__copy">
            <p className="eyebrow eyebrow--light">Für den großen Moment</p>
            <h2>
              Ein Link. Ein Bildschirm.
              <br />
              <em>Fertig.</em>
            </h2>
            <p className="wall-promo__lead">
              Kein Beamer-PC mit Extra-Software, kein Kabelchaos. Öffne die Wand-URL im Browser
              deines TVs, Beamers oder Laptops – FestWand macht daraus eine ruhige, vollflächige
              Fotowand.
            </p>
            <ul className="feature-list">
              {wallFeatures.map((feature) => {
                const Icon = feature.icon
                return (
                  <li key={feature.title}>
                    <span className="feature-list__icon">
                      <Icon size={19} aria-hidden="true" />
                    </span>
                    <div>
                      <strong>{feature.title}</strong>
                      <p>{feature.text}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
            <div className="wall-promo__cta">
              <Link to={adminTarget} className="btn btn--accent btn--lg">
                Wand vorbereiten
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <span className="wall-promo__note">
                <Server size={15} aria-hidden="true" /> Läuft auf deinem Proxmox-Server
              </span>
            </div>
          </div>

          <div className="tv-stage" aria-label="Beispielansicht der Wand auf einem Fernseher">
            <div className="tv-frame">
              <div className="tv-screen">
                <img src="/demo/table.svg" alt="" aria-hidden="true" />
                <div className="tv-screen__shade" aria-hidden="true" />
                <div className="tv-screen__top">
                  <span>Sommerfest im Hof</span>
                  <span className="live-pill live-pill--sm">
                    <span className="dot dot--live" aria-hidden="true" /> LIVE
                  </span>
                </div>
                <div className="tv-screen__qr">
                  <QrCanvas
                    value="https://festwand.local/e/sommerfest"
                    size={62}
                    label="Beispiel-QR-Code auf der Wand"
                  />
                  <span>Scannen &amp; mitmachen</span>
                </div>
              </div>
            </div>
            <div className="tv-stand" aria-hidden="true" />
            <div className="tv-badge" aria-hidden="true">
              <MonitorPlay size={16} /> TV · Beamer · Browser
            </div>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="container landing-footer__inner">
          <div>
            <Logo light />
            <p>Selbstgehostet. Eure Fotos bleiben bei euch.</p>
          </div>
          <div className="landing-footer__links">
            <Link to={adminTarget}>Admin-Bereich</Link>
            <a href="#ablauf">Ablauf</a>
            <span>FestWand 1.0</span>
          </div>
        </div>
      </footer>
    </div>
  )
}
