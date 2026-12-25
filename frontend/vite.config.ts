import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev` in a browser talks to `go run ./cmd/devserver`.
export default defineConfig({
  plugins: [react()],
  build: { target: "es2022", chunkSizeWarningLimit: 800 },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:34117",
        // The server answers only its own pages; these are, but for the port.
        configure: (proxy) => proxy.on("proxyReq", (req) => req.removeHeader("origin")),
      },
    },
  },
});
