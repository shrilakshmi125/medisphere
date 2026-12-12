import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { haversineDistanceKm } from '../utils/geo.js';

export interface GeocodedLocation {
  displayName: string;
  address: string;
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  latitude: number;
  longitude: number;
}

export interface HealthcareFacility {
  id: string;
  name: string;
  type: 'hospital' | 'pharmacy' | 'clinic';
  address: string | null;
  phone: string | null;
  openingHours: string | null;
  openingHoursVerified: boolean;
  latitude: number;
  longitude: number;
  distanceKm: number;
  source: 'OpenStreetMap';
}

let nextNominatimRequestAt = 0;
const facilityCache = new Map<string, { expiresAt: number; facilities: HealthcareFacility[] }>();

const overpassEndpoints = [
  env.overpassApiUrl,
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
].filter((url, index, urls) => Boolean(url) && urls.indexOf(url) === index);

async function fetchProvider(
  url: string,
  init: RequestInit,
  provider: string,
  retries = 0
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      if (response.ok) return response;
      lastError = new Error(`${provider} returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timeout);
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  console.error(`[location] ${provider} provider failed:`, lastError instanceof Error ? lastError.message : lastError);
  throw new AppError(`${provider} provider request timed out or failed`, 502);
}

export async function geocodeAddress(query: string): Promise<GeocodedLocation[]> {
  const delay = Math.max(0, nextNominatimRequestAt - Date.now());
  nextNominatimRequestAt = Date.now() + delay + 1000;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

  const url = `${env.nominatimApiUrl.replace(/\/+$/, '')}/search?format=json&addressdetails=1&limit=5&q=${encodeURIComponent(query)}`;
  const response = await fetchProvider(url, {
    headers: {
      'User-Agent': env.geocodingUserAgent,
      Accept: 'application/json'
    }
  }, 'Geocoding');

  if (!response.ok) {
    throw new AppError('Geocoding provider is temporarily unavailable', 502);
  }

  let items: Array<{
    display_name: string;
    lat: string;
    lon: string;
    address?: Record<string, string>;
  }>;
  try {
    const body: unknown = await response.json();
    if (!Array.isArray(body)) throw new Error('Invalid geocoding response');
    items = body as typeof items;
  } catch {
    throw new AppError('Geocoding provider returned an invalid response', 502);
  }

  return items.flatMap((item) => {
    const latitude = Number(item.lat);
    const longitude = Number(item.lon);
    if (
      typeof item.display_name !== 'string' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return [];
    }
    const addr = item.address ?? {};
    return [{
      displayName: item.display_name,
      address: item.display_name,
      city: addr.city || addr.town || addr.village || addr.county || null,
      state: addr.state || null,
      country: addr.country || null,
      postalCode: addr.postcode || null,
      latitude,
      longitude
    }];
  });
}

export async function discoverNearbyFacilities(params: {
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  facilityType?: 'hospital' | 'pharmacy' | 'all';
}): Promise<HealthcareFacility[]> {
  const radius = Math.min(Math.max(params.radiusMeters ?? 5000, 500), 25000);
  const type = params.facilityType ?? 'all';
  const cacheKey = `${params.latitude.toFixed(4)}:${params.longitude.toFixed(4)}:${radius}:${type}`;
  const cached = facilityCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.facilities;

  const filters: string[] = [];
  if (type === 'hospital' || type === 'all') {
    filters.push(
      `node["amenity"~"hospital|clinic"](around:${radius},${params.latitude},${params.longitude});`,
      `way["amenity"~"hospital|clinic"](around:${radius},${params.latitude},${params.longitude});`
    );
  }
  if (type === 'pharmacy' || type === 'all') {
    filters.push(
      `node["amenity"="pharmacy"](around:${radius},${params.latitude},${params.longitude});`,
      `way["amenity"="pharmacy"](around:${radius},${params.latitude},${params.longitude});`
    );
  }

  const overpassQuery = `[out:json][timeout:15];(${filters.join('')});out center tags 40;`;
  let response: Response | null = null;

  for (const endpoint of overpassEndpoints) {
    try {
      response = await fetchProvider(endpoint, {
        method: 'POST',
        headers: {
          'User-Agent': env.geocodingUserAgent,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: `data=${encodeURIComponent(overpassQuery)}`
      }, 'Healthcare facility discovery', 1);
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.toLowerCase().includes('json')) {
        response = null;
        continue;
      }
      break;
    } catch {
      // Try the next public endpoint.
    }
  }

  if (!response) {
    console.warn('[location] Overpass endpoints unavailable; trying real OSM/Nominatim facility fallback');
    const fallbackFacilities = await discoverFacilitiesWithNominatim(params.latitude, params.longitude, radius, type);
    facilityCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, facilities: fallbackFacilities });
    return fallbackFacilities;
  }

  let data: {
    elements?: Array<{
      id: number;
      type: string;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  };
  try {
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !Array.isArray((body as { elements?: unknown }).elements)) {
      throw new Error('Invalid facility response');
    }
    data = body as typeof data;
  } catch {
    throw new AppError('Facility discovery provider returned an invalid response', 502);
  }

  const elements = data.elements ?? [];
  const results: HealthcareFacility[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = tags.name?.trim();
    if (!name) continue; // Never invent unnamed facilities

    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;

    const amenity = tags.amenity;
    const facilityCategory: 'hospital' | 'pharmacy' | 'clinic' =
      amenity === 'pharmacy' ? 'pharmacy' : amenity === 'clinic' ? 'clinic' : 'hospital';

    const addressParts = [
      tags['addr:housenumber'],
      tags['addr:street'],
      tags['addr:suburb'],
      tags['addr:city'],
      tags['addr:postcode']
    ].filter(Boolean);

    const address = tags['addr:full'] || (addressParts.length > 0 ? addressParts.join(', ') : null);
    const phone = tags.phone || tags['contact:phone'] || null;
    const openingHours = tags.opening_hours || null;

    results.push({
      id: `${el.type}-${el.id}`,
      name,
      type: facilityCategory,
      address,
      phone,
      openingHours,
      openingHoursVerified: Boolean(openingHours),
      latitude: lat,
      longitude: lon,
      distanceKm: haversineDistanceKm(params.latitude, params.longitude, lat, lon),
      source: 'OpenStreetMap'
    });
  }

  results.sort((a, b) => a.distanceKm - b.distanceKm);
  facilityCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, facilities: results });
  return results;
}

async function discoverFacilitiesWithNominatim(
  latitude: number,
  longitude: number,
  radiusMeters: number,
  facilityType: 'hospital' | 'pharmacy' | 'all'
): Promise<HealthcareFacility[]> {
  const latitudeDelta = radiusMeters / 111320;
  const longitudeDelta = radiusMeters / (111320 * Math.max(Math.cos(latitude * Math.PI / 180), 0.2));
  const west = longitude - longitudeDelta;
  const east = longitude + longitudeDelta;
  const north = latitude + latitudeDelta;
  const south = latitude - latitudeDelta;
  const queries =
    facilityType === 'pharmacy'
      ? ['pharmacy']
      : facilityType === 'hospital'
        ? ['hospital', 'clinic']
        : ['hospital', 'clinic', 'pharmacy'];

  const allResults: HealthcareFacility[] = [];
  for (const query of queries) {
    await new Promise((resolve) => setTimeout(resolve, allResults.length > 0 ? 1100 : 0));
    const url =
      `${env.nominatimApiUrl.replace(/\/+$/, '')}/search` +
      `?format=json&addressdetails=1&limit=20&bounded=1` +
      `&viewbox=${west},${north},${east},${south}&q=${encodeURIComponent(query)}`;
    let response: Response;
    try {
      response = await fetchProvider(url, {
        headers: {
          'User-Agent': env.geocodingUserAgent,
          Accept: 'application/json'
        }
      }, 'Nominatim facility fallback', 1);
    } catch {
      continue;
    }

    try {
      const body: unknown = await response.json();
      if (!Array.isArray(body)) continue;
      for (const item of body as Array<{
        place_id?: number;
        osm_type?: string;
        osm_id?: number;
        lat?: string;
        lon?: string;
        display_name?: string;
        name?: string;
        type?: string;
        address?: Record<string, string>;
      }>) {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const distanceKm = haversineDistanceKm(latitude, longitude, lat, lon);
        if (distanceKm * 1000 > radiusMeters) continue;
        const name = item.name?.trim() || item.address?.amenity?.trim();
        if (!name) continue;
        const addr = item.address ?? {};
        const addressParts = [
          addr.house_number,
          addr.road,
          addr.suburb,
          addr.city || addr.town || addr.village,
          addr.postcode
        ].filter(Boolean);
        const type =
          item.type === 'pharmacy' || query === 'pharmacy'
            ? 'pharmacy'
            : item.type === 'clinic' || query === 'clinic'
              ? 'clinic'
              : 'hospital';

        allResults.push({
          id: `${item.osm_type ?? 'osm'}-${item.osm_id ?? item.place_id ?? `${lat}-${lon}`}`,
          name,
          type,
          address: addressParts.length > 0 ? addressParts.join(', ') : item.display_name ?? null,
          phone: null,
          openingHours: null,
          openingHoursVerified: false,
          latitude: lat,
          longitude: lon,
          distanceKm,
          source: 'OpenStreetMap'
        });
      }
    } catch {
      console.warn('[location] Nominatim facility fallback returned invalid JSON');
    }
  }

  const unique = new Map<string, HealthcareFacility>();
  for (const facility of allResults) {
    unique.set(`${facility.name.toLowerCase()}:${facility.latitude}:${facility.longitude}`, facility);
  }
  return [...unique.values()].sort((a, b) => a.distanceKm - b.distanceKm);
}
