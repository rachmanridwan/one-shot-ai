import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  // The API port and the dev-server port come from the repo's root .env, so a second
  // checkout (a version branch next to main) can run on other ports without editing this file.
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const env = loadEnv(mode, root, "");
  const apiPort = Number(env.PORT) || 8787;
  const webPort = Number(env.WEB_PORT) || 5173;

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    server: {
      port: webPort,
      strictPort: true,
      proxy: {
        "/api": {
          target: `http://localhost:${apiPort}`,
          changeOrigin: false,
        },
      },
      fs: {
        // Workspace packages are consumed as TypeScript source.
        allow: [root],
      },
    },
    build: {
      outDir: "dist",
      sourcemap: true,
    },
  };
});
