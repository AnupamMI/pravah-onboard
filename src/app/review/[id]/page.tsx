import { Suspense } from "react";
import { ReviewPackPage } from "@/components/ReviewPack";

export const metadata = { title: "90-day review pack" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <ReviewPackPage joinerId={id} />
    </Suspense>
  );
}
