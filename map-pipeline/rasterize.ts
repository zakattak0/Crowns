import type { MultiPolygonCoords, PolygonCoords } from './fetch-natural-earth.js';

export interface GeoBBox {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

export interface RasterizeOptions {
  width: number;
  height: number;
  bbox: GeoBBox;
}

interface Edge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const LAND = 1;

/**
 * Rasterizes MultiPolygons (equirectangular lon/lat) into a binary land mask
 * via scanline polygon fill. Rings within a polygon (exterior + holes) all
 * contribute edges to the same even-odd scan, so holes are handled
 * automatically without special-casing. Elevation/terrain typing happens
 * later in generate-terrain.
 */
export function rasterizeMultiPolygons(
  multiPolygons: MultiPolygonCoords[],
  { width, height, bbox }: RasterizeOptions,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const lonToX = (lon: number) => ((lon - bbox.minLon) / (bbox.maxLon - bbox.minLon)) * width;
  const latToY = (lat: number) => ((bbox.maxLat - lat) / (bbox.maxLat - bbox.minLat)) * height;

  for (const multiPolygon of multiPolygons) {
    for (const polygon of multiPolygon) {
      rasterizePolygon(polygon, out, width, height, lonToX, latToY);
    }
  }
  return out;
}

function rasterizePolygon(
  rings: PolygonCoords,
  out: Uint8Array,
  width: number,
  height: number,
  lonToX: (lon: number) => number,
  latToY: (lat: number) => number,
): void {
  const edges: Edge[] = [];
  let minScanY = Infinity;
  let maxScanY = -Infinity;

  for (const ring of rings) {
    const points = ring.map(([lon, lat]: [number, number]) => [lonToX(lon), latToY(lat)] as const);
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[(i + 1) % points.length];
      if (y0 === y1) continue;
      edges.push({ x0, y0, x1, y1 });
      minScanY = Math.min(minScanY, y0, y1);
      maxScanY = Math.max(maxScanY, y0, y1);
    }
  }
  if (edges.length === 0) return;

  // Only scan rows the polygon actually spans -- on a world map most shapes
  // cover a tiny slice of the grid, and scanning every row is the difference
  // between a fast build and a multi-minute one.
  const startY = Math.max(0, Math.floor(minScanY));
  const endY = Math.min(height - 1, Math.ceil(maxScanY));

  const crossings: number[] = [];
  for (let py = startY; py <= endY; py++) {
    const scanY = py + 0.5;
    crossings.length = 0;
    for (const { x0, y0, x1, y1 } of edges) {
      const yMin = Math.min(y0, y1);
      const yMax = Math.max(y0, y1);
      if (scanY < yMin || scanY >= yMax) continue;
      const t = (scanY - y0) / (y1 - y0);
      crossings.push(x0 + t * (x1 - x0));
    }
    crossings.sort((a, b) => a - b);

    const rowOffset = py * width;
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const xStart = Math.max(0, Math.round(crossings[i]));
      const xEnd = Math.min(width - 1, Math.round(crossings[i + 1]) - 1);
      for (let px = xStart; px <= xEnd; px++) {
        out[rowOffset + px] = LAND;
      }
    }
  }
}
