/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CountyMap, type CountyInfo } from './CountyMap';

/**
 * Reads a compiled map straight off disk for tests, so they run against the
 * counties the game actually ships rather than a synthetic stand-in.
 * Test-only: the browser fetches these over HTTP instead.
 */
export function loadCompiledCounties(mapId: string): CountyMap {
  const base = path.resolve(process.cwd(), 'public/maps', mapId);
  const manifest = JSON.parse(readFileSync(path.join(base, 'manifest.json'), 'utf8'));
  const raw = readFileSync(path.join(base, 'counties.bin'));
  const ids = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  return new CountyMap(
    manifest.width,
    manifest.height,
    ids,
    manifest.counties as CountyInfo[],
    manifest.seaCrossings ?? [],
    manifest.mountainPasses ?? [],
  );
}
