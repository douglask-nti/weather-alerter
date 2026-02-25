import { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";

type TruckLocation = {
  deviceId: string;
  name: string;
  driverName: string | null;
  latitude: number;
  longitude: number;
  speedKph: number | null;
  isDriving: boolean | null;
  isDeviceCommunicating: boolean | null;
  dateTime: string | null;
  grossCombinationWeightLb: number | null;
  weightObservedAt: string | null;
  windSpeedKph: number | null;
  windDirectionDeg: number | null;
  windGustKph: number | null;
  weatherObservedAt: string | null;
  riskScore: 1 | 2 | 3 | 4 | null;
  riskColor: "green" | "yellow" | "orange" | "red" | null;
  riskRaw: number | null;
};

const apiBase = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
const riskColors = {
  green: "#16a34a",
  yellow: "#eab308",
  orange: "#f97316",
  red: "#dc2626",
  unknown: "#6b7280"
};
const iconCache = new Map<string, L.DivIcon>();

function toRoundedMph(speedKph: number | null): number | null {
  if (speedKph === null) return null;
  return Math.round(speedKph * 0.621371);
}

function formatWeightK(weightLb: number | null): string {
  if (weightLb === null) return "n/a";
  const thousands = Math.round(weightLb / 1000);
  return `${thousands}K`;
}

function getRiskLabel(score: TruckLocation["riskScore"]): string {
  if (score === 1) return "Low";
  if (score === 2) return "Moderate";
  if (score === 3) return "High";
  if (score === 4) return "Extreme";
  return "n/a";
}

function getTruckIcon(color: string): L.DivIcon {
  const cached = iconCache.get(color);
  if (cached) return cached;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none"><path fill="${color}" d="M1.5 8.5A2.5 2.5 0 0 1 4 6h10a2.5 2.5 0 0 1 2.5 2.5V10h2.3a2 2 0 0 1 1.5.67l2.2 2.5c.32.36.5.82.5 1.3V17a1 1 0 0 1-1 1h-1.2a3.2 3.2 0 0 1-6.1 0H9.3a3.2 3.2 0 0 1-6.1 0H2.5a1 1 0 0 1-1-1V8.5Zm15 3V14h4.17l-1.76-2H16.5ZM6.25 19.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Zm11.5 0a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4Z"/></svg>`;

  const icon = L.divIcon({
    className: "truck-marker",
    html: `<img src="data:image/svg+xml;utf8,${encodeURIComponent(svg)}" width="20" height="20" />`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    popupAnchor: [0, -10]
  });

  iconCache.set(color, icon);
  return icon;
}

export default function App() {
  const [error, setError] = useState("");
  const [trucks, setTrucks] = useState<TruckLocation[]>([]);
  const [trucksBusy, setTrucksBusy] = useState(false);
  const [selectedTruckId, setSelectedTruckId] = useState<string | null>(null);

  const trucksSorted = useMemo(() => {
    return [...trucks].sort((a, b) => {
      const riskA = a.riskScore ?? 0;
      const riskB = b.riskScore ?? 0;
      if (riskB !== riskA) {
        return riskB - riskA;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }, [trucks]);

  const selectedTruck = useMemo(
    () => trucksSorted.find((truck) => truck.deviceId === selectedTruckId) ?? null,
    [selectedTruckId, trucksSorted]
  );

  async function loadTrucks() {
    setTrucksBusy(true);
    setError("");
    try {
      const response = await fetch(`${apiBase}/api/geotab/trucks`);
      if (!response.ok) {
        throw new Error(`Failed to load truck locations (${response.status})`);
      }
      const rows = (await response.json()) as TruckLocation[];
      setTrucks(rows);
      if (rows.length > 0) {
        setSelectedTruckId((current) => current ?? rows[0].deviceId);
      } else {
        setSelectedTruckId(null);
      }
    } catch (e) {
      setError(String(e));
      setTrucks([]);
      setSelectedTruckId(null);
    } finally {
      setTrucksBusy(false);
    }
  }

  useEffect(() => {
    loadTrucks().catch((e) => setError(String(e)));
  }, []);

  const initialCenter: [number, number] = trucksSorted.length > 0
    ? [trucksSorted[0].latitude, trucksSorted[0].longitude]
    : [39.8283, -98.5795];

  return (
    <div className="container">
      <header className="top-bar">
        <h1>Current Weather Risks</h1>
        <div className="top-bar-actions">
          <button onClick={loadTrucks} disabled={trucksBusy}>
            {trucksBusy ? "Loading..." : "Refresh"}
          </button>
          <span className="muted">{trucksSorted.length} driving truck(s)</span>
        </div>
      </header>

      <main className="dashboard">
        <section className="grid-panel">
          {trucksSorted.length > 0 ? (
            <ul className="truck-grid">
              {trucksSorted.map((truck) => {
                const speedMph = toRoundedMph(truck.speedKph);
                const windSpeedMph = toRoundedMph(truck.windSpeedKph);
                const gustMph = toRoundedMph(truck.windGustKph);
                const riskLabel = getRiskLabel(truck.riskScore);
                const isSelected = selectedTruckId === truck.deviceId;

                return (
                  <li key={truck.deviceId}>
                    <button
                      type="button"
                      className={`truck-row${isSelected ? " selected" : ""}`}
                      onClick={() => setSelectedTruckId(truck.deviceId)}
                    >
                      <div>
                        <strong>{truck.name}</strong>
                        {truck.driverName ? ` · ${truck.driverName}` : ""}
                      </div>
                      <div className="muted">
                        Speed: {speedMph === null ? "n/a" : speedMph} · Wind: {windSpeedMph === null ? "n/a" : windSpeedMph} · Gust: {gustMph === null ? "n/a" : gustMph} · Weight: {formatWeightK(truck.grossCombinationWeightLb)} · Risk: {riskLabel}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">No driving trucks available.</p>
          )}
        </section>

        <section className="map-panel">
          <div className="map-wrap">
            <MapContainer center={initialCenter} zoom={5} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <MapFocusController truck={selectedTruck} />
              {trucksSorted.map((truck) => {
                const speedMph = toRoundedMph(truck.speedKph);
                const windSpeedMph = toRoundedMph(truck.windSpeedKph);
                const windGustMph = toRoundedMph(truck.windGustKph);
                const markerColor =
                  truck.riskColor === "green"
                    ? riskColors.green
                    : truck.riskColor === "yellow"
                      ? riskColors.yellow
                      : truck.riskColor === "orange"
                        ? riskColors.orange
                        : truck.riskColor === "red"
                          ? riskColors.red
                          : riskColors.unknown;
                const riskLabel = getRiskLabel(truck.riskScore);

                return (
                  <Marker
                    position={[truck.latitude, truck.longitude]}
                    key={truck.deviceId}
                    icon={getTruckIcon(markerColor)}
                    eventHandlers={{
                      click: () => setSelectedTruckId(truck.deviceId)
                    }}
                  >
                    <Popup>
                      <div>
                        <div>
                          <strong>{truck.name}</strong>
                          {truck.driverName ? ` · ${truck.driverName}` : ""}
                        </div>
                        <div>Lat/Lng: {truck.latitude}, {truck.longitude}</div>
                        <div>Truck Speed: {speedMph === null ? "n/a" : speedMph}</div>
                        <div>Wind Speed: {windSpeedMph === null ? "n/a" : windSpeedMph}</div>
                        <div>Wind Direction: {truck.windDirectionDeg === null ? "n/a" : `${truck.windDirectionDeg}°`}</div>
                        <div>Wind Gust: {windGustMph === null ? "n/a" : windGustMph}</div>
                        <div>Weather Time: {truck.weatherObservedAt ?? "n/a"}</div>
                        <div>Weight: {formatWeightK(truck.grossCombinationWeightLb)}</div>
                        <div>Weight Time: {truck.weightObservedAt ?? "n/a"}</div>
                        <div>Risk: {riskLabel} {truck.riskScore === null ? "" : `(Score ${truck.riskScore})`}</div>
                        <div>Risk Raw: {truck.riskRaw === null ? "n/a" : truck.riskRaw}</div>
                        <div>Driving: {truck.isDriving === null ? "n/a" : truck.isDriving ? "yes" : "no"}</div>
                        <div>Time: {truck.dateTime ?? "n/a"}</div>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}
            </MapContainer>
          </div>
        </section>
      </main>

      {error ? <p className="muted">Error: {error}</p> : null}
    </div>
  );
}

function MapFocusController({ truck }: { truck: TruckLocation | null }) {
  const map = useMap();

  useEffect(() => {
    if (!truck) return;
    map.flyTo([truck.latitude, truck.longitude], Math.max(map.getZoom(), 10), {
      duration: 0.7
    });
  }, [map, truck]);

  return null;
}
