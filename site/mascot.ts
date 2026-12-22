export type Mood = 'idle' | 'open' | 'chew' | 'sleep';

const TILT_DEGREES = 14;

export class Mascot {
  constructor(private element: HTMLElement) {}

  setMood(mood: Mood): void {
    this.element.dataset.mood = mood;
  }

  lookAt(clientX: number, clientY: number): void {
    const box = this.element.getBoundingClientRect();
    const deltaX = clientX - (box.left + box.width / 2);
    const deltaY = clientY - (box.top + box.height * 0.55);
    const clamp = (ratio: number): number => Math.max(-1, Math.min(1, ratio));
    const turn = clamp(deltaX / box.width) * TILT_DEGREES;
    const nod = -clamp(deltaY / box.height) * TILT_DEGREES * 0.6;
    this.element.style.setProperty('--turn', `${turn.toFixed(1)}deg`);
    this.element.style.setProperty('--nod', `${nod.toFixed(1)}deg`);
  }

  mouth(): { x: number; y: number } {
    const box = this.element.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height * 0.6 };
  }

  isNear(clientX: number, clientY: number): boolean {
    const box = this.element.getBoundingClientRect();
    return clientX > box.left && clientX < box.right && clientY > box.top && clientY < box.bottom;
  }
}
