import type { TruckLocation } from "./types.js";
import { getCurrentWindBatch } from "./weatherClient.js";

type Credentials = {
  database: string;
  userName: string;
  sessionId: string;
};

type GeotabRpcResponse<T> = {
  result?: T;
  error?: { message?: string; data?: unknown };
};

type Device = {
  id: string;
  name?: string;
  serialNumber?: string;
  licensePlate?: string;
  vehicleIdentificationNumber?: string;
};

type User = {
  id: string;
  name?: string;
};

type DeviceStatusInfo = {
  device?: { id?: string; name?: string };
  driver?: { id?: string; name?: string };
  latitude?: number;
  longitude?: number;
  speed?: number;
  dateTime?: string;
  isDriving?: boolean;
  isDeviceCommunicating?: boolean;
};

type Diagnostic = {
  id: string;
  name?: string;
  unitOfMeasure?: {
    name?: string;
  };
};

type StatusData = {
  data?: unknown;
  dateTime?: string;
  device?: { id?: string };
};

type GeotabConfig = {
  server: string;
  database: string;
  userName: string;
  password: string;
};

function toApiUrl(server: string): string {
  const trimmed = server.trim().replace(/\/$/, "");
  if (trimmed.endsWith("/apiv1")) {
    return trimmed;
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return `${trimmed}/apiv1`;
  }
  return `https://${trimmed}/apiv1`;
}

function getConfig(): GeotabConfig {
  const server = process.env.GEOTAB_SERVER?.trim() ?? "";
  const database = process.env.GEOTAB_DATABASE?.trim() ?? "";
  const userName = process.env.GEOTAB_USERNAME?.trim() ?? "";
  const password = process.env.GEOTAB_PASSWORD?.trim() ?? "";

  if (!server || !database || !userName || !password) {
    throw new Error(
      "Missing Geotab config. Set GEOTAB_SERVER, GEOTAB_DATABASE, GEOTAB_USERNAME, GEOTAB_PASSWORD."
    );
  }

  return { server, database, userName, password };
}

