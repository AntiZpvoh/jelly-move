import { PARTS, PART_INDEX } from './body-model.js';

export const POSE_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 7],
  [0, 4], [4, 5], [5, 6], [6, 8],
  [9, 10],
  [11, 12],
  [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
  [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 29], [27, 31], [29, 31],
  [24, 26], [26, 28], [28, 30], [28, 32], [30, 32],
];

export function adaptFrame(worldLandmarks, imageLandmarks) {
  const image = (imageLandmarks ?? []).map((point) => ({
    x: 1 - (point?.x ?? 0),
    y: point?.y ?? 0,
    visibility: point?.visibility ?? 0,
  }));
  const world = {};
  for (const part of PARTS) {
    const point = worldLandmarks?.[PART_INDEX[part]];
    if (!point) continue;
    world[part] = {
      x: -(point.x ?? 0),
      y: point.y ?? 0,
      z: point.z ?? 0,
      visibility: point.visibility ?? 0,
    };
  }
  return { image, world };
}
