import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import { IndexedDbAdapter } from "./storage/indexeddb.js";
import { VaultService } from "./core/vault.js";
import { useAppStore } from "./state/store.js";
import { useSyncStore } from "./state/syncStore.js";
import "./index.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root element not found");

const adapter = new IndexedDbAdapter("default");
const vault = new VaultService(adapter);

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void useAppStore
  .getState()
  .initVault(vault)
  .then(() => useSyncStore.getState().initialize(vault, adapter));
