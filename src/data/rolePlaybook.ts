// What the pre-joining pack draws on besides the joiner's own plan: AceVector's Day-1 basics and, per role, the first
// projects, measurable 30/60/90 outcomes, KRA areas, what to watch for and the tools IT sets up. Company data for the
// demo (fictional). The AI may only reword these; it never adds names, dates or times that aren't in the data.

export const DAY_ONE = {
  arrival: "09:30",
  venue: "AceVector Bengaluru — reception, ground floor",
  documents: ["Original government photo ID", "PAN card", "Two passport-size photos", "A cancelled cheque for salary details"],
} as const;

export interface RolePlay {
  /** Matched against the designation (first match wins); a department-only entry has no `match`. */
  match?: RegExp;
  department?: string;
  projects: string[];
  d30: string[];
  d60: string[];
  d90: string[];
  kraAreas: string[];
  watch: string[];
  tools: string[];
}

export const ROLE_PLAYBOOK: RolePlay[] = [
  {
    match: /software engineer|developer/i,
    projects: ["A starter bug from the team backlog", "A small feature behind a flag with a code review", "Reading the on-call runbook"],
    d30: ["Development environment running and first pull request merged", "3 code reviews given with comments"],
    d60: ["2 small features shipped to production", "Takes part in one on-call shadow week"],
    d90: ["Owns one service area with no open review comments older than 2 days", "Fixes 5 production bugs end to end"],
    kraAreas: ["Code delivery", "Code quality", "Production ownership", "Team collaboration"],
    watch: ["Getting stuck on access or setup for more than a day", "Too few reviews requested in the first weeks"],
    tools: ["Laptop with dev tools", "Code repository and CI access", "Cloud console (read-only to start)"],
  },
  {
    match: /product engineer/i,
    projects: ["A UI fix from the product backlog", "Sitting in on one customer call", "A small A/B test set-up"],
    d30: ["First pull request merged", "Has heard 2 customer calls"],
    d60: ["Ships one user-facing improvement", "Writes one short product note from customer feedback"],
    d90: ["Owns one product area's bug queue", "Ships 3 improvements tied to a product metric"],
    kraAreas: ["Feature delivery", "Customer understanding", "Product quality", "Collaboration with Product"],
    watch: ["No customer exposure by Week 3", "Unclear priorities between Product and Engineering"],
    tools: ["Laptop with dev tools", "Code repository and CI access", "Analytics dashboard"],
  },
  {
    match: /talent acquisition|recruit/i,
    projects: ["Shadowing three interview loops", "Taking over one open role's pipeline", "Cleaning up candidate records in the ATS"],
    d30: ["Shadowed 3 interview loops", "ATS records for one role are complete"],
    d60: ["Runs 5 screening calls a week on their own", "Keeps time-to-first-response under 2 working days"],
    d90: ["Owns 2 open roles end to end", "Candidate feedback score at or above the team average"],
    kraAreas: ["Pipeline ownership", "Candidate experience", "Hiring-manager partnership", "Data accuracy"],
    watch: ["Candidates waiting too long for replies", "Not yet confident with the ATS by Week 2"],
    tools: ["Laptop", "ATS access", "Calendar booking access", "HRMS (read-only)"],
  },
  {
    match: /people operations|hr associate/i,
    projects: ["Updating one batch of employee records in the HRMS", "Preparing the next joining cohort's paperwork", "Answering HR helpdesk tickets with the buddy"],
    d30: ["Closes 10 HR helpdesk tickets with the buddy", "Knows where every joining document lives"],
    d60: ["Runs one joining cohort's paperwork", "Tickets answered within 2 working days"],
    d90: ["Owns the joining paperwork process", "No open record errors in the monthly HRMS audit"],
    kraAreas: ["Accurate HR operations", "Employee support", "Process ownership", "Compliance"],
    watch: ["Not knowing who to ask for help", "Policy training (POSH) left late"],
    tools: ["Laptop", "HRMS access", "HR helpdesk queue", "Shared HR drive"],
  },
  {
    match: /cs associate|customer success/i,
    projects: ["Reading the last month of escalations", "Shadowing 5 customer calls", "Taking over 3 low-risk accounts"],
    d30: ["Shadowed 5 customer calls", "Knows the top 10 product questions"],
    d60: ["Manages 5 accounts with the manager reviewing", "First replies within 1 working day"],
    d90: ["Owns 10 accounts", "Renewal-risk notes up to date for every account"],
    kraAreas: ["Account ownership", "Response quality", "Product knowledge", "Renewal health"],
    watch: ["Product training not finished before taking accounts", "Escalations handled alone too early"],
    tools: ["Laptop", "CRM access", "Support ticketing tool", "Product demo account"],
  },
  {
    match: /product manager/i,
    projects: ["Reviewing the north-star metric dashboard", "Interviewing 3 customers", "Writing one small spec with Engineering"],
    d30: ["Has interviewed 3 customers", "Can explain the north-star metric and its drivers"],
    d60: ["One spec shipped with Engineering", "Runs the weekly product review once"],
    d90: ["Owns one roadmap area", "One shipped change moved a product metric"],
    kraAreas: ["Customer discovery", "Delivery with Engineering", "Metric ownership", "Stakeholder communication"],
    watch: ["No direct customer contact by Week 3", "Too many priorities taken on at once"],
    tools: ["Laptop", "Analytics dashboard", "Roadmap tool", "Design files (view)"],
  },
  {
    department: "Technology",
    projects: ["A starter task from the team backlog", "Pairing with the buddy on one fix"],
    d30: ["Setup done and first change merged"],
    d60: ["Ships one change to production"],
    d90: ["Owns one area of the team's work"],
    kraAreas: ["Delivery", "Quality", "Ownership"],
    watch: ["Setup or access delays"],
    tools: ["Laptop with dev tools", "Code repository access"],
  },
  {
    projects: ["A first piece of work agreed with the manager", "Meeting the people they'll work with most"],
    d30: ["Knows the team's work and who to ask"],
    d60: ["Delivers one piece of work on their own"],
    d90: ["Owns one area of the team's work"],
    kraAreas: ["Delivery", "Collaboration", "Ownership"],
    watch: ["Not knowing who to ask for help"],
    tools: ["Laptop", "Email and calendar"],
  },
];

export function rolePlay(designation: string, department: string): RolePlay {
  return ROLE_PLAYBOOK.find((r) => r.match?.test(designation)) ?? ROLE_PLAYBOOK.find((r) => !r.match && r.department === department) ?? ROLE_PLAYBOOK[ROLE_PLAYBOOK.length - 1];
}
