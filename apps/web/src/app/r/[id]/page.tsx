import type { Metadata } from "next";
import { SharedReport } from "@/components/report/SharedReport";

export const metadata: Metadata = { title: "Impact report", robots: { index: false } };

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SharedReport id={id} />;
}
