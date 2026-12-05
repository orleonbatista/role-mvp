// Níveis e badges de curadoria. Conta só o que a comunidade aceitou (indicação, avaliação e foto com status ok,
// evento aprovado, recuradoria registrada): quem fez curadoria um dia mantém o que conquistou.
// Função pura sobre os números; quem lê o banco é o api.mjs (curatorOf).

export const XP = { indicacao: 30, evento: 20, recuradoria: 15, avaliacao: 10, foto: 5 }

export const LEVELS = [
  { n: 0, name: 'Explorador', min: 0 },
  { n: 1, name: 'Olheiro', min: 30 },
  { n: 2, name: 'Curador', min: 120 },
  { n: 3, name: 'Curador de confiança', min: 300 },
  { n: 4, name: 'Guardião da cena', min: 700 },
  { n: 5, name: 'Lenda da cidade', min: 1500 },
]

const NICHE = {
  drinks: 'drinks', boteco: 'boteco', jazz: 'jazz', samba: 'samba', rock: 'rock', eletronica: 'eletrônica',
  gastronomia: 'gastronomia', cafe: 'café', 'ao-ar-livre': 'ao ar livre', karaoke: 'karaokê', lgbt: 'cena LGBT+', forro: 'forró',
}
// fase de testes: quem contribuiu até aqui é pioneiro
const PIONEER_UNTIL = Date.UTC(2027, 2, 1)

/**
 * s: { places, recur, reviews, photos, events, hoods: Set, niches: Map<nicho, n>, months: Set<'YYYY-MM'>, first?: ms }
 */
export function curatorProfile(s) {
  const xp = s.places * XP.indicacao + s.events * XP.evento + s.recur * XP.recuradoria + s.reviews * XP.avaliacao + s.photos * XP.foto
  const lvl = [...LEVELS].reverse().find((l) => xp >= l.min)
  const next = LEVELS.find((l) => l.min > xp) ?? null
  const topNiche = [...s.niches.entries()].sort((a, b) => b[1] - a[1])[0]
  const b = (id, name, desc, icon, cur, goal, extra = {}) => ({ id, name, desc, icon, cur: Math.min(cur, goal), goal, earned: cur >= goal, ...extra })
  const badges = [
    b('primeira-indicacao', 'Primeira indicação', 'Teve um lugar aceito no catálogo', 'pin', s.places, 1),
    b('desbravador', 'Desbravador', '5 lugares indicados e aceitos', 'compass', s.places, 5),
    b('cartografo', 'Cartógrafo', 'Indicou lugares em 3 bairros diferentes', 'map', s.hoods.size, 3),
    b('critico', 'Crítico', '10 avaliações aprovadas', 'star', s.reviews, 10),
    b('de-olho', 'De olho na cena', 'Revisou 5 lugares curados (a curadoria vence em 12 meses)', 'eye', s.recur, 5),
    b('fotografo', 'Olhar de fotógrafo', '5 fotos de lugar aprovadas', 'camera', s.photos, 5),
    b('agitador', 'Agitador', '3 eventos aprovados na agenda', 'ticket', s.events, 3),
    b('especialista', topNiche ? `Especialista em ${NICHE[topNiche[0]] ?? topNiche[0]}` : 'Especialista',
      'Indicou ou avaliou 5 lugares do mesmo estilo', 'gem', topNiche?.[1] ?? 0, 5, topNiche ? { niche: topNiche[0] } : {}),
    b('constante', 'Constante', 'Contribuiu em 3 meses diferentes', 'calendar', s.months.size, 3),
    b('pioneiro', 'Pioneiro', 'Fez curadoria na fase de testes do rolê', 'flag', s.first && s.first < PIONEER_UNTIL ? 1 : 0, 1),
  ]
  return {
    xp,
    level: { n: lvl.n, name: lvl.name, min: lvl.min },
    next: next ? { n: next.n, name: next.name, min: next.min, missing: next.min - xp } : null,
    progress: next ? (xp - lvl.min) / (next.min - lvl.min) : 1,
    counts: { places: s.places, events: s.events, recur: s.recur, reviews: s.reviews, photos: s.photos },
    badges,
    earned: badges.filter((x) => x.earned).length,
  }
}
