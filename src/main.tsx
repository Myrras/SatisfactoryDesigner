import React from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";

import App from "./App";
import "./styles/global.css";

async function start() {
  // A plain browser on the dev server has no backend; production drops this.
  if (import.meta.env.DEV && !isTauri()) {
    (await import("./dev/mock")).mockTauri();
  }
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
