import { redirect } from "next/navigation";

// No public landing page: the app starts at the dashboard, and the root
// layout sends signed-out visitors to /login
export default function RootPage() {
  redirect("/home");
}
