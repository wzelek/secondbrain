import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import { IndexedDbAdapter } from "./storage/indexeddb.js";
import { VaultService } from "./core/vault.js";
import { useAppStore } from "./state/store.js";
import "./index.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root element not found");

const vault = new VaultService(new IndexedDbAdapter("default"));

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void useAppStore.getState().initVault(vault);
