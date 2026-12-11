import { redirectDocument, type LoaderFunctionArgs } from "react-router";

export function loader({ url }: LoaderFunctionArgs) {
  return redirectDocument(`/dashboard/analytics${url.search}`);
}

export default function DashboardPostAnalyticsRedirect() {
  return null;
}
