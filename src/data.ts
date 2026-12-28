// Shapes of the generated files in src/data/, shared by the build script and the
// runtime

// The GeoNames names are already English, so English has no locale file:
// GeoNames' English alternate names are often official forms ("Abu Dhabi
// Island and Internal Islands City") or wrong ("Pujiang" for Puyang)
export const BASE_LOCALE = 'en'
export const LOCALES = [
	BASE_LOCALE,
	'ca',
	'de',
	'es',
	'fr',
	'it',
	'nl',
	'pt',
] as const
export const SIZES = [1000, 10000] as const

export type Locale = (typeof LOCALES)[number]
export type Size = (typeof SIZES)[number]

// GeoNames has no single America: Mexico, Central America and the Caribbean
// are in NA
export type ContinentCode = 'AF' | 'AN' | 'AS' | 'EU' | 'NA' | 'OC' | 'SA'

// Tuples instead of objects so keys are not repeated thousands of times:
// geonameid, name, latitude, longitude, country code, admin1 code,
// population, timezone
export type CityRow = [
	id: number,
	name: string,
	latitude: number,
	longitude: number,
	countryCode: string,
	regionCode: string,
	population: number,
	timezone: string,
]

export type BaseData = {
	// Continent code → name
	continents: Record<ContinentCode, string>
	// ISO 3166-1 alpha-2 code → continent code. Per country rather than per
	// city, so the rows do not grow
	countryContinents: Record<string, ContinentCode>
	// ISO 3166-1 alpha-2 code → name
	countries: Record<string, string>
	// "<country code>.<admin1 code>" → name
	regions: Record<string, string>
	// Sorted by population, largest first
	cities: CityRow[]
}

// Only the names that differ from the base data
export type LocaleData = {
	continents: Partial<Record<ContinentCode, string>>
	countries: Record<string, string>
	regions: Record<string, string>
	// geonameid → name
	cities: Record<string, string>
}
