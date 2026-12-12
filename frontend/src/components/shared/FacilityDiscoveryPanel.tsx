import React, { useEffect, useState } from 'react';
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import { Building2, LocateFixed, MapPin, Navigation, Phone, Search } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmptyState } from '../ui/Common';

// Fix default Leaflet marker icon paths in Vite
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png'
});

interface Facility {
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
  source: string;
}

interface GeocodeItem {
  displayName: string;
  latitude: number;
  longitude: number;
  city: string | null;
}

function RecenterMap({ lat, lon }: { lat: number; lon: number }) {
  const map = useMap();
  map.setView([lat, lon], 13);
  return null;
}

export function FacilityDiscoveryPanel({
  initialLatitude,
  initialLongitude,
  initialLabel
}: {
  initialLatitude?: number | null;
  initialLongitude?: number | null;
  initialLabel?: string;
} = {}) {
  const { refreshUser } = useAuth();
  const { toast } = useToast();
  const [addressQuery, setAddressQuery] = useState('');
  const [geocodeChoices, setGeocodeChoices] = useState<GeocodeItem[]>([]);
  const [coords, setCoords] = useState<{ lat: number; lon: number; label: string } | null>(null);
  const [facilityType, setFacilityType] = useState<'all' | 'hospital' | 'pharmacy'>('all');
  const [radiusMeters, setRadiusMeters] = useState(6000);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [loading, setLoading] = useState(false);
  const [lookupError, setLookupError] = useState(false);

  const fetchFacilities = async (
    lat: number,
    lon: number,
    type = facilityType,
    radius = radiusMeters
  ) => {
    setLoading(true);
    setFacilities([]);
    setLookupError(false);
    try {
      const { data } = await api.get<{ facilities: Facility[] }>('/locations/facilities', {
        params: { latitude: lat, longitude: lon, radiusMeters: radius, type }
      });
      setFacilities(data.facilities);
      if (data.facilities.length === 0) {
        toast('No matching facilities found within 6 km in OpenStreetMap data', 'info');
      }
    } catch (err) {
      setLookupError(true);
      toast('Facility lookup failed', 'error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (
      initialLatitude != null &&
      initialLongitude != null &&
      !coords
    ) {
      const saved = {
        lat: initialLatitude,
        lon: initialLongitude,
        label: initialLabel ?? 'Saved registration location'
      };
      setCoords(saved);
      void fetchFacilities(saved.lat, saved.lon);
    }
  }, [initialLatitude, initialLongitude, initialLabel]);

  const handleBrowserLocation = () => {
    if (!navigator.geolocation) {
      toast('Geolocation is unavailable in this browser. Enter an address manually.', 'warning');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: 'Your current location'
        };
        setCoords(next);
        void fetchFacilities(next.lat, next.lon);
        void api.put('/locations/me', {
          address: 'Current browser location',
          latitude: next.lat,
          longitude: next.lon,
          source: 'BROWSER'
        }).then(() => refreshUser()).catch(() => {
          toast('Facilities loaded, but saving this location failed', 'warning');
        });
      },
      () => {
        toast('Location permission declined. Use manual address search instead.', 'info');
      }
    );
  };

  const handleAddressSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addressQuery.trim().length < 2) return;
    setLoading(true);
    try {
      const { data } = await api.get<{ results: GeocodeItem[] }>('/locations/geocode', {
        params: { q: addressQuery.trim() }
      });
      setGeocodeChoices(data.results);
      if (data.results.length > 0) {
        await selectGeocodedLocation(data.results[0]);
      } else {
        toast('No locations matched that address', 'warning');
      }
    } catch (err) {
      toast('Geocoding failed', 'error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const selectGeocodedLocation = async (location: GeocodeItem) => {
    setCoords({
      lat: location.latitude,
      lon: location.longitude,
      label: location.displayName
    });
    await fetchFacilities(location.latitude, location.longitude);
    try {
      await api.put('/locations/me', {
        address: location.displayName,
        latitude: location.latitude,
        longitude: location.longitude,
        source: 'GEOCODED'
      });
      await refreshUser();
    } catch (saveError) {
      toast('Facilities found, but saving this location failed', 'warning', getErrorMessage(saveError));
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Nearby Hospitals &amp; Pharmacies (Live OpenStreetMap Data)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Grant browser location or enter an address manually. Only genuine OpenStreetMap
              entries are shown.
            </p>
          </div>
          <button
            type="button"
            onClick={handleBrowserLocation}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition"
          >
            <LocateFixed className="w-4 h-4" /> Use My Current Location
          </button>
        </div>

        <form onSubmit={handleAddressSearch} className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            <input
              type="text"
              value={addressQuery}
              onChange={(e) => setAddressQuery(e.target.value)}
              placeholder="Enter city, neighborhood, or street address..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <select
            value={facilityType}
            onChange={(e) => {
              const next = e.target.value as 'all' | 'hospital' | 'pharmacy';
              setFacilityType(next);
              if (coords) void fetchFacilities(coords.lat, coords.lon, next);
            }}
            className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
          >
            <option value="all">Hospitals &amp; Pharmacies</option>
            <option value="hospital">Hospitals &amp; Clinics</option>
            <option value="pharmacy">Pharmacies Only</option>
          </select>
          <select
            value={radiusMeters}
            onChange={(e) => {
              const next = Number(e.target.value);
              setRadiusMeters(next);
              if (coords) void fetchFacilities(coords.lat, coords.lon, facilityType, next);
            }}
            className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
          >
            <option value={3000}>Within 3 km</option>
            <option value={6000}>Within 6 km</option>
            <option value={10000}>Within 10 km</option>
          </select>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-xl bg-[#0f2744] text-white text-sm font-semibold"
          >
            {loading ? 'Searching...' : 'Search Area'}
          </button>
        </form>

        {geocodeChoices.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {geocodeChoices.map((g, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => void selectGeocodedLocation(g)}
                className="text-xs px-3 py-1 rounded-full bg-slate-100 hover:bg-teal-50 text-slate-700 border border-slate-200 truncate max-w-xs"
              >
                {g.displayName}
              </button>
            ))}
          </div>
        )}
      </div>

      {!coords ? (
        <EmptyState
          icon={MapPin}
          title="No location selected yet"
          description="Click 'Use My Current Location' or search a city/address above to view real nearby hospitals and pharmacies."
        />
      ) : (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl overflow-hidden border border-slate-200 bg-white h-[430px]">
            <MapContainer
              center={[coords.lat, coords.lon]}
              zoom={13}
              className="h-full w-full"
            >
              <RecenterMap lat={coords.lat} lon={coords.lon} />
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <Marker position={[coords.lat, coords.lon]}>
                <Popup>Selected Search Center: {coords.label}</Popup>
              </Marker>
              {facilities.map((f) => (
                <Marker key={f.id} position={[f.latitude, f.longitude]}>
                  <Popup>
                    <strong>{f.name}</strong>
                    <br />
                    {f.type.toUpperCase()} • {f.distanceKm} km away
                    {f.address ? <><br />{f.address}</> : null}
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>

          <div className="space-y-3 max-h-[430px] overflow-y-auto pr-1">
            {loading ? (
              <div className="space-y-3 animate-pulse" aria-label="Loading facilities">
                {[1, 2, 3].map((item) => (
                  <div key={item} className="h-24 rounded-2xl bg-slate-100" />
                ))}
              </div>
            ) : lookupError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 space-y-3">
                <h3 className="text-sm font-bold text-amber-950">Facility provider unavailable</h3>
                <p className="text-xs text-amber-900">
                  No facility results are being shown. Retry later or open the selected coordinates
                  in OpenStreetMap to search manually.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchFacilities(coords.lat, coords.lon)}
                    className="px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                  <a
                    href={`https://www.openstreetmap.org/search?query=${coords.lat}%2C${coords.lon}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-950 text-xs font-semibold"
                  >
                    Search OpenStreetMap
                  </a>
                </div>
              </div>
            ) : facilities.length === 0 ? (
              <EmptyState
                icon={Building2}
                title="No facilities returned"
                description="Try another filter or expand to a nearby city center."
              />
            ) : (
              facilities.map((f) => (
                <div
                  key={f.id}
                  className="bg-white rounded-2xl border border-slate-200 p-4 flex items-start justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-teal-50 text-teal-700 border border-teal-200">
                        {f.type}
                      </span>
                      <span className="text-xs font-semibold text-slate-500">
                        {f.distanceKm} km away
                      </span>
                    </div>
                    <h3 className="font-bold text-slate-900 text-sm mt-1">{f.name}</h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {f.address ?? 'Street address not listed in OpenStreetMap'}
                    </p>
                    <div className="flex flex-wrap gap-3 mt-2 text-xs text-slate-500">
                      {f.phone && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5" /> {f.phone}
                        </span>
                      )}
                      <span>
                        Hours:{' '}
                        {f.openingHoursVerified && f.openingHours
                          ? f.openingHours
                          : 'Not provided by OpenStreetMap'}
                      </span>
                    </div>
                  </div>
                  <a
                    href={`https://www.openstreetmap.org/directions?from=${coords.lat}%2C${coords.lon}&to=${f.latitude}%2C${f.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-2 rounded-xl bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-700 shrink-0"
                    title="Open Directions"
                  >
                    <Navigation className="w-4 h-4" />
                  </a>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
