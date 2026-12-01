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
    proceedToLoanForm,
    submitFinalLoanApplication,
    submitSavingsDeposit,
    submitSavingsWithdrawal,
    switchSavingsSubTab,
    switchUserDashboardTab,
    toggleSavingsRefField
} from './modules/borrower.js';
import {
    calculateInvestorLoanPreview,
    processAllInvestorAutoYields,
    submitInvestmentDeposit,
    switchInvestorTab,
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
    calculateBalloonPreview,
    calculateAmortizedPreview,
    proceedToLoanForm,
    submitFinalLoanApplication,
    submitSavingsDeposit,
    submitSavingsWithdrawal,
    // Investor
    switchInvestorTab,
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