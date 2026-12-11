import { redirect, type LoaderFunctionArgs } from "react-router";

export function loader({ url }: LoaderFunctionArgs) {
  return redirect(`/dashboard/analytics${url.search}`);
}

export default function DashboardPostAnalyticsRedirect() {
  return null;
}
