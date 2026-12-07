import { redirect } from "next/navigation";
import { DASHBOARD_PATH } from "@/lib/auth/config";

/*
  The old home page. The sidebar now reaches every page, so bookmarks to
  /home land on the emails instead.
*/
export default function HomePage() {
  redirect(DASHBOARD_PATH);
}
