import { describe, expect, it, vi } from "vitest";
import {
  applyLinuxCommand,
  getTimeOfDayPreset,
  parseRainValue,
  type LinuxModCallbacks,
  type LinuxModState,
} from "./linux-mod";

function makeCallbacks(
  overrides: Partial<LinuxModCallbacks> = {},
): LinuxModCallbacks {
  return {
    setWeather: vi.fn(),
    setRain: vi.fn(),
    scatter: vi.fn(),
    changeKoiCount: vi.fn(),
    getCurrentWeather: () => "sunny",
    getRainEnabled: () => false,
    ...overrides,
  };
}

describe("linux-mod", () => {
  it("maps time of day to mist, sunny, sunset, and deep-clear", () => {
    expect(getTimeOfDayPreset(new Date(2026, 0, 1, 5, 30))).toBe("mist");
    expect(getTimeOfDayPreset(new Date(2026, 0, 1, 12, 0))).toBe("sunny");
    expect(getTimeOfDayPreset(new Date(2026, 0, 1, 17, 30))).toBe("sunset");
    expect(getTimeOfDayPreset(new Date(2026, 0, 1, 22, 0))).toBe("deep-clear");
    expect(getTimeOfDayPreset(new Date(2026, 0, 1, 2, 0))).toBe("deep-clear");
  });

  it("parses string and boolean rain values accurately", () => {
    expect(parseRainValue("on", false)).toBe(true);
    expect(parseRainValue("off", true)).toBe(false);
    expect(parseRainValue("false", true)).toBe(false);
    expect(parseRainValue("true", false)).toBe(true);
    expect(parseRainValue("toggle", false)).toBe(true);
    expect(parseRainValue("toggle", true)).toBe(false);
    expect(parseRainValue("unknown", true)).toBeNull();
  });

  it("applies weather preset commands and ignores invalid presets", () => {
    const callbacks = makeCallbacks();
    const state: LinuxModState = { autoMode: true };

    applyLinuxCommand({ type: "weather", value: "sunset" }, callbacks, state);
    expect(state.autoMode).toBe(false);
    expect(callbacks.setWeather).toHaveBeenCalledWith("sunset");

    applyLinuxCommand({ type: "weather", value: "invalid" }, callbacks, state);
    expect(callbacks.setWeather).toHaveBeenCalledTimes(1);
  });

  it("restores auto mode and triggers refresh when weather=auto arrives", () => {
    const callbacks = makeCallbacks();
    const state: LinuxModState = { autoMode: false };
    const onAuto = vi.fn();

    applyLinuxCommand({ type: "weather", value: "auto" }, callbacks, state, onAuto);
    expect(state.autoMode).toBe(true);
    expect(onAuto).toHaveBeenCalledTimes(1);
  });

  it("handles rain off, scatter, and koi-count deltas", () => {
    const callbacks = makeCallbacks({ getRainEnabled: () => true });
    const state: LinuxModState = { autoMode: true };

    applyLinuxCommand({ type: "rain", value: "off" }, callbacks, state);
    expect(callbacks.setRain).toHaveBeenCalledWith(false);

    applyLinuxCommand({ type: "scatter" }, callbacks, state);
    expect(callbacks.scatter).toHaveBeenCalledTimes(1);

    applyLinuxCommand({ type: "koi-count", delta: "-2" }, callbacks, state);
    expect(callbacks.changeKoiCount).toHaveBeenCalledWith(-2);
  });
});
