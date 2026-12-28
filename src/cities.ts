import {
	BASE_LOCALE,
	type BaseData,
	type ContinentCode,
	LOCALES,
	type Locale,
	type LocaleData,
	SIZES,
	type Size,
} from './data.ts'
import { normalize } from './normalize.ts'

export type { ContinentCode, Locale, Size }
export { LOCALES, SIZES }

export type City = {
	// GeoNames id
	id: number
	name: string
	region: string
	// GeoNames code, e.g. "ES.56". Not ISO 3166-2, and it may change when the
	// data is updated. Missing when GeoNames does not name the region
	regionCode?: string
	country: string
	// ISO 3166-1 alpha-2
	countryCode: string
	// Of the country, so all of Russia is in Europe. Mexico, Central America
	// and the Caribbean are in North America
	continent: string
	continentCode: ContinentCode
	latitude: number
	longitude: number
	population: number
	// IANA time zone, e.g. "Europe/Madrid"
	timezone: string
}

// Degrees. A `City` or the browser's `GeolocationCoordinates` also fit
export type Coordinates = { latitude: number; longitude: number }

// Distance in km from the point given to `nearest`
export type NearbyCity = City & { distance: number }

export type NearestOptions = {
	limit?: number
	// In km
	maxDistance?: number
}

export type Continent = { code: ContinentCode; name: string }
export type Country = {
	code: string
	name: string
	continentCode: ContinentCode
}
export type Region = {
	code: string
	name: string
	countryCode: string
}

// Codes, not names. A city has to match all the given ones
export type ListOptions = {
	continent?: ContinentCode
	country?: string
	region?: string
	limit?: number
}

// Imports of the translations an app ships, e.g.
// `{ es: () => import('i18n-cities/locales/es') }`. English needs none
export type Locales = {
	[locale in Exclude<Locale, typeof BASE_LOCALE>]?: () => Promise<{
		default: LocaleData
	}>
}

export type LoadOptions = {
	// BCP 47 tag; only the language is used ("es-MX" → "es"). Languages that
	// are not in `locales` fall back to English
	locale?: string
	locales?: Locales
}

export type Cities = {
	locale: Locale
	size: Size
	// Every city, largest first
	all: readonly City[]
	// Cities whose name, region or country (in the chosen language or the base
	// one) contain every word of the query. Exact names go first, then names
	// that start with the query, then the rest; ties by population
	search(query: string, options?: { limit?: number }): City[]
	// The city with that GeoNames id, or undefined if it is not in the list
	get(id: number): City | undefined
	// The cities closest to a point, nearest first, with their distance in km.
	// Ties go to the larger city
	nearest(point: Coordinates, options?: NearestOptions): NearbyCity[]
	// Continents, countries and regions with cities in the list, sorted by name
	// in the chosen language
	continents(): Continent[]
	countries(options?: { continent?: ContinentCode }): Country[]
	regions(options?: { country?: string }): Region[]
	// Largest first. Every match unless there is a `limit`
	list(options?: ListOptions): City[]
}

export function resolveLocale(locale = 'en'): Locale {
	const language = locale.split(/[-_]/)[0].toLowerCase()
	return (LOCALES as readonly string[]).includes(language)
		? (language as Locale)
		: 'en'
}

const noTranslations: LocaleData = {
	continents: {},
	countries: {},
	regions: {},
	cities: {},
}

// Shared by every entry point, so a list and locale are indexed once whichever
// one loads them
const loaded = new Map<string, Promise<Cities>>()

// Each entry point passes the import of its own list, and apps pass the
// translations they ship, so bundlers only see those
export function createLoader(size: Size, importBase: () => Promise<BaseData>) {
	return ({ locale, locales = {} }: LoadOptions = {}): Promise<Cities> => {
		const language = resolveLocale(locale)
		const importLocale =
			language === BASE_LOCALE ? undefined : locales[language]
		const resolved = importLocale ? language : BASE_LOCALE
		const key = `${resolved}:${size}`
		let cities = loaded.get(key)
		if (!cities) {
			cities = Promise.all([
				importBase(),
				importLocale?.().then((module) => module.default) ?? noTranslations,
			]).then(([base, translations]) =>
				createCities(resolved, size, base, translations),
			)
			cities.catch(() => loaded.delete(key))
			loaded.set(key, cities)
		}
		return cities
	}
}

