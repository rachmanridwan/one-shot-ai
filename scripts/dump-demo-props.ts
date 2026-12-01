import { writeFileSync } from "node:fs";
import { demoVideoProps } from "../packages/video/src/demo";

/**
 * Dev utility: dumps the demo composition props to JSON.
 *
 * Used to drive a render job through the API with realistic props without
 * needing the SPA. Import from `demo.ts` directly (not the package barrel) so
 * no React/Remotion module is loaded into Node.
 */
const target = process.argv[2] ?? "demo-props.json";
writeFileSync(target, JSON.stringify(demoVideoProps, null, 2), "utf8");
console.log(`wrote ${target}`);
