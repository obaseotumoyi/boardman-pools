import "./polyfill";
// Shared links look like /b/<address> (so previews work); the app itself routes by #.
if (location.pathname.startsWith("/b/")) history.replaceState(null, "", `/#/b/${location.pathname.slice(3)}`);
import "./chain";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
