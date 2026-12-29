import Link from "next/link";
import { VerifyForm } from "@/components/Letters";

export const metadata = { title: "Verify a letter" };

// Public: anyone holding a Pravah Onboard sample letter can check its code. Only validity, the letter type, the issue
// date, the (fictional) issuer and the person's masked name are ever shown — no salary, no other data.
export default function Page() {
  return (
    <main id="main" className="mx-auto max-w-2xl space-y-6 px-4 py-10 sm:py-14">
      <header>
        <p className="label">Pravah Onboard · public check</p>
        <h1 className="mt-1 text-[32px] leading-[38px] sm:text-[40px] sm:leading-[46px]">
          Verify a <span className="hl">letter</span>
        </h1>
        <p className="meta mt-2 text-[16px] leading-[1.55]">
          Enter the verification code printed at the bottom of a relieving or experience letter. You&apos;ll see whether it&apos;s genuine, the letter type, the issue date and the person&apos;s initials — nothing else.
        </p>
      </header>
      <VerifyForm />
      <p className="meta">
        Every letter from this demo is a SAMPLE from a fictional company, about fictional people. <Link href="/" className="underline underline-offset-2">Back to Pravah Onboard</Link>
      </p>
    </main>
  );
}
