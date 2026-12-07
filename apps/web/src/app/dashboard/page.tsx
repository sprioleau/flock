import { redirect } from "next/navigation";
import { DASHBOARD_PATH } from "@/lib/auth/config";

/*
  The old address of home base. Bookmarks and old magic links still land
  somewhere useful.
*/
export default function DashboardPage() {
  redirect(DASHBOARD_PATH);
}
