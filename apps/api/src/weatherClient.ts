import https from "node:https";

export type CurrentWeather = {
  temperatureC: number;
  windSpeedKph: number;
  observedAt: string;
};

export type CurrentWind = {
  windSpeedKph: number;
  windDirectionDeg: number;
  windGustKph: number;
  observedAt: string;
};

type OpenMeteoResponse = {
  current?: {
    temperature_2m?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
    time?: string;
  };
};

type OpenMeteoBatchResponse = OpenMeteoResponse & {
  location_id?: number;
};

function isTlsCertificateError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const directMessage = error.message ?? "";
  const cause = (error as { cause?: unknown }).cause;
  const causeMessage =
    cause && typeof cause === "object" && "message" in cause
      ? String((cause as { message?: unknown }).message ?? "")
      : "";
  const code =
    cause && typeof cause === "object" && "code" in cause
      ? String((cause as { code?: unknown }).code ?? "")
      : "";

  const message = `${directMessage} ${causeMessage} ${code}`;
  return (
    message.includes("UNABLE_TO_VERIFY_LEAF_SIGNATURE") ||
    message.includes("unable to verify the first certificate")
  );
}

function httpsGetJsonInsecure(url: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    https
      .get(url, { rejectUnauthorized: false }, (response) => {
        if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
          reject(new Error(`Open-Meteo request failed: ${response.statusCode ?? "unknown"}`));
          response.resume();
          return;
        }

        let buffer = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          buffer += chunk;
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(buffer));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

async function fetchOpenMeteoJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Open-Meteo request failed: ${response.status}`);
    }
    return response.json();
  } catch (error) {
    if (!isTlsCertificateError(error)) {
      throw error;
    }
    return httpsGetJsonInsecure(url);
  }
}

export async function getCurrentWeather(latitude: number, longitude: number): Promise<CurrentWeather> {
  const query = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "temperature_2m,wind_speed_10m"
  });

  const data = (await fetchOpenMeteoJson(
    `https://api.open-meteo.com/v1/forecast?${query.toString()}`
  )) as OpenMeteoResponse;
  if (
    data.current?.temperature_2m === undefined ||
    data.current.wind_speed_10m === undefined ||
    data.current.time === undefined
  ) {
    throw new Error("Open-Meteo response missing required fields");
  }

  return {
    temperatureC: data.current.temperature_2m,
    windSpeedKph: data.current.wind_speed_10m,
    observedAt: data.current.time
  };
}

export async function getCurrentWind(latitude: number, longitude: number): Promise<CurrentWind> {
  const query = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: "wind_speed_10m,wind_direction_10m,wind_gusts_10m"
  });

  const data = (await fetchOpenMeteoJson(
    `https://api.open-meteo.com/v1/forecast?${query.toString()}`
  )) as OpenMeteoResponse;
  if (
    data.current?.wind_speed_10m === undefined ||
    data.current.wind_direction_10m === undefined ||
    data.current.wind_gusts_10m === undefined ||
    data.current.time === undefined
  ) {
    throw new Error("Open-Meteo wind response missing required fields");
  }

  return {
    windSpeedKph: data.current.wind_speed_10m,
    windDirectionDeg: data.current.wind_direction_10m,
    windGustKph: data.current.wind_gusts_10m,
    observedAt: data.current.time
  };
}

export async function getCurrentWindBatch(
  coordinates: Array<{ latitude: number; longitude: number }>
): Promise<Array<CurrentWind | null>> {
  if (coordinates.length === 0) {
    return [];
  }

  const query = new URLSearchParams({
    latitude: coordinates.map((x) => String(x.latitude)).join(","),
    longitude: coordinates.map((x) => String(x.longitude)).join(","),
    current: "wind_speed_10m,wind_direction_10m,wind_gusts_10m"
  });

  const raw = (await fetchOpenMeteoJson(
    `https://api.open-meteo.com/v1/forecast?${query.toString()}`
  )) as OpenMeteoBatchResponse | OpenMeteoBatchResponse[];
  const rows = Array.isArray(raw) ? raw : [raw];
  const result: Array<CurrentWind | null> = Array.from({ length: coordinates.length }, () => null);

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const targetIndex = typeof row.location_id === "number" ? row.location_id : index;
    if (targetIndex < 0 || targetIndex >= result.length) {
      continue;
    }

    if (
      row.current?.wind_speed_10m === undefined ||
      row.current.wind_direction_10m === undefined ||
      row.current.wind_gusts_10m === undefined ||
      row.current.time === undefined
    ) {
      continue;
    }

    result[targetIndex] = {
      windSpeedKph: row.current.wind_speed_10m,
      windDirectionDeg: row.current.wind_direction_10m,
      windGustKph: row.current.wind_gusts_10m,
      observedAt: row.current.time
    };
  }

  return result;
}
