export function startLegacyRuntime() {
  return import("../core/runtime.js").then((module) => module.startCore());
}
