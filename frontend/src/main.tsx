import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider, Navigate } from "react-router-dom";
import "./index.css";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";
import { CallExplorer } from "./pages/CallExplorer";
import { CallDetail } from "./pages/CallDetail";
import { PolicyManagement } from "./pages/PolicyManagement";
import { IncidentManagement } from "./pages/IncidentManagement";
import { SystemMonitoring } from "./pages/SystemMonitoring";

const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: "calls", element: <CallExplorer /> },
      { path: "calls/:callId", element: <CallDetail /> },
      { path: "policies", element: <PolicyManagement /> },
      { path: "incidents", element: <IncidentManagement /> },
      { path: "system", element: <SystemMonitoring /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
