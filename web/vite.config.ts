import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  // Separate long-lived chunks: React and the Solana library change rarely, so returning
  // visitors load them from cache and only fetch the small app chunk.
  build: { rollupOptions: { output: { manualChunks: { react: ["react", "react-dom"], solana: ["@solana/web3.js"] } } } },
  resolve: { alias: { buffer: "buffer/" } },
  server: {
    proxy: {},
  },
});
