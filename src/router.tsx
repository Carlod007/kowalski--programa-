import {
  createBrowserRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { useAuthStore } from "@/store/authStore";
import Login from "@/pages/auth/Login";
import Onboarding from "@/pages/Onboarding";
import Dashboard from "@/pages/Dashboard";
import RegisterIncome from "@/pages/RegisterIncome";
import RegisterExpense from "@/pages/RegisterExpense";
import CloseMonth from "@/pages/CloseMonth";
import History from "@/pages/History";
import EditTransaction from "@/pages/EditTransaction";
import { lazy, Suspense } from "react";
import Settings from "@/pages/Settings";
import Movements from "@/pages/Movements";
import SavingsGoals from "@/pages/SavingsGoals";
import AdminOnboarding from "@/pages/AdminOnboarding";
import ExpenseTemplates from "@/pages/ExpenseTemplates";
import SubcategoryBudgets from "@/pages/SubcategoryBudgets";

const ChartsScreen = lazy(() => import("@/pages/ChartsScreen"));
const Loans = lazy(() => import("@/pages/Loans"));
const CreditCards = lazy(() => import("@/pages/CreditCards"));
const UpcomingDueDates = lazy(() => import("@/pages/UpcomingDueDates"));
const ADMIN_UID = import.meta.env.VITE_ADMIN_UID;

function LoadingScreen() {
  return (
    <div className="flex h-screen items-center justify-center">Cargando...</div>
  );
}

function RootRedirect() {
  const { user, userProfile, isAuthLoading, isProfileLoading } = useAuthStore();

  if (isAuthLoading || isProfileLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (!userProfile) return <Navigate to="/login" replace />;
  if (userProfile.dataDeletionMode)
    return <Navigate to="/settings" replace />;
  if (!userProfile.onboardingCompleted)
    return <Navigate to="/onboarding" replace />;
  return <Navigate to="/dashboard" replace />;
}

function LoginGuard() {
  const { user, userProfile, isAuthLoading, isProfileLoading } = useAuthStore();

  if (isAuthLoading || isProfileLoading) return <LoadingScreen />;
  if (!user) return <Outlet />;
  if (!userProfile) return <Outlet />;
  if (userProfile.dataDeletionMode)
    return <Navigate to="/settings" replace />;
  if (!userProfile.onboardingCompleted)
    return <Navigate to="/onboarding" replace />;
  return <Navigate to="/dashboard" replace />;
}

function OnboardingGuard() {
  const { user, userProfile, isAuthLoading, isProfileLoading } = useAuthStore();

  if (isAuthLoading || isProfileLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (!userProfile) return <Navigate to="/login" replace />;
  if (userProfile.dataDeletionMode)
    return <Navigate to="/settings" replace />;
  if (userProfile.onboardingCompleted)
    return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

function ProtectedLayout() {
  const { user, userProfile, isAuthLoading, isProfileLoading } = useAuthStore();
  const location = useLocation();

  if (isAuthLoading || isProfileLoading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (!userProfile) return <Navigate to="/login" replace />;
  if (userProfile.dataDeletionMode) {
    return location.pathname === "/settings" ? (
      <Outlet />
    ) : (
      <Navigate to="/settings" replace />
    );
  }
  if (!userProfile.onboardingCompleted)
    return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

function AdminGuard() {
  const { user } = useAuthStore();
  if (!ADMIN_UID || user?.uid !== ADMIN_UID)
    return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

const router = createBrowserRouter([
  {
    path: "/",
    element: <RootRedirect />,
  },
  {
    path: "/login",
    element: <LoginGuard />,
    children: [
      {
        path: "/login",
        element: <Login />,
      },
    ],
  },
  {
    element: <OnboardingGuard />,
    children: [
      {
        path: "/onboarding",
        element: <Onboarding />,
      },
    ],
  },
  {
    element: <ProtectedLayout />,
    children: [
      {
        path: "/dashboard",
        element: <Dashboard />,
      },
      {
        path: "/income/new",
        element: <RegisterIncome />,
      },
      {
        path: "/expense/new",
        element: <RegisterExpense />,
      },
      {
        path: "/expense-templates",
        element: <ExpenseTemplates />,
      },
      {
        path: "/subcategory-budgets",
        element: <SubcategoryBudgets />,
      },
      {
        path: "/close-month",
        element: <CloseMonth />,
      },
      {
        path: "/close-month/:monthId",
        element: <CloseMonth />,
      },
      {
        path: "/history",
        element: <History />,
      },
      {
        path: "/history/edit/:monthId/:txId",
        element: <EditTransaction />,
      },
      {
        path: "/charts",
        element: (
          <Suspense
            fallback={
              <div className="flex h-dvh items-center justify-center text-stone-400">
                Cargando...
              </div>
            }
          >
            <ChartsScreen />
          </Suspense>
        ),
      },
      {
        path: "/settings",
        element: <Settings />,
      },
      {
        path: "/movements",
        element: <Movements />,
      },
      {
        path: "/goals",
        element: <SavingsGoals />,
      },
      {
        path: "/loans",
        element: (
          <Suspense fallback={<LoadingScreen />}>
            <Loans />
          </Suspense>
        ),
      },
      {
        path: "/credit-cards",
        element: (
          <Suspense fallback={<LoadingScreen />}>
            <CreditCards />
          </Suspense>
        ),
      },
      {
        path: "/upcoming",
        element: (
          <Suspense fallback={<LoadingScreen />}>
            <UpcomingDueDates />
          </Suspense>
        ),
      },
      {
        element: <AdminGuard />,
        children: [
          {
            path: "/admin",
            element: <AdminOnboarding />,
          },
        ],
      },
    ],
  },
]);

export default function AppRouter() {
  return <RouterProvider router={router} />;
}
