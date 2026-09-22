import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { GroupsListPage } from "./pages/GroupsListPage";
import { GroupDetailPage } from "./pages/GroupDetailPage";
import { MigrationsListPage } from "./pages/MigrationsListPage";
import { MigrationDetailPage } from "./pages/MigrationDetailPage";
import { TicketsListPage } from "./pages/TicketsListPage";
import { TicketDetailPage } from "./pages/TicketDetailPage";
import { ChargebacksListPage } from "./pages/ChargebacksListPage";
import { SystemHealthPage } from "./pages/SystemHealthPage";
import { OperationalOutcomesPage } from "./pages/OperationalOutcomesPage";
import { MaintenanceModePage } from "./pages/MaintenanceModePage";
import { AiFindingsListPage } from "./pages/AiFindingsListPage";
import { AiFindingDetailPage } from "./pages/AiFindingDetailPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<OverviewPage />} />
            <Route path="/groups" element={<GroupsListPage />} />
            <Route path="/groups/:groupId" element={<GroupDetailPage />} />
            <Route path="/migrations" element={<MigrationsListPage />} />
            <Route path="/migrations/:checkpointId" element={<MigrationDetailPage />} />
            <Route path="/support/tickets" element={<TicketsListPage />} />
            <Route path="/support/tickets/:ticketId" element={<TicketDetailPage />} />
            <Route path="/support/chargebacks" element={<ChargebacksListPage />} />
            <Route path="/system/health" element={<SystemHealthPage />} />
            <Route path="/system/operational-outcomes" element={<OperationalOutcomesPage />} />
            <Route path="/system/maintenance" element={<MaintenanceModePage />} />
            <Route path="/ai-findings" element={<AiFindingsListPage />} />
            <Route path="/ai-findings/:findingId" element={<AiFindingDetailPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
