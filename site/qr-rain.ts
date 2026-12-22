import { encode } from 'uqr';

const FALL_MS = 620;
const SPREAD_MS = 900;
const EVAPORATE_MS = 700;
const INK = '#0f1d33';
const RAIN = '#2f7fd6';

type Drop = { column: number; row: number; delay: number; cloudX: number };
type Weather = 'raining' | 'evaporating';

export class QrRain {
  private drops: Drop[] = [];
  private size = 0;
  private weather: Weather = 'raining';
  private startedAt = -Infinity;
  private frame = 0;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    private canvas: HTMLCanvasElement,
    private slot: HTMLElement,
    private cloud: Element,
  ) {
    new ResizeObserver(() => this.draw(performance.now())).observe(canvas);
  }

  rain(text: string): void {
    const { data, size } = encode(text, { border: 0, ecc: 'M' });
    this.size = size;
    this.drops = data.flatMap((cells, row) => cells.flatMap((isDark, column) => isDark
      ? [{
          column,
          row,
          delay: (1 - row / size) * SPREAD_MS * 0.6 + Math.random() * SPREAD_MS * 0.4,
          cloudX: 0.18 + Math.random() * 0.64,
        }]
      : []));
    this.play('raining');
  }

  evaporate(): void {
    this.play('evaporating');
  }

  private play(weather: Weather): void {
    this.weather = weather;
    this.startedAt = this.reducedMotion.matches ? -Infinity : performance.now();
    cancelAnimationFrame(this.frame);
    this.tick(performance.now());
  }

  private tick(now: number): void {
    this.draw(now);
    if (now - this.startedAt < SPREAD_MS + Math.max(FALL_MS, EVAPORATE_MS)) {
      this.frame = requestAnimationFrame((next) => this.tick(next));
    }
  }

  private draw(now: number): void {
    const context = this.canvas.getContext('2d');
    if (!context || this.size === 0) return;

    const scale = window.devicePixelRatio || 1;
    const canvasBox = this.canvas.getBoundingClientRect();
    const slotBox = this.slot.getBoundingClientRect();
    const cloudBox = this.cloud.getBoundingClientRect();
    const width = Math.round(canvasBox.width * scale);
    const height = Math.round(canvasBox.height * scale);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    const cell = Math.floor(this.slot.clientWidth * scale / this.size);
    const inset = (slotBox.width * scale - cell * this.size) / 2;
    const left = Math.round((slotBox.left - canvasBox.left) * scale + inset);
    const top = Math.round((slotBox.top - canvasBox.top) * scale + inset);
    const cloudLeft = (cloudBox.left - canvasBox.left) * scale;
    const cloudBottom = (cloudBox.bottom - canvasBox.top) * scale - cloudBox.height * scale * 0.1;

    context.clearRect(0, 0, width, height);
    for (const drop of this.drops) {
      const elapsed = now - this.startedAt - drop.delay;
      const homeX = left + drop.column * cell;
      const homeY = top + drop.row * cell;
      if (this.weather === 'evaporating') {
        const progress = Math.max(0, elapsed) / EVAPORATE_MS;
        if (progress >= 1) continue;
        context.globalAlpha = 1 - progress;
        context.fillStyle = progress > 0 ? RAIN : INK;
        context.fillRect(homeX, homeY - progress * progress * (homeY - cloudBottom), cell, cell);
        context.globalAlpha = 1;
        continue;
      }
      if (elapsed < 0) continue;
      if (elapsed >= FALL_MS) {
        context.fillStyle = INK;
        context.fillRect(homeX, homeY, cell, cell);
        continue;
      }
      const progress = elapsed / FALL_MS;
      const startX = cloudLeft + drop.cloudX * cloudBox.width * scale;
      const x = startX + (homeX - startX) * progress;
      const y = cloudBottom + (homeY - cloudBottom) * progress * progress;
      const dropWidth = cell * 0.7;
      context.fillStyle = RAIN;
      context.beginPath();
      context.roundRect(x, y, dropWidth, cell * (1 + progress), dropWidth / 2);
      context.fill();
    }
  }
}
