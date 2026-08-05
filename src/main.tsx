import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "@/App";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import "@/styles.css";

// dragDropEnabled:false (tauri.conf.json) leaves WebView2's AllowExternalDrop at
// its default true, which hands the whole page back to Chromium's default drop
// behaviour: dropping a file NAVIGATES the frame and takes every PTY with it.
// The kanban columns and Excalidraw preventDefault in their own handlers first —
// these window listeners only neutralise everything nobody handles.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => e.preventDefault());
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 30_000,
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("Root element #root not found");

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <div className="dark h-full">
          <App />
        </div>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
