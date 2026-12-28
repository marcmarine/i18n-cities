// Builds the city lists in src/data/ from the GeoNames dumps
// (https://download.geonames.org/export/dump/, CC BY 4.0)
//
// Run with `bun run build:data`. Downloads are kept in .cache/ and only
// fetched again when they are missing

import { mkdir, stat } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import {
	BASE_LOCALE,
	type BaseData,
	type CityRow,
	type ContinentCode,
	LOCALES,
	type LocaleData,
	SIZES,
} from '../src/data.ts'
import { normalize } from '../src/normalize.ts'

const DUMP_URL = 'https://download.geonames.org/export/dump/'
const root = new URL('../', import.meta.url)
const cacheDir = new URL('.cache/', root)
const dataDir = new URL('src/data/', root)

async function download(file: string) {
	const target = new URL(file, cacheDir)
	if (await Bun.file(target).exists()) return target.pathname

	console.log(`Downloading ${file}…`)
	const response = await fetch(DUMP_URL + file)
	if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
	await Bun.write(target, response)
	return target.pathname
}

// Yields the lines of a text file, or of one file inside a zip, without
// loading it whole into memory (alternateNamesV2.txt is over 700 MB)
async function* lines(path: string, entry?: string) {
	const stream = entry
		? Bun.spawn(['unzip', '-p', path, entry], { stdout: 'pipe' }).stdout
		: Bun.file(path).stream()
	const decoder = new TextDecoder()
	let buffer = ''
	for await (const chunk of stream) {
		buffer += decoder.decode(chunk, { stream: true })
		const parts = buffer.split('\n')
		buffer = parts.pop() ?? ''
		yield* parts
	}
	buffer += decoder.decode()
	if (buffer) yield buffer
}

await mkdir(cacheDir, { recursive: true })
await mkdir(new URL('locales/', dataDir), { recursive: true })

const [citiesZip, admin1File, countryFile, alternateNamesZip] =
	await Promise.all(
		[
			'cities1000.zip',
			'admin1CodesASCII.txt',
			'countryInfo.txt',
			'alternateNamesV2.zip',
		].map(download),
	)

// Continents: code → name, and geonameid → code. None of the files above maps
// one to the other, so they are listed here
const continents: Record<ContinentCode, string> = {
	AF: 'Africa',
	AN: 'Antarctica',
	AS: 'Asia',
	EU: 'Europe',
	NA: 'North America',
	OC: 'Oceania',
	SA: 'South America',
}
const continentIds = new Map<string, ContinentCode>([
	['6255146', 'AF'],
	['6255147', 'AS'],
	['6255148', 'EU'],
	['6255149', 'NA'],
	['6255150', 'SA'],
	['6255151', 'OC'],
	['6255152', 'AN'],
])

// Countries: ISO code → name, ISO code → continent, and geonameid → ISO code
const countries: Record<string, string> = {}
const countryContinents: Record<string, ContinentCode> = {}
const countryIds = new Map<string, string>()
for await (const line of lines(countryFile)) {
	if (!line || line.startsWith('#')) continue
	const cols = line.split('\t')
	countries[cols[0]] = cols[4]
	if (!(cols[8] in continents)) {
		throw new Error(`${cols[0]}: unknown continent "${cols[8]}"`)
	}
	countryContinents[cols[0]] = cols[8] as ContinentCode
	countryIds.set(cols[16], cols[0])
}

// Regions: "ES.56" → name, and geonameid → "ES.56"
const allRegions: Record<string, string> = {}
const regionIds = new Map<string, string>()
for await (const line of lines(admin1File)) {
	if (!line) continue
	const [code, name, , id] = line.split('\t')
	allRegions[code] = name
	regionIds.set(id, code)
}

// GeoNames feature codes of places that are not cities: sections of a city
// such as districts and neighbourhoods ("Ciutat Vella" in Barcelona), and
// historical, abandoned or destroyed places
// (https://www.geonames.org/export/codes.html)
const notCities = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH'])

// Cities, largest first so the lists read naturally and ties keep that order
const cities: CityRow[] = []
for await (const line of lines(citiesZip, 'cities1000.txt')) {
	if (!line) continue
	const cols = line.split('\t')
	if (notCities.has(cols[7])) continue
	cities.push([
		Number(cols[0]),
		cols[1],
		Number(cols[4]),
		Number(cols[5]),
		cols[8],
		cols[10],
		Number(cols[14]),
		cols[17],
	])
}
cities.sort((a, b) => b[6] - a[6])
const cityIds = new Set(cities.map((city) => String(city[0])))

// Every usable alternate name, per locale and place, in file order
type Candidate = { name: string; preferred: boolean; short: boolean }
const candidates = new Map<string, Map<string, Candidate[]>>(
	LOCALES.filter((locale) => locale !== BASE_LOCALE).map((locale) => [
		locale,
		new Map(),
	]),
)

// Abbreviations such as "UK", "RU" or "EE. UU."
const abbreviation = /^[\p{Lu}. ]{1,6}$/u

