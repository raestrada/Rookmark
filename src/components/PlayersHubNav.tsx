import { Building2, Dumbbell, Swords, Target, Users } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useIntl } from 'react-intl'
import { useLocale } from '../contexts/LocaleContext'
import { cx } from '../lib/utils'

export function PlayersHubNav() {
  const intl = useIntl()
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  return (
    <nav className="players-hub-nav" aria-label={intl.formatMessage({ id: 'nav.following' })}>
      <NavLink to="/following" end className={({ isActive }) => cx('players-hub-nav__link', isActive && 'is-active')}>
        <Users size={14} />
        <span>{intl.formatMessage({ id: 'nav.following' })}</span>
      </NavLink>
      <NavLink to="/exercises" className={({ isActive }) => cx('players-hub-nav__link', isActive && 'is-active')}>
        <Dumbbell size={14} />
        <span>{intl.formatMessage({ id: 'nav.exercises' })}</span>
      </NavLink>
      <NavLink to="/training" className={({ isActive }) => cx('players-hub-nav__link', isActive && 'is-active')}>
        <Target size={14} />
        <span>{isEs ? 'Entrenar Debilidades' : 'Weakness Sparring'}</span>
      </NavLink>
      <NavLink to="/clubs" className={({ isActive }) => cx('players-hub-nav__link', isActive && 'is-active')}>
        <Building2 size={14} />
        <span>{intl.formatMessage({ id: 'nav.clubs' })}</span>
      </NavLink>
      <NavLink
        to="/following/compare"
        className={({ isActive }) => cx('players-hub-nav__link', isActive && 'is-active')}
      >
        <Swords size={14} />
        <span>{isEs ? 'Comparar y Simular' : 'Compare & Simulate'}</span>
      </NavLink>
    </nav>
  )
}