function createCities(
	locale: Locale,
	size: Size,
	base: BaseData,
	translations: LocaleData,
): Cities {
	const count = base.cities.length
	const all: City[] = new Array(count)
	const byId = new Map<number, City>()
	// Normalized names (translated and base) used to rank the matches
	const names: string[][] = new Array(count)
	// Every searchable field joined by newlines. Query words never contain
	// whitespace, so a word can only match within one field
	const haystacks: string[] = new Array(count)

	for (let i = 0; i < count; i++) {
		const [
			id,
			baseName,
			latitude,
			longitude,
			countryCode,
			admin1,
			population,
			timezone,
		] = base.cities[i]
		const regionCode = `${countryCode}.${admin1}`
		const baseRegion = base.regions[regionCode]
		const baseCountry = base.countries[countryCode] ?? countryCode
		const continentCode = base.countryContinents[countryCode]
		const city: City = {
			id,
			name: translations.cities[id] ?? baseName,
			region: translations.regions[regionCode] ?? baseRegion ?? '',
			regionCode: baseRegion ? regionCode : undefined,
			country: translations.countries[countryCode] ?? baseCountry,
			countryCode,
			continent:
				translations.continents[continentCode] ??
				base.continents[continentCode],
			continentCode,
			latitude,
			longitude,
			population,
			timezone,
		}
		all[i] = city
		byId.set(id, city)

		const cityNames = unique([normalize(city.name), normalize(baseName)])
		names[i] = cityNames
		haystacks[i] = unique([
			...cityNames,
			normalize(city.region),
			normalize(baseRegion ?? ''),
			normalize(city.country),
			normalize(baseCountry),
		]).join('\n')
	}

	// x, y, z of each city on the unit sphere, built on the first call to
	// `nearest` so lists that are only searched pay nothing for it
	let points: Float64Array | undefined

	// Also built on the first call that needs it
	let places: Places | undefined
	const getPlaces = () => {
		places ??= groupPlaces(all, locale)
		return places
	}

	return {
		locale,
		size,
		all,

		get(id) {
			return byId.get(id)
		},

		nearest(
			{ latitude, longitude },
			{ limit = 20, maxDistance = Infinity } = {},
		) {
			if (
				!Number.isFinite(latitude) ||
				!Number.isFinite(longitude) ||
				Math.abs(latitude) > 90
			) {
				throw new RangeError(`Invalid coordinates: ${latitude}, ${longitude}`)
			}
			const wanted = Math.floor(limit)
			if (!(wanted >= 1) || !(maxDistance >= 0)) return []

			if (!points) {
				points = new Float64Array(count * 3)
				for (let i = 0; i < count; i++) {
					points.set(toPoint(all[i].latitude, all[i].longitude), i * 3)
				}
			}
			const [x, y, z] = toPoint(latitude, longitude)
			// Cities are ranked by the squared length of the chord through the
			// sphere, which grows with the great-circle distance, so the order is
			// exact and needs no trigonometry per city
			const maxScore =
				maxDistance >= Math.PI * EARTH_RADIUS
					? Infinity
					: (2 * Math.sin(maxDistance / EARTH_RADIUS / 2)) ** 2
			const { heap, scores } = closest(points, x, y, z, maxScore, wanted)

			return heap
				.map((index, k) => ({ index, score: scores[k] }))
				.sort((a, b) => a.score - b.score || a.index - b.index)
				.map(({ index, score }) => ({
					...all[index],
					// Chord to great-circle arc
					distance:
						2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(score) / 2)),
				}))
		},

		continents() {
			return [...getPlaces().continents]
		},

		countries({ continent } = {}) {
			return getPlaces().countries.filter(
				(country) =>
					continent === undefined || country.continentCode === continent,
			)
		},

		regions({ country } = {}) {
			return getPlaces().regions.filter(
				(region) => country === undefined || region.countryCode === country,
			)
		},

		list({ continent, country, region, limit = Infinity } = {}) {
			let cities: readonly City[] = all
			if (region !== undefined) {
				cities = getPlaces().byRegion.get(region) ?? []
			} else if (country !== undefined) {
				cities = getPlaces().byCountry.get(country) ?? []
			}
			return cities
				.filter(
					(city) =>
						(country === undefined || city.countryCode === country) &&
						(continent === undefined || city.continentCode === continent),
				)
				.slice(0, limit)
		},

		search(query, { limit = 20 } = {}) {
			const words = normalize(query).split(/\s+/).filter(Boolean)
			if (!words.length) return []

			// The list is sorted by population, so a stable sort by rank keeps the
			// largest cities first within each rank
			const matches: { index: number; rank: number }[] = []
			for (let i = 0; i < count; i++) {
				const haystack = haystacks[i]
				if (words.every((word) => haystack.includes(word))) {
					matches.push({ index: i, rank: rank(names[i], words) })
				}
			}
			return matches
				.sort((a, b) => a.rank - b.rank)
				.slice(0, limit)
				.map(({ index }) => all[index])
		},
	}
}

