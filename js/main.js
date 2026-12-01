import { state } from './state/store.js';
import { closeModal, openModal } from './utils/helpers.js';
import { fetchAllPortalData } from './services/dataService.js';
import {
    handleLogin,
    handlePasswordReset,
    initApp,
    logout,
    openResetPasswordModal
} from './modules/auth.js';
import {
    markAllNotificationsRead,
    toggleNotificationDropdown
} from './modules/notifications.js';
import {
    calculateAmortizedPreview,
    calculateBalloonPreview,
    openClientPayLoanModal,
    openQRViewerModal,
    previewWithdrawalQR,
    proceedToLoanForm,
    submitClientLoanPayment,
    submitFinalLoanApplication,
    submitSavingsDeposit,
    submitSavingsWithdrawal,
    switchSavingsSubTab,
    switchUserDashboardTab,
    toggleSavingsRefField,
    updateClientPayDefaults
} from './modules/borrower.js';
import {
    calculateInvestorLoanPreview,
    processAllInvestorAutoYields,
    submitInvestmentDeposit,
    switchInvestorTab,
    toggleInvestorDepositRefField,
    toggleInvestorLoanType
} from './modules/investor.js';
import {
    approveAndReleaseLoan,
    approveInvestment,
    approveSavingsDeposit,
    approveSavingsWithdrawal,
    deleteCashflowEntry,
    executeRelinkMemberRecords,
    handleCreateMember,
    openCreateMemberModal,
    openEditLoanModal,
    openEditMemberModal,
    openMemberSOAModal,
    openPaymentModal,
    openReconcileCashModal,
    openRelinkMemberModal,
    openViewLoanDetailsModal,
    rejectInvestment,
    rejectLoan,
    rejectSavingsDeposit,
    rejectSavingsWithdrawal,
    renderAdminTables,
    renderLoanRiskPieChart,
    runMonthlyYieldCheck,
    saveLoanEdits,
    saveMemberEdits,
    submitCashReconciliation,
    submitLoanPayment,
    submitManualCashflow,
    switchAdminTab,
    syncMissingLoanReleasesToCashflow,
    updatePaymentKindDefaults
} from './modules/admin.js';

// I-expose sa window ang mga handlers na tinatawag ng inline HTML (onclick / onsubmit / oninput)
Object.assign(window, {
    openModal,
    closeModal,
    // Auth & Navigation
    handleLogin,
    logout,
    openResetPasswordModal,
    handlePasswordReset,
    toggleNotificationDropdown,
    markAllNotificationsRead,
    // Borrower
    switchUserDashboardTab,
    switchSavingsSubTab,
    toggleSavingsRefField,
    previewWithdrawalQR,
    openQRViewerModal,
    calculateBalloonPreview,
    calculateAmortizedPreview,
    proceedToLoanForm,
    submitFinalLoanApplication,
    openClientPayLoanModal,
    updateClientPayDefaults,
    submitClientLoanPayment,
    submitSavingsDeposit,
    submitSavingsWithdrawal,
    // Investor
    switchInvestorTab,
    toggleInvestorDepositRefField,
    toggleInvestorLoanType,
    calculateInvestorLoanPreview,
    submitInvestmentDeposit,
    processAllInvestorAutoYields: () => runMonthlyYieldCheck(),
    // Admin
    switchAdminTab,
    openReconcileCashModal,
    submitCashReconciliation,
    syncMissingLoanReleasesToCashflow,
    renderLoanRiskPieChart,
    submitManualCashflow,
    deleteCashflowEntry,
    renderAdminTables,
    approveAndReleaseLoan,
    rejectLoan,
    openPaymentModal,
    updatePaymentKindDefaults,
    submitLoanPayment,
    openEditLoanModal,
    saveLoanEdits,
    approveSavingsDeposit,
    rejectSavingsDeposit,
    approveSavingsWithdrawal,
    rejectSavingsWithdrawal,
    approveInvestment,
    rejectInvestment,
    openCreateMemberModal,
    handleCreateMember,
    openEditMemberModal,
    saveMemberEdits,
    openRelinkMemberModal,
    executeRelinkMemberRecords,
    openMemberSOAModal,
    openViewLoanDetailsModal
});

// Debug helper sa Browser DevTools Console: i-type lang ang `BayanFundDebug.state`
window.BayanFundDebug = {
    state,
    refreshData: fetchAllPortalData
};

window.addEventListener('DOMContentLoaded', initApp);
