import { WEATHER_PRESETS, type WeatherPresetId } from "./weather";

export interface LinuxModCallbacks {
  setWeather: (preset: WeatherPresetId) => void;
  setRain: (enabled: boolean) => void;
  scatter: () => void;
  changeKoiCount: (delta: number) => void;
  getCurrentWeather: () => WeatherPresetId;
  getRainEnabled: () => boolean;
}

export interface LinuxCommandMessage {
  type?: unknown;
  value?: unknown;
  delta?: unknown;
}

export interface LinuxModState {
  autoMode: boolean;
}

const VALID_PRESETS = new Set<string>(WEATHER_PRESETS.map((preset) => preset.id));

export function isWeatherPresetId(value: unknown): value is WeatherPresetId {
  return typeof value === "string" && VALID_PRESETS.has(value);
}

export function getTimeOfDayPreset(date = new Date()): WeatherPresetId {
  const hours = date.getHours() + date.getMinutes() / 60;
  if (hours >= 5.0 && hours < 6.75) {
    return "mist";
  }
  if (hours >= 17.0 && hours < 18.75) {
    return "sunset";
  }
  if (hours >= 19.0 || hours < 5.0) {
    return "deep-clear";
  }
  return "sunny";
}

export function parseRainValue(value: unknown, current: boolean): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value !== "string") return null;

  const normalized = value.trim().toLowerCase();
  if (normalized === "toggle") return !current;
  if (normalized === "on" || normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "off" || normalized === "false" || normalized === "0") {
    return false;
  }
  return null;
}

export function applyLinuxCommand(
  msg: LinuxCommandMessage,
  callbacks: LinuxModCallbacks,
  state: LinuxModState,
  onAutoMode?: () => void,
): void {
  if (msg.type === "weather") {
    if (msg.value === "auto") {
      state.autoMode = true;
      onAutoMode?.();
      return;
    }
    if (isWeatherPresetId(msg.value)) {
      state.autoMode = false;
      callbacks.setWeather(msg.value);
    }
    return;
  }

  if (msg.type === "rain") {
    const nextRain = parseRainValue(msg.value, callbacks.getRainEnabled());
    if (nextRain !== null) {
      callbacks.setRain(nextRain);
    }
    return;
  }

  if (msg.type === "scatter") {
    callbacks.scatter();
    return;
  }

  if (msg.type === "koi-count") {
    const parsedDelta = Number(msg.delta);
    const delta = Number.isFinite(parsedDelta) && parsedDelta !== 0 ? parsedDelta : 1;
    callbacks.changeKoiCount(delta);
  }
}

export async function syncRealWeather(): Promise<{
  weather?: WeatherPresetId;
  rain?: boolean;
}> {
  try {
    let lat = 16.0685;
    let lon = 108.2215;

    try {
      const geoRes = await fetch("https://get.geojs.io/v1/ip/geo.json", {
        signal: AbortSignal.timeout(4000),
      });
      if (geoRes.ok) {
        const geo = await geoRes.json();
        if (geo.latitude && geo.longitude) {
          lat = parseFloat(geo.latitude);
          lon = parseFloat(geo.longitude);
        }
      }
    } catch {
      // Ignore geo lookup failure
    }

    const weatherRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=weather_code,is_day,precipitation`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!weatherRes.ok) return {};

    const data = await weatherRes.json();
    const current = data.current;
    if (!current) return {};

    const rainCodes = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99];
    const isRaining =
      current.precipitation > 0 || rainCodes.includes(current.weather_code);
    const isFoggy = [45, 48].includes(current.weather_code);
    const isOvercast = current.weather_code === 3;

    if (isRaining) {
      return { weather: "rain", rain: true };
    }
    if (isFoggy) {
      return { weather: "mist", rain: false };
    }
    if (isOvercast) {
      return { weather: "overcast", rain: false };
    }

    return { weather: getTimeOfDayPreset(), rain: false };
  } catch {
    return {};
  }
}

export function initLinuxMod(callbacks: LinuxModCallbacks): () => void {
  const state: LinuxModState = { autoMode: true };

  const updateAutoState = async () => {
    if (!state.autoMode) return;
    const realWeather = await syncRealWeather();
    if (!state.autoMode) return;
    if (realWeather.weather) {
      callbacks.setWeather(realWeather.weather);
    } else {
      callbacks.setWeather(getTimeOfDayPreset());
    }
    if (typeof realWeather.rain === "boolean") {
      callbacks.setRain(realWeather.rain);
    }
  };

  callbacks.setWeather(getTimeOfDayPreset());
  void updateAutoState();

  const timeInterval = window.setInterval(() => {
    if (state.autoMode) {
      callbacks.setWeather(getTimeOfDayPreset());
    }
  }, 60_000);

  const weatherInterval = window.setInterval(() => {
    if (state.autoMode) {
      void updateAutoState();
    }
  }, 30 * 60_000);

  let eventSource: EventSource | null = null;
  try {
    eventSource = new EventSource("http://127.0.0.1:39123/events");
    eventSource.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as LinuxCommandMessage;
        applyLinuxCommand(msg, callbacks, state, () => {
          void updateAutoState();
        });
      } catch {
        // Ignore malformed messages
      }
    };
  } catch {
    // SSE not supported or bridge unreachable
  }

  return () => {
    window.clearInterval(timeInterval);
    window.clearInterval(weatherInterval);
    eventSource?.close();
  };
}
