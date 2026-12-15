import React from "react";
import ReactDOM from "react-dom/client";
import { prefetchMe } from "./lib/api";
import App from "./App";
import "./index.css";

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) {
  import("@sentry/react").then((Sentry) => {
    Sentry.init({ dsn: sentryDsn, environment: import.meta.env.MODE });
  });
}

// Kick off session check alongside React boot unless rendering a public status page.
if (!window.location.pathname.startsWith("/status/")) {
  void prefetchMe();
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
