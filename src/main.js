import { mountShell } from "./core/bootstrap.js";
import { loadFeature } from "./core/lazy-loader.js";
import "./core/markdown.js";
import "./features/links.js";
import "./features/notes.js";
import "./features/admin.js";
import { startCore } from "./core/runtime.js";
import { bindCollectionEnhancements } from "./core/collection-entry.js";

mountShell();
window.__sparkboxLoadFeature = loadFeature;
startCore();
bindCollectionEnhancements();
