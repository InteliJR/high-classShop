import { Navigate, useParams } from "react-router-dom";
import { useAuth } from "../store/authStateManager";
import { processPathForRole } from "../lib/process-link";

/** Destino dos links `/processes/:processId` enviados por e-mail. */
export default function ProcessLinkRedirect() {
  const { processId = "" } = useParams();
  const user = useAuth((state) => state.user);

  // Sem usuário o ProtectedRoute que envolve esta rota já redireciona ao login.
  if (!user) return null;

  return <Navigate to={processPathForRole(user.role, processId)} replace />;
}
