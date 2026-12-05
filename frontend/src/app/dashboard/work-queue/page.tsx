import WorkQueueScreen from "@/components/ap/WorkQueueScreen";

export default async function WorkQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const params = await searchParams;
  const initialView = params.view === "exceptions" ? "exceptions" : "invoices";
  return <WorkQueueScreen initialView={initialView} />;
}
