import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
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
import { MoneyTransactionsPage } from "./pages/MoneyTransactionsPage";
import { TransactionDetailPage } from "./pages/TransactionDetailPage";
import { SuspensePage } from "./pages/SuspensePage";
import { MoneyControlsPage } from "./pages/MoneyControlsPage";
import { PaymentsAwaitingProviderPage } from "./pages/PaymentsAwaitingProviderPage";
import { RecoveryReviewPage } from "./pages/RecoveryReviewPage";
import { IdentityReviewPage } from "./pages/IdentityReviewPage";
import { LedgerAccountPage } from "./pages/LedgerAccountPage";
import { SettlementPage } from "./pages/SettlementPage";
import { ReconciliationPage } from "./pages/ReconciliationPage";
import { RiskCompliancePage } from "./pages/RiskCompliancePage";
import { PeoplePage } from "./pages/PeoplePage";
import { PersonDetailPage } from "./pages/PersonDetailPage";
import { ProviderHealthPage } from "./pages/ProviderHealthPage";
import { JobsPage } from "./pages/JobsPage";
import { ApprovalsPage } from "./pages/ApprovalsPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { BusinessPage } from "./pages/BusinessPage";
import { GroupEconomicsPage } from "./pages/GroupEconomicsPage";
import { BusinessInputsPage } from "./pages/BusinessInputsPage";
import { DeveloperEditionPage } from "./pages/DeveloperEditionPage";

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
            <Route path="/dev-edition" element={<DeveloperEditionPage />} />
            <Route path="/business" element={<BusinessPage />} />
            <Route path="/business/inputs" element={<BusinessInputsPage />} />
            <Route path="/business/groups/:groupId" element={<GroupEconomicsPage />} />
            <Route path="/business/:category" element={<BusinessPage />} />
            <Route path="/money/transactions" element={<MoneyTransactionsPage />} />
            <Route path="/money/transactions/:id" element={<TransactionDetailPage />} />
            <Route path="/money/suspense" element={<SuspensePage />} />
            <Route path="/money/payments-awaiting" element={<PaymentsAwaitingProviderPage />} />
            <Route path="/money/controls" element={<MoneyControlsPage />} />
            <Route path="/money/controls/:key" element={<MoneyControlsPage />} />
            <Route path="/risk/recovery" element={<RecoveryReviewPage />} />
            <Route path="/risk/identity" element={<IdentityReviewPage />} />
            <Route path="/money/approvals" element={<ApprovalsPage />} />
            <Route path="/system/audit" element={<AuditLogPage />} />
            <Route path="/money/accounts/:accountId" element={<LedgerAccountPage />} />
            <Route path="/money/settlement" element={<SettlementPage />} />
            <Route path="/reconciliation" element={<ReconciliationPage />} />
            <Route path="/risk" element={<Navigate to="/risk/kyc" replace />} />
            <Route path="/risk/:tab" element={<RiskCompliancePage />} />
            <Route path="/people" element={<PeoplePage />} />
            <Route path="/people/:userId" element={<PersonDetailPage />} />
            <Route path="/groups" element={<GroupsListPage />} />
            <Route path="/groups/:groupId" element={<GroupDetailPage />} />
            <Route path="/migrations" element={<MigrationsListPage />} />
            <Route path="/migrations/:checkpointId" element={<MigrationDetailPage />} />
            <Route path="/support/tickets" element={<TicketsListPage />} />
            <Route path="/support/tickets/:ticketId" element={<TicketDetailPage />} />
            <Route path="/support/chargebacks" element={<ChargebacksListPage />} />
            <Route path="/system/health" element={<SystemHealthPage />} />
            <Route path="/system/provider" element={<ProviderHealthPage />} />
            <Route path="/system/jobs" element={<JobsPage />} />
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
