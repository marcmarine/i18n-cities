import { describe, expect, test } from 'bun:test'
import { type City, loadCities, resolveLocale, SIZES } from '.'

const label = (city: City) => [city.name, city.region, city.country].join(', ')

// Great-circle distance in km, to check `nearest` against
function haversine(latitude: number, longitude: number, city: City) {
	const radians = Math.PI / 180
	const lat1 = latitude * radians
	const lat2 = city.latitude * radians
	const sinLat = Math.sin((lat2 - lat1) / 2)
	const sinLon = Math.sin(((city.longitude - longitude) * radians) / 2)
	const a = sinLat ** 2 + Math.cos(lat1) * Math.cos(lat2) * sinLon ** 2
	return 2 * 6371 * Math.asin(Math.sqrt(a))
}

describe.each(SIZES)('loadCities, size %d', (size) => {
	const english = loadCities({ locale: 'en', size })
	const spanish = loadCities({ locale: 'es', size })

	test('returns nothing for an empty query', async () => {
		expect((await english).search('  ')).toEqual([])
	})

	test('translates city, region and country names', async () => {
		const [enCity] = (await english).search('barcelona')
		const [esCity] = (await spanish).search('barcelona')
		expect(label(enCity)).toBe('Barcelona, Catalonia, Spain')
		expect(label(esCity)).toBe('Barcelona, Cataluña, España')
	})

	test.each([
		['ca', 'Moscou', 'Espanya'],
		['de', 'Moskau', 'Spanien'],
		['fr', 'Moscou', 'Espagne'],
		['it', 'Mosca', 'Spagna'],
		['nl', 'Moskou', 'Spanje'],
		['pt', 'Moscovo', 'Espanha'],
	])('translates to %s', async (locale, moscow, spain) => {
		const cities = await loadCities({ locale, size })
		expect(cities.search('moscow')[0]?.name).toBe(moscow)
		expect(cities.search('madrid')[0]?.country).toBe(spain)
	})

	test.each([
		['en', 'Europe', 'North America', 'South America'],
		['ca', 'Europa', 'Amèrica del Nord', 'Amèrica del Sud'],
		['de', 'Europa', 'Nordamerika', 'Südamerika'],
		['es', 'Europa', 'América del Norte', 'América del Sur'],
		['fr', 'Europe', 'Amérique du Nord', 'Amérique du Sud'],
		['it', 'Europa', 'America settentrionale', 'America meridionale'],
		['nl', 'Europa', 'Noord-Amerika', 'Zuid-Amerika'],
		['pt', 'Europa', 'América do Norte', 'América do Sul'],
	])('names the continents in %s', async (locale, europe, north, south) => {
		const cities = await loadCities({ locale, size })
		const continent = (query: string) => {
			const [city] = cities.search(query)
			return [city.continentCode, city.continent]
		}
		expect(continent('madrid spain')).toEqual(['EU', europe])
		expect(continent('mexico city')).toEqual(['NA', north])
		expect(continent('buenos aires')).toEqual(['SA', south])
	})

	test('gives every city a continent', async () => {
		const cities = await spanish
		expect(
			cities.all.filter((city) => !city.continentCode || !city.continent),
		).toEqual([])
	})

	test('does not search by continent', async () => {
		expect((await english).search('madrid europe')).toEqual([])
	})

	test('gives the region code in any language', async () => {
		for (const cities of [await english, await spanish]) {
			expect(cities.search('barcelona')[0].regionCode).toBe('ES.56')
		}
	})

	test('has a region code only when the region has a name', async () => {
		const cities = await spanish
		expect(
			cities.all.filter((city) => !city.regionCode !== !city.region),
		).toEqual([])
		expect(cities.search('singapore')[0].regionCode).toBeUndefined()
	})

	test('lists continents by name', async () => {
		// No city in Antarctica
		expect((await spanish).continents()).toEqual([
			{ code: 'AF', name: 'África' },
			{ code: 'NA', name: 'América del Norte' },
			{ code: 'SA', name: 'América del Sur' },
			{ code: 'AS', name: 'Asia' },
			{ code: 'EU', name: 'Europa' },
			{ code: 'OC', name: 'Oceanía' },
		])
	})

	test('lists the countries of a continent', async () => {
		const cities = await spanish
		const countries = cities.countries({ continent: 'SA' })
		expect(countries[0]).toEqual({
			code: 'AR',
			name: 'Argentina',
			continentCode: 'SA',
		})
		expect(countries.every((c) => c.continentCode === 'SA')).toBe(true)
		expect(cities.countries().length).toBeGreaterThan(countries.length)
	})

	test('lists the regions of a country', async () => {
		const cities = await spanish
		const regions = cities.regions({ country: 'AR' })
		expect(regions).toContainEqual({
			code: 'AR.05',
			name: 'Córdoba',
			countryCode: 'AR',
		})
		expect(regions.every((r) => r.countryCode === 'AR')).toBe(true)
		expect(cities.regions({ country: 'SG' })).toEqual([])
		expect(cities.regions({ country: 'XX' })).toEqual([])
	})

	test('lists the cities of a region, largest first', async () => {
		const cities = await spanish
		const expected = cities.all.filter((city) => city.regionCode === 'AR.05')
		expect(expected[0].name).toBe('Córdoba')
		expect(cities.list({ region: 'AR.05' })).toEqual(expected)
		expect(cities.list({ country: 'AR', region: 'AR.05' })).toEqual(expected)
	})

	test('lists cities that match every filter', async () => {
		const cities = await spanish
		expect(cities.list({ continent: 'EU', country: 'AR' })).toEqual([])
		expect(cities.list({ country: 'ES', region: 'AR.05' })).toEqual([])
		expect(cities.list({ country: 'XX' })).toEqual([])
		expect(cities.list({ region: 'XX.01' })).toEqual([])
		expect(cities.list({ country: 'SG' })).toEqual(
			cities.all.filter((city) => city.countryCode === 'SG'),
		)
	})

	test('lists every city by default, as a copy', async () => {
		const cities = await spanish
		expect(cities.list()).toEqual([...cities.all])
		expect(cities.list()).not.toBe(cities.all)
	})

	test('leaves out districts and neighbourhoods', async () => {
		const cities = await english
		expect(cities.search('ciutat vella')).toEqual([])
		expect(cities.search('eixample')).toEqual([])
	})

	test('uses the GeoNames names in English', async () => {
		const cities = await english
		expect(cities.search('abu dhabi')[0]?.name).toBe('Abu Dhabi')
		expect(cities.search('puyang')[0]?.name).toBe('Puyang')
		expect(cities.search('hyderabad')[0]?.name).toBe('Hyderabad')
	})

	test('finds cities by their translated name', async () => {
		const [city] = (await spanish).search('Londres')
		expect(label(city)).toBe('Londres, Inglaterra, Reino Unido')
	})

	test('keeps finding cities by their base name', async () => {
		expect((await spanish).search('London')[0].name).toBe('Londres')
	})

	test('matches translated and base country names', async () => {
		expect((await spanish).search('Madrid España')[0].name).toBe('Madrid')
		expect((await spanish).search('Madrid Spain')[0].name).toBe('Madrid')
	})

	test('ignores diacritics and case', async () => {
		const [city] = (await spanish).search('kyoto japon')
		expect(city.name).toBe('Kioto')
		expect(city.country).toBe('Japón')
	})

	test.each([
		['bialystok', 'Białystok'],
		['tromso', 'Tromsø'],
		['hafnarfjordur', 'Hafnarfjörður'],
	])('matches letters that are not decomposable: %s', async (query, name) => {
		expect((await english).search(query)[0]?.name).toBe(name)
	})

	test('ranks exact names before names that start with the query', async () => {
		// Every city called Paris goes before "Parish" or "Parisot"
		const results = (await english).search('Paris')
		expect(results[0].name).toBe('Paris')
		expect(results[0].countryCode).toBe('FR')
		const firstPrefixed = results.findIndex((city) => city.name !== 'Paris')
		expect(
			results.slice(firstPrefixed).every((city) => city.name !== 'Paris'),
		).toBe(true)
	})

	test('ranks larger cities first among equal matches', async () => {
		const results = (await english).search('Córdoba')
		expect(results[0].countryCode).toBe('AR')
	})

	test('limits the number of results', async () => {
		expect((await english).search('san', { limit: 3 })).toHaveLength(3)
	})

	test('gets a city by its id', async () => {
		const [city] = (await spanish).search('Londres')
		expect((await spanish).get(city.id)).toBe(city)
		expect((await english).get(city.id)?.name).toBe('London')
	})

	test('gets nothing for an unknown id', async () => {
		expect((await english).get(-1)).toBeUndefined()
	})

	test('includes coordinates, population and time zone', async () => {
		const [city] = (await english).search('barcelona')
		expect(city.timezone).toBe('Europe/Madrid')
		expect(city.countryCode).toBe('ES')
		expect(city.latitude).toBeCloseTo(41.39, 1)
		expect(city.longitude).toBeCloseTo(2.16, 1)
		expect(city.population).toBeGreaterThan(1_000_000)
	})

	test('finds the nearest city to a point', async () => {
		const [city] = (await spanish).nearest({
			latitude: 41.3874,
			longitude: 2.1686,
		})
		expect(label(city)).toBe('Barcelona, Cataluña, España')
		expect(city.distance).toBeLessThan(2)
	})

	test('takes a city as the point', async () => {
		const cities = await english
		const [madrid] = cities.search('madrid')
		const [itself] = cities.nearest(madrid)
		expect(itself).toEqual({ ...madrid, distance: 0 })
	})

	test('measures great-circle distances in km', async () => {
		const cities = await english
		const [madrid] = cities.search('madrid')
		const [{ id }] = cities.search('barcelona')
		const barcelona = cities
			.nearest(madrid, { limit: Infinity, maxDistance: 600 })
			.find((city) => city.id === id)
		expect(barcelona?.distance).toBeCloseTo(505, -1)
	})

	test('sorts by distance and limits the results', async () => {
		const results = (await english).nearest(
			{ latitude: 48.8566, longitude: 2.3522 },
			{ limit: 5 },
		)
		expect(results).toHaveLength(5)
		const distances = results.map((city) => city.distance)
		expect(distances).toEqual(distances.toSorted((a, b) => a - b))
		expect((await english).nearest(results[0])).toHaveLength(20)
	})

	test('wraps around the antimeridian', async () => {
		const cities = await english
		const [east] = cities.nearest({ latitude: -16.5, longitude: 179.99 })
		const [west] = cities.nearest({ latitude: -16.5, longitude: -179.99 })
		const [wrapped] = cities.nearest({ latitude: -16.5, longitude: 540.01 })
		expect(east.countryCode).toBe('FJ')
		expect(east.distance).toBeLessThan(300)
		expect(west.id).toBe(east.id)
		// The two points are 2.1 km apart
		expect(Math.abs(west.distance - east.distance)).toBeLessThan(2.2)
		expect(wrapped.id).toBe(west.id)
		expect(wrapped.distance).toBeCloseTo(west.distance, 6)
	})

	test.each([
		// Far from any city, where approximations pick the wrong one
		[-80, 40],
		[-80, -150],
		[-70, 100],
		[-50, 70],
		[0, -140],
		[85, 30],
		[65, -179.5],
		[45, 10],
	])('finds the closest city to %d, %d', async (latitude, longitude) => {
		const cities = await english
		const exact = cities.all
			.map((city) => ({ city, distance: haversine(latitude, longitude, city) }))
			.reduce((best, next) => (next.distance < best.distance ? next : best))
		const [nearest] = cities.nearest({ latitude, longitude })
		expect(nearest.id).toBe(exact.city.id)
		expect(nearest.distance).toBeCloseTo(exact.distance, 6)
	})

	test('leaves out cities farther than maxDistance', async () => {
		const cities = await english
		const ocean = { latitude: 0, longitude: -140 }
		expect(cities.nearest(ocean, { maxDistance: 100 })).toEqual([])
		const near = cities.nearest(
			{ latitude: 41.3874, longitude: 2.1686 },
			{ limit: Infinity, maxDistance: 20 },
		)
		expect(near.length).toBeGreaterThan(1)
		expect(near.every((city) => city.distance <= 20)).toBe(true)
	})

	test('returns every city when the limit is unbounded', async () => {
		const cities = await english
		const results = cities.nearest(
			{ latitude: 0, longitude: 0 },
			{ limit: Infinity },
		)
		expect(results).toHaveLength(cities.all.length)
	})

	test('returns nothing for a limit under 1', async () => {
		expect(
			(await english).nearest({ latitude: 0, longitude: 0 }, { limit: 0 }),
		).toEqual([])
	})

	test.each([
		[Number.NaN, 0],
		[0, Number.POSITIVE_INFINITY],
		[91, 0],
	])('rejects invalid coordinates: %d, %d', async (latitude, longitude) => {
		const cities = await english
		expect(() => cities.nearest({ latitude, longitude })).toThrow(RangeError)
	})
})

describe('loadCities', () => {
	test('reuses the index for the same locale and size', () => {
		expect(loadCities({ locale: 'es', size: 10000 })).toBe(
			loadCities({ locale: 'es-ES', size: 10000 }),
		)
	})

	test('only the 1000 list includes towns under 10000 people', async () => {
		const from1000 = await loadCities({ size: 1000 })
		const from10000 = await loadCities({ size: 10000 })
		expect(from1000.all.length).toBeGreaterThan(from10000.all.length)
		expect(from10000.all.every((city) => city.population >= 10000)).toBe(true)
	})
})

describe('resolveLocale', () => {
	test('keeps only the language', () => {
		expect(resolveLocale('es-MX')).toBe('es')
	})

	test('falls back to English', () => {
		expect(resolveLocale('xx')).toBe('en')
		expect(resolveLocale()).toBe('en')
	})
})
