import { LoginBranding } from "../login/components/LoginBranding";
import { SignupForm } from "./components/SignupForm";

export default function SignupPage() {
  return (
    <div className="flex min-h-screen w-full">
      <LoginBranding />
      <SignupForm />
    </div>
  );
}