type Places = {
	continents: Continent[]
	countries: Country[]
	regions: Region[]
	byCountry: Map<string, City[]>
	byRegion: Map<string, City[]>
}

function groupPlaces(all: City[], locale: Locale): Places {
	const continents = new Map<ContinentCode, Continent>()
	const countries: Country[] = []
	const regions: Region[] = []
	const byCountry = new Map<string, City[]>()
	const byRegion = new Map<string, City[]>()

	for (const city of all) {
		const { continentCode, countryCode, regionCode } = city
		const inCountry = byCountry.get(countryCode)
		if (inCountry) {
			inCountry.push(city)
		} else {
			byCountry.set(countryCode, [city])
			countries.push({ code: countryCode, name: city.country, continentCode })
			continents.set(continentCode, {
				code: continentCode,
				name: city.continent,
			})
		}

		if (!regionCode) continue
		const inRegion = byRegion.get(regionCode)
		if (inRegion) {
			inRegion.push(city)
		} else {
			byRegion.set(regionCode, [city])
			regions.push({ code: regionCode, name: city.region, countryCode })
		}
	}

	const { compare } = new Intl.Collator(locale)
	const byName = (a: { name: string }, b: { name: string }) =>
		compare(a.name, b.name)
	return {
		continents: [...continents.values()].sort(byName),
		countries: countries.sort(byName),
		regions: regions.sort(byName),
		byCountry,
		byRegion,
	}
}

const RADIANS = Math.PI / 180
// Mean radius, km
const EARTH_RADIUS = 6371

// Point on the unit sphere for a latitude and longitude in degrees
function toPoint(latitude: number, longitude: number) {
	const lat = latitude * RADIANS
	const lon = longitude * RADIANS
	return [
		Math.cos(lat) * Math.cos(lon),
		Math.cos(lat) * Math.sin(lon),
		Math.sin(lat),
	]
}

// The `wanted` points closest to x, y, z within `maxScore`, unsorted. A
// max-heap keeps the best seen, worst on top. Outside `createCities` because
// engines optimize this loop much better in a function of its own
function closest(
	points: Float64Array,
	x: number,
	y: number,
	z: number,
	maxScore: number,
	wanted: number,
) {
	const heap: number[] = []
	const scores: number[] = []
	// Farther, or as far and smaller (later in the list)
	const worse = (a: number, b: number) =>
		scores[a] > scores[b] || (scores[a] === scores[b] && heap[a] > heap[b])
	const swap = (a: number, b: number) => {
		const score = scores[a]
		scores[a] = scores[b]
		scores[b] = score
		const index = heap[a]
		heap[a] = heap[b]
		heap[b] = index
	}

	for (let i = 0, j = 0; j < points.length; i++, j += 3) {
		const dx = points[j] - x
		const dy = points[j + 1] - y
		const dz = points[j + 2] - z
		const score = dx * dx + dy * dy + dz * dz
		if (score > maxScore) continue

		if (heap.length < wanted) {
			// Sift up
			let child = heap.push(i) - 1
			scores[child] = score
			while (child > 0) {
				const parent = (child - 1) >> 1
				if (!worse(child, parent)) break
				swap(child, parent)
				child = parent
			}
		} else if (score < scores[0]) {
			// Replace the worst and sift down. Equal scores never get in, so the
			// earlier, larger city stays
			heap[0] = i
			scores[0] = score
			let parent = 0
			for (;;) {
				const left = 2 * parent + 1
				const right = left + 1
				let worst = parent
				if (left < wanted && worse(left, worst)) worst = left
				if (right < wanted && worse(right, worst)) worst = right
				if (worst === parent) break
				swap(parent, worst)
				parent = worst
			}
		}
	}
	return { heap, scores }
}

function unique(values: string[]) {
	return [...new Set(values.filter(Boolean))]
}

// 0 when a name is the query (or its leading words, so "madrid spain" ranks
// Madrid as exact), 1 when a name starts with them, 2 otherwise
function rank(names: string[], words: string[]) {
	let best = 2
	for (let length = words.length; length > 0; length--) {
		const prefix = words.slice(0, length).join(' ')
		for (const name of names) {
			if (name === prefix) return 0
			if (name.startsWith(prefix)) best = 1
		}
	}
	return best
}
