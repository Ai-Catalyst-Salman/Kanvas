import { AuthGate } from "@/components/auth/AuthGate";
import { ClientEditor } from "@/components/editor/ClientEditor";

/** Batch 17: signed-in @workspace accounts only (components/auth/AuthGate). */
export default function Home() {
  return (
    <AuthGate>
      <ClientEditor />
    </AuthGate>
  );
}
