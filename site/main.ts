import { encode } from 'uqr';
import { CloudFeeding } from './cloud-feeding.ts';
import { buildDropCommand, DURATIONS, expiryClock } from './drop-command.ts';
import { Mascot } from './mascot.ts';

const COPIED_LABEL_MS = 1600;
const SMALLEST_CLOUD = 0.4;

function find<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

function drawTerminalQr(svg: SVGSVGElement): void {
  const { data, size } = encode(svg.dataset.url ?? '', { border: 2 });
  const lightCells = data.flatMap((cells, row) => cells.flatMap((isDark, column) =>
    isDark ? [] : [`M${column} ${row}h1v1h-1z`]));
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.innerHTML = `<path fill="currentColor" d="${lightCells.join('')}"/>`;
}

function setUpCommandBuilder(): void {
  const slider = find<HTMLInputElement>('[data-duration]');
  const flags = [...document.querySelectorAll<HTMLButtonElement>('[data-flag]')];
  const cloud = find<HTMLElement>('[data-shrinking-cloud]');

  const update = (): void => {
    const duration = DURATIONS[slider.valueAsNumber];
    if (!duration) return;
    const progress = slider.valueAsNumber / (DURATIONS.length - 1);
    const activeFlags = flags
      .filter((flag) => flag.getAttribute('aria-pressed') === 'true')
      .map((flag) => flag.dataset.flag ?? '');
    slider.style.setProperty('--progress', `${progress * 100}%`);
    slider.setAttribute('aria-valuetext', duration.label);
    cloud.style.scale = String(SMALLEST_CLOUD + (1 - SMALLEST_CLOUD) * progress);
    find('[data-duration-label]').textContent = duration.label;
    find('[data-gone-at]').textContent = expiryClock(new Date(), duration.seconds);
    find('[data-built-command]').textContent = buildDropCommand(duration.flag, activeFlags);
  };

  slider.max = String(DURATIONS.length - 1);
  slider.addEventListener('input', update);
  flags.forEach((flag) => flag.addEventListener('click', () => {
    flag.setAttribute('aria-pressed', String(flag.getAttribute('aria-pressed') !== 'true'));
    update();
  }));
  setInterval(update, 30_000);
  update();
}

function setUpSleeper(): void {
  const bed = find<HTMLButtonElement>('[data-sleeper]');
  const sleeper = new Mascot(find('[data-sleeper] .mascot'));
  sleeper.setMood('sleep');
  const wake = (): void => sleeper.setMood('idle');
  const sleep = (): void => sleeper.setMood('sleep');
  bed.addEventListener('pointerenter', wake);
  bed.addEventListener('pointerleave', sleep);
  bed.addEventListener('focus', wake);
  bed.addEventListener('blur', sleep);
}

async function copyCommand(button: HTMLButtonElement): Promise<void> {
  const command = button.parentElement?.querySelector('code');
  if (!command) return;
  try {
    await navigator.clipboard.writeText(command.textContent.trim());
  }
  catch {
    window.getSelection()?.selectAllChildren(command);
    return;
  }
  button.textContent = 'Copied';
  setTimeout(() => {
    button.textContent = 'Copy';
  }, COPIED_LABEL_MS);
}

new CloudFeeding(find('[data-stage]'));
drawTerminalQr(find('[data-terminal-qr]'));
setUpCommandBuilder();
setUpSleeper();
document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((button) => {
  button.addEventListener('click', () => void copyCommand(button));
});
