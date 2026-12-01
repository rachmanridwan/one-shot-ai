import { registerRoot } from "remotion";
import { RemotionRoot } from "./Root";

/**
 * Bundle entry point.
 *
 * The worker points @remotion/bundler at this file; `remotion studio` uses it
 * too. Everything reachable from here is exactly what ships to both the browser
 * Player and the renderer.
 */
registerRoot(RemotionRoot);
