/** Every tunable number that more than one module needs. */

/** The landscape is one seamless tile, repeated for ever. Lengths are metres. */
export const WORLD = {
  size: 81920,
  cells: 2048,
  heightMin: -500,
  heightMax: 2300,
  earthRadius: 6360000,
};

/** Render cost presets. `auto` in the settings starts on `high` and steps down if frames are slow. */
export const QUALITY = {
  low: { label: 'Low', pixelRatio: 0.7, cloudScale: 0.25, cloudSteps: 44, treeChunks: 6, shadow: 1024, msaa: 0 },
  medium: { label: 'Medium', pixelRatio: 0.85, cloudScale: 0.33, cloudSteps: 64, treeChunks: 10, shadow: 2048, msaa: 4 },
  high: { label: 'High', pixelRatio: 1, cloudScale: 0.5, cloudSteps: 88, treeChunks: 14, shadow: 2048, msaa: 4 },
  ultra: { label: 'Ultra', pixelRatio: 1.5, cloudScale: 0.6, cloudSteps: 120, treeChunks: 18, shadow: 4096, msaa: 4 },
};

/** Sun position in degrees, with the haze and camera exposure that suit it. */
export const TIMES = {
  dawn: { label: 'Dawn', elevation: 5, azimuth: 62, haze: 1.5, exposure: 1.15 },
  noon: { label: 'Midday', elevation: 38, azimuth: 150, haze: 0.8, exposure: 0.9 },
  golden: { label: 'Golden hour', elevation: 11, azimuth: 248, haze: 1.1, exposure: 1.05 },
  dusk: { label: 'Dusk', elevation: 1.4, azimuth: 290, haze: 1.3, exposure: 2.0 },
};

/** Cloud cover (0 to 1) and the layer it lives in. */
export const WEATHER = {
  clear: { label: 'Clear', cover: 0.18, base: 2500, top: 3900 },
  scattered: { label: 'Scattered', cover: 0.42, base: 2300, top: 4300 },
  broken: { label: 'Broken', cover: 0.62, base: 2100, top: 4600 },
};

/** Outer-atmosphere sun irradiance in scene units. All other light derives from it. */
export const SUN_POWER = 12;
