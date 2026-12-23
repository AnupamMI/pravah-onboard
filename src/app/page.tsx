import { ArrowRight, Building2, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";

const VIEWS = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, title: "New Joiner", body: "Your 90-day timeline, this week's tasks, progress and outcomes, surveys and documents." },
  { href: "/manager?as=emp_ananya", icon: Users, title: "Hiring Manager", body: "Who needs you, your four responsibilities per joiner, what's overdue, feedback." },
  { href: "/hr?as=emp_meera", icon: Building2, title: "HR", body: "Org overview, health risks, employee × phase matrix, department trends, surveys." },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center gap-8 px-4 py-12 sm:px-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label">AceVector · 90-day onboarding</p>
          <h1 className="mt-2 text-[40px] leading-[44px] font-bold">Pravah Onboard</h1>
          <p className="mt-3 max-w-xl text-fg-2">Rules decide the numbers. Agents propose. People approve. Three connected dashboards on one live database.</p>
        </div>
        <ThemeToggle />
      </div>
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        {VIEWS.map((v) => (
          <Link key={v.href} href={v.href} className="card group flex flex-col transition-transform duration-100 hover:-translate-x-px hover:-translate-y-px">
            <span className="grid h-10 w-10 place-items-center rounded-[10px] border-2 border-edge bg-accent-soft text-accent-text" aria-hidden>
              <v.icon className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <h2 className="mt-4 text-lg leading-6 font-semibold">{v.title}</h2>
            <p className="meta mt-1 flex-1">{v.body}</p>
            <span className="mt-4 inline-flex items-center gap-1 font-semibold text-accent-text">
              Open <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </span>
          </Link>
        ))}
      </div>
      <Link href="/demo" className="btn-primary self-start">
        Open the side-by-side live sync demo <ArrowRight className="h-4 w-4" aria-hidden />
      </Link>
      <p className="meta">All people and data are fictional. The role switcher is a demo identity — there is no login.</p>
    </main>
  );
}