async function rpcCall<T>(
  apiUrl: string,
  method: string,
  params: Record<string, unknown>
): Promise<T> {
  const payload = {
    method,
    params,
    id: `${Date.now()}-${Math.random()}`,
    jsonrpc: "2.0"
  };

  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Geotab HTTP error ${response.status}`);
  }

  const body = (await response.json()) as GeotabRpcResponse<T>;
  if (body.error) {
    throw new Error(body.error.message ?? "Geotab RPC call failed");
  }
  if (body.result === undefined) {
    throw new Error("Geotab RPC returned no result");
  }

  return body.result;
}

async function authenticate(apiUrl: string, config: GeotabConfig): Promise<Credentials> {
  const result = await rpcCall<{ credentials?: Credentials }>(apiUrl, "Authenticate", {
    database: config.database,
    userName: config.userName,
    password: config.password
  });

  if (!result.credentials?.sessionId) {
    throw new Error("Geotab authentication returned invalid credentials");
  }

  return result.credentials;
}

function toPounds(value: number, unitOfMeasureName: string | null): number {
  const unit = (unitOfMeasureName ?? "").toLowerCase();

  if (unit.includes("kg") || unit.includes("kilogram")) {
    return value * 2.2046226218;
  }

  if (unit.includes("g") || unit.includes("gram")) {
    return value * 0.0022046226218;
  }

  if (unit.includes("lb") || unit.includes("pound")) {
    return value;
  }

  if (value > 500000) {
    return value * 0.0022046226218;
  }

  return value;
}

function extractNumericData(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const preferredKeys = ["value", "Value", "data", "Data", "raw", "Raw"];

    for (const key of preferredKeys) {
      if (key in obj) {
        const nested = extractNumericData(obj[key]);
        if (nested !== null) return nested;
      }
    }

    for (const nestedValue of Object.values(obj)) {
      const nested = extractNumericData(nestedValue);
      if (nested !== null) return nested;
    }
  }

  return null;
}

function latestByDevice(rows: StatusData[]): Map<string, StatusData> {
  const result = new Map<string, StatusData>();
  for (const row of rows) {
    const deviceId = row.device?.id;
    if (!deviceId) continue;

    const existing = result.get(deviceId);
    if (!existing) {
      result.set(deviceId, row);
      continue;
    }

    const existingTime = existing.dateTime ? Date.parse(existing.dateTime) : Number.NEGATIVE_INFINITY;
    const candidateTime = row.dateTime ? Date.parse(row.dateTime) : Number.NEGATIVE_INFINITY;
    if (candidateTime >= existingTime) {
      result.set(deviceId, row);
    }
  }
  return result;
}

async function getCurrentWeightForDevice(
  apiUrl: string,
  credentials: Credentials,
  diagnosticId: string,
  deviceId: string
): Promise<StatusData | null> {
  const rows = await rpcCall<StatusData[]>(apiUrl, "Get", {
    typeName: "StatusData",
    credentials,
    search: {
      deviceSearch: { id: deviceId },
      diagnosticSearch: { id: diagnosticId }
    },
    resultsLimit: 1
  });

  return rows[0] ?? null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];

  for (let index = 0; index < items.length; index += concurrency) {
    const batch = items.slice(index, index + concurrency);
    const batchResults = await Promise.all(batch.map((item) => mapper(item)));
    results.push(...batchResults);
  }

  return results;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function normalizeTruckNumber(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function resolveTruckNumber(device: Device): string | null {
  return (
    normalizeTruckNumber(device.name) ??
    normalizeTruckNumber(device.serialNumber) ??
    normalizeTruckNumber(device.licensePlate) ??
    normalizeTruckNumber(device.vehicleIdentificationNumber)
  );
}

async function getDeviceById(
  apiUrl: string,
  credentials: Credentials,
  deviceId: string
): Promise<Device | null> {
  const rows = await rpcCall<Device[]>(apiUrl, "Get", {
    typeName: "Device",
    credentials,
    search: { id: deviceId },
    propertySelector: {
      fields: ["id", "name", "serialNumber", "licensePlate", "vehicleIdentificationNumber"]
    },
    resultsLimit: 1
  });

  return rows[0] ?? null;
}

async function getUserNameById(
  apiUrl: string,
  credentials: Credentials,
  userId: string
): Promise<string | null> {
  const rows = await rpcCall<User[]>(apiUrl, "Get", {
    typeName: "User",
    credentials,
    search: { id: userId },
    propertySelector: { fields: ["id", "name"] },
    resultsLimit: 1
  });

  const name = rows[0]?.name;
  return normalizeTruckNumber(name);
}

function kphToMph(valueKph: number): number {
  return valueKph * 0.621371;
}

function calculateRisk(weightLb: number, windMph: number, gustMph: number): {
  riskScore: 1 | 2 | 3 | 4;
  riskColor: "green" | "yellow" | "orange" | "red";
  riskRaw: number;
} {
  const adjustedWeight = Math.max(weightLb - 21000, 0);
  const hazardIndex = 0.6 * windMph + 0.4 * gustMph;
  const requiredWeight = Math.max(0, 1200 * (hazardIndex - 28));
  const weightFactor = adjustedWeight / (requiredWeight + adjustedWeight);
  const rawRisk = hazardIndex * (1 - weightFactor);

  if (rawRisk < 20) {
    return { riskScore: 1, riskColor: "green", riskRaw: Number(rawRisk.toFixed(2)) };
  }
  if (rawRisk < 35) {
    return { riskScore: 2, riskColor: "yellow", riskRaw: Number(rawRisk.toFixed(2)) };
  }
  if (rawRisk < 50) {
    return { riskScore: 3, riskColor: "orange", riskRaw: Number(rawRisk.toFixed(2)) };
  }
  return { riskScore: 4, riskColor: "red", riskRaw: Number(rawRisk.toFixed(2)) };
}

export async function getTruckLocations(): Promise<TruckLocation[]> {
  const config = getConfig();
  const apiUrl = toApiUrl(config.server);
  const credentials = await authenticate(apiUrl, config);

  const devices = await rpcCall<Device[]>(apiUrl, "Get", {
    typeName: "Device",
    credentials,
    propertySelector: { fields: ["id", "name", "serialNumber", "licensePlate", "vehicleIdentificationNumber"] },
    resultsLimit: 50000
  });

  const deviceStatusRows = await rpcCall<DeviceStatusInfo[]>(apiUrl, "Get", {
    typeName: "DeviceStatusInfo",
    credentials,
    propertySelector: {
      fields: [
        "device",
        "driver",
        "latitude",
        "longitude",
        "speed",
        "dateTime",
        "isDriving",
        "isDeviceCommunicating"
      ]
    },
    resultsLimit: 50000
  });

  const drivingStatuses = deviceStatusRows.filter((status) => {
    if (status.isDriving !== true) return false;
    return typeof status.latitude === "number" && typeof status.longitude === "number";
  });

  if (drivingStatuses.length === 0) {
    return [];
  }

  const drivingDeviceIds = Array.from(
    new Set(
      drivingStatuses
        .map((row) => row.device?.id)
        .filter((value): value is string => typeof value === "string")
    )
  );

  let latestWeightStatusByDevice = new Map<string, StatusData>();
  let weightUnitName: string | null = null;

  try {
    const diagnostics = await rpcCall<Diagnostic[]>(apiUrl, "Get", {
      typeName: "Diagnostic",
      credentials,
      search: {
        name: "%Generic gross combination vehicle weight%"
      },
      resultsLimit: 100
    });

    const candidateDiagnostics = diagnostics.filter((diagnostic) =>
      (diagnostic.name ?? "").toLowerCase().includes("generic gross combination vehicle weight")
    );

    if (candidateDiagnostics.length > 0) {
      const fromDate = new Date(Date.now() - 1000 * 60 * 60 * 24 * 90).toISOString();
      let bestRows: StatusData[] = [];
      let bestDiagnostic: Diagnostic | null = null;

      for (const diagnostic of candidateDiagnostics) {
        const rows = await rpcCall<StatusData[]>(apiUrl, "Get", {
          typeName: "StatusData",
          credentials,
          search: {
            diagnosticSearch: { id: diagnostic.id },
            fromDate
          },
          resultsLimit: 50000
        });

        if (rows.length > bestRows.length) {
          bestRows = rows;
          bestDiagnostic = diagnostic;
        }
      }

      if (bestDiagnostic) {
        weightUnitName = bestDiagnostic.unitOfMeasure?.name ?? null;
        const rowsNow = await mapWithConcurrency(drivingDeviceIds, 20, async (deviceId) =>
          getCurrentWeightForDevice(apiUrl, credentials, bestDiagnostic.id, deviceId)
        );

        const availableRows = rowsNow.filter((row): row is StatusData => row !== null);
        latestWeightStatusByDevice = availableRows.length > 0
          ? latestByDevice(availableRows)
          : latestByDevice(
            bestRows.filter((row) => {
              const deviceId = row.device?.id;
              return typeof deviceId === "string" && drivingDeviceIds.includes(deviceId);
            })
          );
      }
    }
  } catch {
    latestWeightStatusByDevice = new Map<string, StatusData>();
    weightUnitName = null;
  }

  const deviceNameById = new Map<string, string>();
  for (const device of devices) {
    if (device.id) {
      const number = resolveTruckNumber(device);
      if (number) {
        deviceNameById.set(device.id, number);
      }
    }
  }

  const unresolvedDeviceIds = drivingDeviceIds.filter((deviceId) => !deviceNameById.has(deviceId));
  if (unresolvedDeviceIds.length > 0) {
    const resolvedDevices = await mapWithConcurrency(unresolvedDeviceIds, 20, async (deviceId) =>
      getDeviceById(apiUrl, credentials, deviceId)
    );

    for (const device of resolvedDevices) {
      if (!device?.id) continue;
      const number = resolveTruckNumber(device);
      if (number) {
        deviceNameById.set(device.id, number);
      }
    }
  }

  const driverNameById = new Map<string, string>();
  for (const status of drivingStatuses) {
    const driverId = status.driver?.id;
    const driverName = normalizeTruckNumber(status.driver?.name);
    if (driverId && driverName) {
      driverNameById.set(driverId, driverName);
    }
  }

  const missingDriverIds = Array.from(
    new Set(
      drivingStatuses
        .map((status) => status.driver?.id)
        .filter((value): value is string => typeof value === "string" && !driverNameById.has(value))
    )
  );

  if (missingDriverIds.length > 0) {
    const resolvedDriverNames = await mapWithConcurrency(missingDriverIds, 20, async (driverId) =>
      getUserNameById(apiUrl, credentials, driverId)
    );

    for (let index = 0; index < missingDriverIds.length; index += 1) {
      const name = resolvedDriverNames[index];
      if (name) {
        driverNameById.set(missingDriverIds[index], name);
      }
    }
  }

  const weatherByDeviceId = new Map<
    string,
    {
      windSpeedKph: number;
      windDirectionDeg: number;
      windGustKph: number;
      weatherObservedAt: string;
    }
  >();

  const truckCoordinates = drivingStatuses
    .map((status) => {
      const deviceId = status.device?.id;
      if (!deviceId) return null;
      if (typeof status.latitude !== "number" || typeof status.longitude !== "number") return null;
      return {
        deviceId,
        latitude: status.latitude,
        longitude: status.longitude
      };
    })
    .filter(
      (
        value
      ): value is {
        deviceId: string;
        latitude: number;
        longitude: number;
      } => value !== null
    );

  try {
    const weatherChunks = chunkArray(truckCoordinates, 80);

    for (const chunk of weatherChunks) {
      try {
        const winds = await getCurrentWindBatch(
          chunk.map((row) => ({ latitude: row.latitude, longitude: row.longitude }))
        );

        for (let index = 0; index < chunk.length; index += 1) {
          const wind = winds[index];
          if (!wind) continue;

          weatherByDeviceId.set(chunk[index].deviceId, {
            windSpeedKph: wind.windSpeedKph,
            windDirectionDeg: wind.windDirectionDeg,
            windGustKph: wind.windGustKph,
            weatherObservedAt: wind.observedAt
          });
        }
      } catch {
        for (const row of chunk) {
          weatherByDeviceId.delete(row.deviceId);
        }
      }
    }
  } catch {
    weatherByDeviceId.clear();
  }

  const trucks: TruckLocation[] = [];
  for (const status of drivingStatuses) {
    const deviceId = status.device?.id;
    if (!deviceId) continue;
    if (typeof status.latitude !== "number" || typeof status.longitude !== "number") continue;

    const latestWeightRecord = latestWeightStatusByDevice.get(deviceId);
    const rawWeight = extractNumericData(latestWeightRecord?.data);
    const grossCombinationWeightLb = rawWeight === null ? null : Number(toPounds(rawWeight, weightUnitName).toFixed(2));
    const weightObservedAt = typeof latestWeightRecord?.dateTime === "string" ? latestWeightRecord.dateTime : null;
    const weather = weatherByDeviceId.get(deviceId);
    const windSpeedMph = typeof weather?.windSpeedKph === "number" ? kphToMph(weather.windSpeedKph) : null;
    const windGustMph = typeof weather?.windGustKph === "number" ? kphToMph(weather.windGustKph) : null;
    const risk =
      grossCombinationWeightLb !== null && windSpeedMph !== null && windGustMph !== null
        ? calculateRisk(grossCombinationWeightLb, windSpeedMph, windGustMph)
        : null;
    const driverId = status.driver?.id;
    const driverName = driverId ? driverNameById.get(driverId) ?? null : null;

    trucks.push({
      deviceId,
      name: deviceNameById.get(deviceId) ?? status.device?.name ?? deviceId,
      driverName,
      latitude: status.latitude,
      longitude: status.longitude,
      speedKph: typeof status.speed === "number" ? status.speed : null,
      isDriving: typeof status.isDriving === "boolean" ? status.isDriving : null,
      isDeviceCommunicating:
        typeof status.isDeviceCommunicating === "boolean" ? status.isDeviceCommunicating : null,
      dateTime: typeof status.dateTime === "string" ? status.dateTime : null,
      grossCombinationWeightLb,
      weightObservedAt,
      windSpeedKph: weather?.windSpeedKph ?? null,
      windDirectionDeg: weather?.windDirectionDeg ?? null,
      windGustKph: weather?.windGustKph ?? null,
      weatherObservedAt: weather?.weatherObservedAt ?? null,
      riskScore: risk?.riskScore ?? null,
      riskColor: risk?.riskColor ?? null,
      riskRaw: risk?.riskRaw ?? null
    });
  }

  return trucks;
}
