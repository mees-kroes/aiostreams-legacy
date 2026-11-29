// ResizeObserver: native from Chrome 64. Rows, the player and the glass
// surfaces measure themselves with it; without it they never lay out.
// Runs through source.preEntry, before any app module.
import {
  ResizeObserver as ResizeObserverStandIn,
  ResizeObserverEntry as ResizeObserverEntryStandIn,
} from '@juggle/resize-observer';

const scope = window as unknown as Record<string, unknown>;

if (typeof scope.ResizeObserver !== 'function') {
  scope.ResizeObserver = ResizeObserverStandIn;
  scope.ResizeObserverEntry = ResizeObserverEntryStandIn;
}
