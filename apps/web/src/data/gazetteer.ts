/* Bairros, distritos e cidades da Grande SP que as pessoas citam nos pedidos. Só nomes: a coordenada vem do
   geocode (Google, depois OpenStreetMap) na hora do pedido. Sem esta lista, "no Tatuapé" passava batido e a busca
   caía na casa de quem pediu ou nos curados de Pinheiros. */

/** nomes que também são palavras comuns: só contam depois de "no/na/em/perto d…/bairro" */
const AMBIG = new Set(['Saúde', 'República', 'Socorro', 'Pedreira', 'Limão', 'Belém', 'Paraíso', 'Sé', 'Lapa', 'Luz', 'Glória', 'Campo Grande', 'Santos', 'Penha', 'Pari', 'Carrão', 'Jardins', 'Aclimação', 'Cambuci', 'Bom Retiro', 'Mandaqui', 'Perus', 'Anhanguera', 'Brooklin', 'Pompeia', 'Sumaré', 'Paraisópolis', 'Interlagos'])

/** cidade fora da capital: o geocode leva o nome da cidade, não "São Paulo" */
export const CITIES = new Set(['Guarulhos', 'Osasco', 'Santo André', 'São Bernardo do Campo', 'São Bernardo', 'São Caetano do Sul', 'São Caetano', 'Diadema', 'Mauá', 'Barueri', 'Alphaville',
  'Taboão da Serra', 'Cotia', 'Carapicuíba', 'Mogi das Cruzes', 'Suzano', 'Itaquaquecetuba', 'Ferraz de Vasconcelos', 'Poá', 'Embu das Artes', 'Ribeirão Pires', 'Santana de Parnaíba',
  'Caieiras', 'Franco da Rocha', 'Arujá', 'Campinas', 'Santos', 'Jundiaí', 'Sorocaba', 'São José dos Campos', 'Guarujá', 'Praia Grande', 'São Vicente'])

const NAMES = [
  // centro
  'Sé', 'República', 'Bom Retiro', 'Santa Ifigênia', 'Luz', 'Cambuci', 'Aclimação', 'Glória', 'Vila Buarque', 'Higienópolis', 'Bela Vista', 'Cerqueira César', 'Jardim Paulista', 'Jardins', 'Jardim América', 'Jardim Europa',
  // zona oeste
  'Perdizes', 'Pompeia', 'Lapa', 'Vila Romana', 'Água Branca', 'Sumaré', 'Alto de Pinheiros', 'Vila Leopoldina', 'Jaguaré', 'Butantã', 'Cidade Universitária', 'Rio Pequeno', 'Raposo Tavares',
  'Vila Sônia', 'Morumbi', 'Paraisópolis', 'Jaguara', 'Vila Anastácio', 'Vila Ipojuca',
  // zona sul
  'Paraíso', 'Vila Olímpia', 'Moema', 'Indianópolis', 'Planalto Paulista', 'Vila Clementino', 'Saúde', 'Vila Gumercindo', 'Jabaquara', 'Cursino', 'Ipiranga', 'Sacomã', 'Campo Belo', 'Brooklin',
  'Chácara Santo Antônio', 'Santo Amaro', 'Granja Julieta', 'Vila Andrade', 'Campo Limpo', 'Capão Redondo', 'Jardim São Luís', 'Jardim Ângela', 'Socorro', 'Interlagos', 'Cidade Dutra', 'Grajaú',
  'Pedreira', 'Cidade Ademar', 'Campo Grande', 'Parelheiros', 'Marsilac', 'Vila Mascote', 'Jardim Marajoara',
  // zona norte
  'Santana', 'Tucuruvi', 'Mandaqui', 'Casa Verde', 'Limão', 'Cachoeirinha', 'Freguesia do Ó', 'Brasilândia', 'Pirituba', 'São Domingos', 'Jaraguá', 'Perus', 'Anhanguera', 'Vila Guilherme',
  'Vila Maria', 'Vila Medeiros', 'Jaçanã', 'Tremembé', 'Água Fria', 'Parada Inglesa', 'Lauzane Paulista', 'Imirim', 'Horto Florestal',
  // zona leste
  'Brás', 'Pari', 'Belém', 'Belenzinho', 'Tatuapé', 'Anália Franco', 'Jardim Anália Franco', 'Carrão', 'Vila Carrão', 'Água Rasa', 'Vila Formosa', 'Aricanduva', 'Penha', 'Penha de França',
  'Vila Matilde', 'Artur Alvim', 'Cangaíba', 'Ponte Rasa', 'Ermelino Matarazzo', 'Vila Jacuí', 'São Miguel Paulista', 'Jardim Helena', 'Itaim Paulista', 'Vila Curuçá', 'Itaquera',
  'Cidade Líder', 'Parque do Carmo', 'José Bonifácio', 'Guaianases', 'Lajeado', 'Cidade Tiradentes', 'Iguatemi', 'São Rafael', 'São Mateus', 'Sapopemba', 'São Lucas', 'Vila Ema', 'Vila Alpina',
  'Quarta Parada', 'Vila Esperança', 'Chácara Klabin', 'Vila Diva', 'Vila Zelina',
  'Zona Leste', 'Zona Oeste', 'Zona Sul', 'Zona Norte',
  ...CITIES,
]

export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const ENTRIES = NAMES.map((name) => ({ name, key: norm(name) })).sort((a, b) => b.key.length - a.key.length)
const PREP = '(?:no|na|em|pelo|pela|perto d[aoe]|pertinho d[aoe]|proximo (?:a|ao|da|do|de)|regiao d[aoe]|lado d[aoe]|bairro|zona|pro|pra)'

/** lugar conhecido citado no texto (normalizado, com espaços nas pontas); o nome mais longo vence
 *  ("Itaim Paulista" antes de "Itaim", "Penha de França" antes de "Penha") */
export function gazetteerHit(joined: string): string | undefined {
  for (const e of ENTRIES) {
    if (!joined.includes(` ${e.key} `)) continue
    if (AMBIG.has(e.name) && !new RegExp(`\\b${PREP}\\s+${e.key.replace(/ /g, '\\s+')}\\b`).test(joined)) continue
    return e.name
  }
  return undefined
}

/** texto pro geocode: bairro da capital leva "São Paulo - SP"; cidade da Grande SP leva só o estado */
export const geocodeQuery = (name: string) => (CITIES.has(name) ? `${name} - SP` : `${name}, São Paulo - SP`)
export const isGazetteer = (name: string) => NAMES.includes(name)
