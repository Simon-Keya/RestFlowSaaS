import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AUTH_COOKIE_NAME } from "@/lib/constants/storage-keys";
import { routes } from "@/lib/routes";

/**
 * S0 root: send authenticated users to shop picker (client will auto-enter if one shop).
 * Replace app/page.tsx with this file (as page.tsx).
 */
export default async function RootPage() {
  const token = (await cookies()).get(AUTH_COOKIE_NAME)?.value;
  redirect(token ? routes.selectShop() : routes.login());
}
