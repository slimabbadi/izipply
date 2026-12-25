import type { ShotRequest } from '../scripts/shot.mjs';

/** What scripts/shot.mjs was asked for. */
export const shotRequest = () => JSON.parse(process.env.SHOT_REQUEST!) as ShotRequest;
