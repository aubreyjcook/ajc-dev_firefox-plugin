const IDLE_CYCLES_REQUIRED = 8;
const MAX_SCROLL_CYCLES = 5000;
const MIN_DELAY_MS = 800;
const MAX_DELAY_MS = 1500;

export interface ScrollController {
  start: (onIdle: () => void) => void;
  stop: () => void;
  notifyMediaSeen: (count: number) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelay(): number {
  return MIN_DELAY_MS + Math.floor(Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS));
}

function findScrollRoot(): Element | Window {
  const candidates = [
    document.querySelector('[data-testid="primaryColumn"]'),
    document.querySelector('main[role="main"]'),
    document.scrollingElement,
  ];

  for (const el of candidates) {
    if (el && el instanceof HTMLElement) {
      return el;
    }
  }
  return window;
}

function scrollOnce(root: Element | Window): void {
  if (root === window || root instanceof Window) {
    window.scrollBy(0, Math.max(600, Math.floor(window.innerHeight * 0.85)));
    return;
  }

  const el = root as HTMLElement;
  el.scrollTop = el.scrollTop + Math.max(600, Math.floor(el.clientHeight * 0.85));
  window.scrollBy(0, Math.max(400, Math.floor(window.innerHeight * 0.5)));
}

export function createScrollController(): ScrollController {
  let running = false;
  let idleCycles = 0;
  let cycles = 0;
  let mediaSinceLastCycle = 0;

  return {
    notifyMediaSeen(count: number) {
      if (count > 0) {
        mediaSinceLastCycle += count;
      }
    },

    stop() {
      running = false;
    },

    start(onIdle: () => void) {
      if (running) {
        return;
      }
      running = true;
      idleCycles = 0;
      cycles = 0;
      mediaSinceLastCycle = 0;

      void (async () => {
        while (running) {
          const root = findScrollRoot();
          scrollOnce(root);
          await sleep(randomDelay());

          cycles += 1;
          if (mediaSinceLastCycle > 0) {
            idleCycles = 0;
            mediaSinceLastCycle = 0;
          } else {
            idleCycles += 1;
          }

          if (idleCycles >= IDLE_CYCLES_REQUIRED || cycles >= MAX_SCROLL_CYCLES) {
            running = false;
            onIdle();
            return;
          }
        }
      })();
    },
  };
}
