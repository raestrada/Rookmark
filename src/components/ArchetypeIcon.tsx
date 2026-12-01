import { Compass, Flame, Shield, Swords, Target, Zap } from 'lucide-react'
import type { ArchetypeId } from '../engine/playerArchetype'

export function ArchetypeIcon({ id, size = 13 }: { id: ArchetypeId; size?: number }) {
  switch (id) {
    case 'universal':
      return <Compass size={size} aria-hidden="true" />
    case 'attacker':
      return <Flame size={size} aria-hidden="true" />
    case 'tactician':
      return <Zap size={size} aria-hidden="true" />
    case 'endgame_technician':
      return <Target size={size} aria-hidden="true" />
    case 'prophylactic':
      return <Shield size={size} aria-hidden="true" />
    case 'practical_fighter':
      return <Swords size={size} aria-hidden="true" />
  }
}
