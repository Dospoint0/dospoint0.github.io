// Tunable independently of the projection shader and camera. The day and night WebPs can be
// replaced at matching framing/resolution without changing those systems.
export const clockAppearance = {
  // Linear RGB gains on the original glTF albedo, not a second tone mapping step.
  numbers: { day: [1.05, 0.82, 0.59], night: [0.17, 0.15, 0.12] },
  'second-hand': { day: [0.52, 0.72, 0.54], night: [0.082, 0.34, 0.24] },
} as const;

export const calendarAppearance = {
  // Linear transmittance of dark ink on lit plates. Shadowed plates instead use muted warm ink
  // for contrast; the threshold is linear luminance sampled from the actual approved background.
  day: [0.10, 0.082, 0.065],
  night: [0.086, 0.068, 0.053],
  shadowInk: 0x6a593f,
  shadowThreshold: [0.010, 0.032],
} as const;

export const terminalAppearance = {
  day: [0.18, 0.87, 0.32],
  night: [0.09, 0.59, 0.19],
} as const;
