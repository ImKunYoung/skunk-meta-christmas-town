let disposeTriplanarLutsHandler = null;

export function registerCityTriplanarDisposal(handler) {
  disposeTriplanarLutsHandler = handler;
}

export function disposeCityTriplanarLuts() {
  disposeTriplanarLutsHandler?.();
}
