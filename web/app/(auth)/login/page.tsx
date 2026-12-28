import { LoginBranding } from "./components/LoginBranding";
import { LoginForm } from "./components/LoginForm";

export default function LoginPage() {
  return (
    <div className="flex min-h-screen w-full">
      <LoginBranding />
      <LoginForm />
    </div>
  );
}
