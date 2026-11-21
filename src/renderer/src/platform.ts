// The OS the main process runs on, exposed by the preload script.
// Falls back to 'darwin' (the app's original platform) when the bridge
// value is missing, e.g. in unit tests that stub window.api by hand.

export function getPlatform(): string {
  return window.qfPlatform ?? 'darwin';
}

export function isMac(): boolean {
  return getPlatform() === 'darwin';
}
