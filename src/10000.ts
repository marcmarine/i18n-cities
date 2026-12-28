import { createLoader } from './cities.ts'

export type {
	Cities,
	City,
	Continent,
	ContinentCode,
	Coordinates,
	Country,
	ListOptions,
	LoadOptions,
	Locale,
	Locales,
	NearbyCity,
	NearestOptions,
	Region,
} from './cities.ts'
export { LOCALES, resolveLocale } from './cities.ts'

/**
 * Loads the cities with at least 10000 people, in English or in one of the
 * `locales` the app ships. The index is built once per language and reused by
 * later calls.
 *
 * @example
 * import { loadCities } from 'i18n-cities/10000'
 *
 * const cities = await loadCities({
 *   locale: 'es',
 *   locales: { es: () => import('i18n-cities/locales/es') },
 * })
 * cities.search('londres') // [{ name: 'Londres', region: 'Inglaterra', … }]
 */
export const loadCities = createLoader(10000, () =>
	import('./data/cities-10000.ts').then((module) => module.default),
)