console.log('Reading alternate names…')
for await (const line of lines(alternateNamesZip, 'alternateNamesV2.txt')) {
	const cols = line.split('\t')
	const names = candidates.get(cols[2])
	if (!names) continue
	const id = cols[1]
	if (
		!cityIds.has(id) &&
		!regionIds.has(id) &&
		!countryIds.has(id) &&
		!continentIds.has(id)
	) {
		continue
	}
	// Colloquial and historic names
	if (cols[6] === '1' || cols[7] === '1') continue
	const name = cols[3]
	if (abbreviation.test(name)) continue

	const list = names.get(id) ?? []
	list.push({ name, preferred: cols[4] === '1', short: cols[5] === '1' })
	names.set(id, list)
}

// Cities: the preferred name; failing that, the first one that is not a
// short name. Regions and countries often have the official name as the
// preferred one, so a short name wins when it is a shortened form of it
// ("Cataluña" over "Comunidad Autónoma de Cataluña", "Türkiye" over
// "Republic of Türkiye"), but not when it is another name ("República
// Dominicana" over "Santo Domingo"). Continents follow the same rule
function choose(id: string, list: Candidate[]) {
	const preferred = list.find((candidate) => candidate.preferred)
	if (cityIds.has(id)) {
		return (preferred ?? list.find((candidate) => !candidate.short) ?? list[0])
			.name
	}
	const preferredShort = list.find(
		(candidate) => candidate.preferred && candidate.short,
	)
	if (preferredShort) return preferredShort.name
	const shorts = list.filter((candidate) => candidate.short)
	if (!preferred) return (shorts[0] ?? list[0]).name
	const official = normalize(preferred.name)
	const shortened = shorts.find((candidate) =>
		official.includes(normalize(candidate.name)),
	)
	return (shortened ?? preferred).name
}

// Only names that differ from the base ones are kept. A translation that is
// just the base name without diacritics ("Karditsa" for "Kardítsa", "Wroclaw"
// for "Wrocław") is not worth it, but one that adds them ("Meißen" for
// "Meissen") is
function differs(name: string, base: string) {
	if (name === base) return false
	return !(
		normalize(name) === normalize(base) &&
		normalize(name) === name.toLowerCase()
	)
}

// Each file is a module with the data as a JSON string, so tsc compiles it
// like any other module (no JSON import attributes) and type checking stays
// fast. JavaScriptCore loads it over twice as fast as an object literal; V8
// about 20% slower. Only quotes, backslashes and line separators need
// escaping in a single-quoted string
async function writeData(file: string, type: string, data: unknown) {
	const url = new URL(file, dataDir)
	const json = JSON.stringify(data)
	const literal = json.replace(/[\\'\u2028\u2029]/g, (char) =>
		char === '\\' || char === "'"
			? `\\${char}`
			: `\\u${char.charCodeAt(0).toString(16)}`,
	)
	const types = file.includes('/') ? '../../data.ts' : '../data.ts'
	await Bun.write(
		url,
		`// Generated by scripts/build-data.ts from GeoNames (CC BY 4.0)\n` +
			`import type { ${type} } from '${types}'\n\n` +
			`const data: ${type} = JSON.parse('${literal}')\n\n` +
			`export default data\n`,
	)
	const size = (await stat(url)).size
	const gzipped = gzipSync(json).length
	const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`
	console.log(
		`${file.padEnd(22)} ${mb(size).padStart(9)} ${mb(gzipped).padStart(9)} gzip`,
	)
}

console.log()
for (const size of SIZES) {
	const list = cities.filter((city) => city[6] >= size)
	const regions: Record<string, string> = {}
	for (const city of list) {
		const code = `${city[4]}.${city[5]}`
		if (allRegions[code]) regions[code] = allRegions[code]
	}
	const data: BaseData = {
		continents,
		countryContinents,
		countries,
		regions,
		cities: list,
	}
	await writeData(`cities-${size}.ts`, 'BaseData', data)
	console.log(`  ${list.length} cities`)
}

// Locale files cover the largest list, so they work with any size.
// cities1000 also has some smaller towns (administrative seats), which no
// list includes
for (const [locale, names] of candidates) {
	const data: LocaleData = {
		continents: {},
		countries: {},
		regions: {},
		cities: {},
	}
	for (const [id, list] of names) {
		const name = choose(id, list)
		const continent = continentIds.get(id)
		const country = countryIds.get(id)
		const region = regionIds.get(id)
		if (continent) {
			if (differs(name, continents[continent]))
				data.continents[continent] = name
		} else if (country) {
			if (differs(name, countries[country])) data.countries[country] = name
		} else if (region) {
			if (differs(name, allRegions[region])) data.regions[region] = name
		}
	}
	for (const city of cities) {
		if (city[6] < SIZES[0]) continue
		const list = names.get(String(city[0]))
		if (!list) continue
		const name = choose(String(city[0]), list)
		if (differs(name, city[1])) data.cities[city[0]] = name
	}
	await writeData(`locales/${locale}.ts`, 'LocaleData', data)
}
