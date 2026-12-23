import { ArrowRight, Building2, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/ThemeToggle";

const VIEWS = [
  { href: "/joiner?as=emp_sneha", icon: UserRound, title: "New Joiner", body: "Your 90-day timeline, this week's tasks, progress and outcome rings, surveys." },
  { href: "/manager?as=emp_ananya", icon: Users, title: "Hiring Manager", body: "Your joiners, what's overdue, your responsibilities and feedback." },
  { href: "/hr?as=emp_meera", icon: Building2, title: "HR", body: "Org overview, employee × phase matrix, department trends, surveys." },
];

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-8 px-4 py-10">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label">AceVector · 90-day onboarding</p>
          <h1 className="mt-2 text-3xl font-semibold sm:text-4xl">Pravah Onboard</h1>
          <p className="mt-2 max-w-xl text-fg-2">Rules decide the numbers. Agents propose. People approve. Three connected dashboards on one live database.</p>
        </div>
        <ThemeToggle />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {VIEWS.map((v) => (
          <Link key={v.href} href={v.href} className="card group transition-colors hover:border-accent/50">
            <v.icon className="h-5 w-5 text-accent-text" aria-hidden />
            <h2 className="mt-3 font-semibold">{v.title}</h2>
            <p className="mt-1 text-sm text-fg-2">{v.body}</p>
            <span className="mt-3 inline-flex items-center gap-1 text-sm text-accent-text">
              Open <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </div>
      <Link href="/demo" className="btn-primary self-start">
        Open the side-by-side live sync demo <ArrowRight className="h-4 w-4" />
      </Link>
      <p className="text-xs text-fg-3">All people and data are fictional. The role switcher is a demo identity — there is no login.</p>
    </main>
  );
}
