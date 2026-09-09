import { Texture } from 'pixi.js';

const RENDER_SIZE = 64;
const cache = new Map<string, Texture>();

/**
 * Rasterizes an emoji to a texture once and caches it. Emoji give instantly
 * readable building icons at any zoom without needing hand-drawn art, and a
 * dark rounded plate behind them keeps them legible on top of bright nation
 * colors.
 */
export function emojiTexture(emoji: string): Texture {
  const cached = cache.get(emoji);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = RENDER_SIZE;
  canvas.height = RENDER_SIZE;
  const ctx = canvas.getContext('2d')!;

  const radius = RENDER_SIZE * 0.24;
  const inset = RENDER_SIZE * 0.06;
  ctx.fillStyle = 'rgba(8, 15, 24, 0.82)';
  ctx.beginPath();
  ctx.roundRect(inset, inset, RENDER_SIZE - inset * 2, RENDER_SIZE - inset * 2, radius);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = RENDER_SIZE * 0.045;
  ctx.stroke();

  ctx.font = `${Math.round(RENDER_SIZE * 0.6)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, RENDER_SIZE / 2, RENDER_SIZE * 0.54);

  const texture = Texture.from(canvas);
  cache.set(emoji, texture);
  return texture;
}
