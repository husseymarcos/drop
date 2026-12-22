import { formatRemaining } from '../src/cli/terminal-output.ts';
import { Mascot } from './mascot.ts';
import { QrRain } from './qr-rain.ts';
import { createSampleLink, SAMPLE_LIFETIME_MS } from './sample-link.ts';

const DRAG_THRESHOLD_PX = 6;
const SWALLOW_MS = 420;
const CHEW_MS = 900;
const SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

type Stage = 'hungry' | 'chewing' | 'sharing';

function find<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  const power = Math.min(Math.floor(Math.log2(bytes) / 10), units.length);
  return `${(bytes / 1024 ** power).toFixed(1)} ${units[power - 1]}`;
}

export class CloudFeeding {
  private mascot: Mascot;
  private rain: QrRain;
  private link: HTMLAnchorElement;
  private openLink: HTMLAnchorElement;
  private fileName: HTMLElement;
  private status: HTMLElement;
  private announcement: HTMLElement;
  private stopButton: HTMLButtonElement;
  private expiresAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private root: HTMLElement) {
    const cloud = find<HTMLElement>(root, '.mascot');
    this.mascot = new Mascot(cloud);
    this.link = find(root, '[data-qr-slot]');
    this.openLink = find(root, '[data-open-sample]');
    this.fileName = find(root, '[data-file-name]');
    this.status = find(root, '[data-status]');
    this.announcement = find(root, '[data-announcement]');
    this.stopButton = find(root, '[data-stop]');
    this.rain = new QrRain(find(root, '[data-rain]'), this.link, cloud);

    this.stopButton.addEventListener('click', () => this.stop());
    root.querySelectorAll<HTMLButtonElement>('[data-food]')
      .forEach((food) => this.makeEdible(food));
    this.acceptDesktopFiles();
    window.addEventListener('pointermove', (event) =>
      this.mascot.lookAt(event.clientX, event.clientY), { passive: true });
  }

  private get stage(): Stage {
    return this.root.dataset.stage as Stage;
  }

  private set stage(stage: Stage) {
    this.root.dataset.stage = stage;
  }

  private makeEdible(food: HTMLButtonElement): void {
    let origin: { x: number; y: number } | undefined;
    let wasDragged = false;

    food.addEventListener('pointerdown', (event) => {
      origin = { x: event.clientX, y: event.clientY };
      wasDragged = false;
      food.setPointerCapture(event.pointerId);
    });
    food.addEventListener('pointermove', (event) => {
      if (!origin) return;
      const deltaX = event.clientX - origin.x;
      const deltaY = event.clientY - origin.y;
      if (!wasDragged && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) return;
      wasDragged = true;
      food.classList.add('is-dragged');
      food.style.translate = `${deltaX}px ${deltaY}px`;
      this.mascot.setMood(this.mascot.isNear(event.clientX, event.clientY) ? 'open' : 'idle');
    });
    const release = (event: PointerEvent): void => {
      if (!origin) return;
      origin = undefined;
      food.classList.remove('is-dragged');
      if (!wasDragged) return;
      if (event.type === 'pointerup' && this.mascot.isNear(event.clientX, event.clientY)) {
        void this.eat(food);
        return;
      }
      food.style.translate = '';
      this.mascot.setMood('idle');
    };
    food.addEventListener('pointerup', release);
    food.addEventListener('pointercancel', release);
    food.addEventListener('click', () => {
      if (!wasDragged) void this.eat(food);
      wasDragged = false;
    });
  }

  private async eat(food: HTMLButtonElement): Promise<void> {
    if (this.stage !== 'hungry') return;
    this.stage = 'chewing';
    this.mascot.setMood('open');
    if (!this.reducedMotion.matches) {
      const box = food.getBoundingClientRect();
      const mouth = this.mascot.mouth();
      const [startX = 0, startY = 0] = food.style.translate.split(' ').map(Number.parseFloat);
      const endX = startX + mouth.x - (box.left + box.width / 2);
      const endY = startY + mouth.y - (box.top + box.height / 2);
      await food.animate([
        { translate: `${startX}px ${startY}px`, scale: 1, opacity: 1 },
        { translate: `${endX}px ${endY}px`, scale: 0.55, opacity: 1, offset: 0.8 },
        { translate: `${endX}px ${endY}px`, scale: 0.1, opacity: 0 },
      ], { duration: SWALLOW_MS, easing: 'ease-in' }).finished;
    }
    food.style.translate = '';
    await this.digest(food.dataset.food ?? '', food.dataset.size ?? '');
  }

  private acceptDesktopFiles(): void {
    const carriesFiles = (event: DragEvent): boolean =>
      event.dataTransfer?.types.includes('Files') ?? false;

    window.addEventListener('dragover', (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      this.mascot.lookAt(event.clientX, event.clientY);
      if (this.stage === 'hungry') this.mascot.setMood('open');
    });
    window.addEventListener('dragleave', (event) => {
      if (!event.relatedTarget && this.stage === 'hungry') this.mascot.setMood('idle');
    });
    window.addEventListener('drop', (event) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (!file) return;
      if (this.stage === 'sharing') this.stop();
      if (this.stage !== 'hungry') return;
      this.stage = 'chewing';
      this.root.scrollIntoView({ block: 'start' });
      void this.digest(file.name, sizeLabel(file.size));
    });
  }

  private async digest(name: string, size: string): Promise<void> {
    this.mascot.setMood('chew');
    await wait(this.reducedMotion.matches ? 0 : CHEW_MS);
    this.mascot.setMood('idle');
    this.share(name, size);
  }

  private share(name: string, size: string): void {
    this.expiresAt = Date.now() + SAMPLE_LIFETIME_MS;
    const url = createSampleLink(location.origin, this.expiresAt);
    this.link.href = url;
    this.openLink.href = url;
    this.fileName.textContent = `${name} · ${size}`;
    this.announcement.textContent = `${name} is ready. The QR code opens a sample page.`;
    this.stage = 'sharing';
    this.rain.rain(url);
    this.updateCountdown();
    this.timer = setInterval(() => this.updateCountdown(), 1000);
  }

  private updateCountdown(): void {
    const remaining = this.expiresAt - Date.now();
    if (remaining <= 0) this.stop();
    else this.status.textContent = `Link expires in ${formatRemaining(remaining)}`;
  }

  private stop(): void {
    clearInterval(this.timer);
    this.rain.evaporate();
    const hadFocus = this.root.querySelector('[data-share-card]')?.contains(document.activeElement);
    this.stage = 'hungry';
    this.announcement.textContent = 'The link is gone.';
    const firstFood = this.root.querySelector<HTMLButtonElement>('[data-food]');
    if (hadFocus) firstFood?.focus({ preventScroll: true });
    firstFood?.animate(
      [{ scale: 0.6 }, { scale: 1 }],
      { duration: this.reducedMotion.matches ? 0 : 400, easing: SPRING },
    );
  }
}
