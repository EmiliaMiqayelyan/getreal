import { Navigate } from "react-router";

import { ROUTES } from "@/constants";
import { getRoleHome } from "@/constants/navigation";
import { isAuthenticated } from "@/lib/auth";

/** Sends `/` and unknown paths to login or the first page the user can open. */
export function HomeRedirect() {
  if (!isAuthenticated()) {
    return <Navigate to={ROUTES.login} replace />;
  }
  return <Navigate to={getRoleHome() ?? ROUTES.distributors} replace />;
}
