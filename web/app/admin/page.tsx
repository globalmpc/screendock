import { redirect } from "next/navigation";

// The admin area is Users, Storage and Logs; Users is its first tab
export default function AdminPage() {
  redirect("/admin/users");
}
